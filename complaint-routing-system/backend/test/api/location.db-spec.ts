/**
 * The complaint workflow additions (migrations 005 and 006), over HTTP against
 * the test database: the optional location (GPS fix or map pin) validated and
 * stored beside the complaint but never sent to the model or exported; the
 * submission_key that makes a retried submit safe; the "referred" queue; scope
 * tampering; what a superadmin may not do; and the address lookup through a
 * stub upstream (never the public service).
 */
import { readFileSync } from 'node:fs';
import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';

import type { Client } from 'pg';

import { OUTSIDE_DEPARTMENT, SUBMISSION_KEY_REUSED } from '../../src/complaints/complaints.service';
import { LOOKUP_DISABLED, LOOKUP_FAILED } from '../../src/geocoding/geocoding.service';
import { insertUser, ownerClient, resetTestDatabase, runtimeClient } from '../database/support';
import { createTestApp, TestApp } from './app';
import { MlStub, predictionBody } from './ml-stub';

const POTHOLE = 'there is a large pothole on the main road near the bus stop';
const ROADS = 'Public Works Department';
const BINS = 'Sanitation Department';
const GPS = { latitude: 14.5995124, longitude: 120.9842123, source: 'gps', accuracy_m: 18.26 };
const PIN = { latitude: 14.6042, longitude: 120.9822, source: 'map_pin', label: 'Quiapo, Manila' };

/** A stand-in for the Nominatim API: records each request and answers what the test programs. */
class GeocoderStub {
  server!: Server;
  baseUrl = '';
  requests: Array<{ path: string; query: URLSearchParams; userAgent: string | undefined }> = [];
  answer: (path: string) => { status: number; body: unknown } = () => ({ status: 200, body: [] });

  async start(): Promise<this> {
    this.server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const url = new URL(req.url ?? '/', 'http://stub');
      this.requests.push({ path: url.pathname, query: url.searchParams, userAgent: req.headers['user-agent'] });
      const { status, body } = this.answer(url.pathname);
      res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
    });
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.baseUrl = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }

  stop(): Promise<void> {
    return new Promise((resolve) => this.server.close(() => resolve()));
  }
}

describe('complaint location, safe retries, referred queue and role limits', () => {
  let owner: Client;
  let runtime: Client;
  let stub: MlStub;
  let t: TestApp;
  let reviewer: string;
  let roads: string;
  let admin: string;
  let superadmin: string;

  const submit = (body: object) => t.http.post('/api/complaints').send(body);
  const count = async (table: string): Promise<number> => Number((await runtime.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n);
  const review = (id: string, body: object, user = reviewer) => t.http.post(`/api/complaints/${id}/reviews`).set('Authorization', t.bearer(user)).send(body);
  const listIds = async (status: string, user = reviewer): Promise<string[]> => {
    const res = await t.http.get(`/api/complaints?status=${status}&limit=500`).set('Authorization', t.bearer(user));
    expect(res.status).toBe(200);
    return res.body.map((r: { complaint: { complaint_id: string } }) => r.complaint.complaint_id);
  };

  beforeAll(async () => {
    owner = await ownerClient();
    await resetTestDatabase(owner);
    runtime = await runtimeClient();
    reviewer = await insertUser(runtime, 'reviewer');
    roads = await insertUser(runtime, 'reviewer');
    await runtime.query('UPDATE users SET department_name = $2 WHERE user_id = $1', [roads, ROADS]);
    admin = await insertUser(runtime, 'superadmin');   // supervises: the administrator role is retired
    superadmin = await insertUser(runtime, 'superadmin');
    stub = await new MlStub().start();
    t = await createTestApp(stub.baseUrl);
  });

  beforeEach(() => stub.reset());

  afterAll(async () => {
    await t.close();
    await stub.stop();
    await runtime.end();
    await owner.end();
  });

  it('L1: a GPS fix is stored (6 decimals, accuracy to 0.1 m), returned, and never sent to the model or audited as coordinates', async () => {
    const res = await submit({ text: POTHOLE, location: GPS });
    expect(res.status).toBe(201);
    expect(res.body.replayed).toBe(false);
    expect(res.body.complaint.location).toEqual({ latitude: 14.599512, longitude: 120.984212, source: 'gps', accuracy_m: 18.3, label: null });
    const id = res.body.complaint.complaint_id as string;
    const row = await runtime.query('SELECT location_lat, location_lng, location_source, location_accuracy_m, location_label FROM complaints WHERE complaint_id = $1', [id]);
    expect(row.rows[0]).toEqual({ location_lat: 14.599512, location_lng: 120.984212, location_source: 'gps', location_accuracy_m: 18.3, location_label: null });

    const sent = stub.requests.filter((r) => r.path === '/predict');
    expect(sent.map((r) => r.body)).toEqual([{ text: POTHOLE }]);
    const audit = await runtime.query("SELECT details, details::text AS d FROM audit_log WHERE action = 'complaint.submitted' AND entity_id = $1", [id]);
    expect(audit.rows[0].details).toEqual({ channel: 'web', location_source: 'gps' });
    expect(String(audit.rows[0].d)).not.toContain('14.59');

    // the reviewer sees it with the record
    const seen = await t.http.get(`/api/complaints/${id}`).set('Authorization', t.bearer(reviewer));
    expect(seen.body.complaint.location).toMatchObject({ source: 'gps', accuracy_m: 18.3 });
  });

  it('L2: a map pin keeps its confirmed label and has no accuracy; no location at all is still a valid complaint', async () => {
    const pinned = await submit({ text: POTHOLE, location: PIN });
    expect(pinned.status).toBe(201);
    expect(pinned.body.complaint.location).toEqual({ ...PIN, accuracy_m: null });

    const none = await submit({ text: POTHOLE });
    expect(none.status).toBe(201);
    expect(none.body.complaint.location).toBeNull();
    const nullLocation = await submit({ text: POTHOLE, location: null });
    expect(nullLocation.body.complaint.location).toBeNull();
  });

  it('L3: an invalid location is refused with 400 before anything is stored or sent to the model', async () => {
    const before = { complaints: await count('complaints'), audit: await count('audit_log') };
    const bad: Array<[unknown, RegExp]> = [
      [{ ...GPS, latitude: 91 }, /location.latitude/],
      [{ ...GPS, longitude: '120.98' }, /location.longitude/],
      [{ ...PIN, accuracy_m: 5 }, /only accepted with source gps/],
      [{ ...GPS, source: 'ip_address' }, /location.source/],
      [{ ...GPS, altitude: 10 }, /unknown field/],
      [{ ...PIN, label: 'x'.repeat(301) }, /at most 300/],
      ['14.5,120.9', /location must be an object/],
    ];
    for (const [location, message] of bad) {
      const res = await submit({ text: POTHOLE, location });
      expect(res.status).toBe(400);
      expect(String(res.body.message)).toMatch(message);
    }
    expect({ complaints: await count('complaints'), audit: await count('audit_log') }).toEqual(before);
    expect(stub.requests.filter((r) => r.path === '/predict')).toHaveLength(0);
  });

  it('L4: the database repeats the location rules (a pin with accuracy, half a coordinate pair)', async () => {
    const insert = (columns: string, values: unknown[]) =>
      runtime.query(`INSERT INTO complaints (channel, raw_text, ${columns}) VALUES ('test', 'database rule check', ${values.map((_, i) => `$${i + 1}`).join(', ')})`, values);
    await expect(insert('location_lat, location_lng, location_source, location_accuracy_m', [1, 1, 'map_pin', 5])).rejects.toThrow(/complaints_location_complete/);
    await expect(insert('location_lat, location_source', [1, 'gps'])).rejects.toThrow(/complaints_location_complete/);
    await expect(insert('location_lat, location_lng, location_source', [95, 1, 'gps'])).rejects.toThrow(/check constraint/);
    await expect(insert('location_lat, location_lng, location_source', [1, 1, 'wifi'])).rejects.toThrow(/check constraint/);
    await expect(insert('location_label', ['a label without a point'])).rejects.toThrow(/complaints_location_complete/);
  });

  it('L5: a retried submit with the same submission_key returns the stored complaint once; a different complaint under that key is 409', async () => {
    const key = randomUUID();
    const before = await count('complaints');
    const first = await submit({ text: POTHOLE, location: PIN, submission_key: key });
    expect(first.status).toBe(201);
    expect(first.body.replayed).toBe(false);
    const again = await submit({ text: POTHOLE, location: PIN, submission_key: key });
    expect(again.status).toBe(201);
    expect(again.body).toMatchObject({ replayed: true, prediction_error: null });
    expect(again.body.complaint.complaint_id).toBe(first.body.complaint.complaint_id);
    expect(again.body.prediction.prediction_id).toBe(first.body.prediction.prediction_id);
    expect(await count('complaints')).toBe(before + 1);
    expect(stub.requests.filter((r) => r.path === '/predict')).toHaveLength(1);
    const audits = await runtime.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'complaint.submitted' AND entity_id = $1", [first.body.complaint.complaint_id]);
    expect(audits.rows[0].n).toBe(1);

    for (const body of [
      { text: 'a different complaint about the street lights', location: PIN, submission_key: key },
      { text: POTHOLE, location: { ...PIN, latitude: 14.7 }, submission_key: key },
      { text: POTHOLE, submission_key: key },
    ]) {
      const res = await submit(body);
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(SUBMISSION_KEY_REUSED);
      expect(JSON.stringify(res.body)).not.toContain(first.body.complaint.complaint_id);
    }
    expect((await submit({ text: POTHOLE, submission_key: 'not-a-uuid' })).status).toBe(400);
    expect(await count('complaints')).toBe(before + 1);

    // two requests racing with one key still store one complaint
    const raceKey = randomUUID();
    const raced = await Promise.all([1, 2, 3].map(() => submit({ text: POTHOLE, submission_key: raceKey })));
    expect(raced.map((r) => r.status)).toEqual([201, 201, 201]);
    expect(new Set(raced.map((r) => r.body.complaint.complaint_id)).size).toBe(1);
    expect(raced.filter((r) => r.body.replayed === false)).toHaveLength(1);
  });

  it('L6: a referred complaint leaves the pending queue and is listed under status=referred until another decision follows', async () => {
    const id = (await submit({ text: POTHOLE })).body.complaint.complaint_id as string;
    expect(await listIds('pending')).toContain(id);
    expect((await review(id, { decision: 'referred' })).status).toBe(201);
    expect(await listIds('pending')).not.toContain(id);
    expect(await listIds('referred')).toContain(id);
    expect(await listIds('reviewed')).toContain(id);
    expect(await listIds('referred', admin)).toContain(id);
    expect(await listIds('referred', superadmin)).toContain(id);

    const confirmedId = (await submit({ text: POTHOLE })).body.complaint.complaint_id as string;
    await review(confirmedId, { decision: 'confirmed' });
    expect(await listIds('referred')).not.toContain(confirmedId);

    // the latest decision counts: a later confirmation takes it out of the referred list
    expect((await review(id, { decision: 'confirmed' })).status).toBe(201);
    expect(await listIds('referred')).not.toContain(id);
    expect((await t.http.get('/api/complaints?status=escalated').set('Authorization', t.bearer(reviewer))).status).toBe(400);
  });

  it('L7: a scoped reviewer cannot widen the scope by URL or parameters', async () => {
    stub.predict = ({ text }) => ({ status: 200, body: predictionBody(text, { predicted_category: 'Waste & Sanitation', predicted_department: BINS }) });
    const res = await submit({ text: 'garbage bins overflowing on our street for days' });
    expect(res.status).toBe(201);
    const binsId = res.body.complaint.complaint_id as string;
    const asRoads = t.bearer(roads);

    const read = await t.http.get(`/api/complaints/${binsId}`).set('Authorization', asRoads);
    expect(read.status).toBe(403);
    expect(read.body.message).toBe(OUTSIDE_DEPARTMENT);
    expect(JSON.stringify(read.body)).not.toContain('garbage');
    expect((await review(binsId, { decision: 'confirmed' }, roads)).status).toBe(403);
    expect((await t.http.get(`/api/complaints/${binsId}?reveal=1`).set('Authorization', asRoads)).status).toBe(403);
    for (const query of ['department=Sanitation%20Department', 'department_name=Sanitation%20Department', 'scope=all']) {
      expect((await t.http.get(`/api/complaints?status=all&${query}`).set('Authorization', asRoads)).status).toBe(400);
    }
    expect(await listIds('all', roads)).not.toContain(binsId);
    expect(await listIds('all', reviewer)).toContain(binsId);       // an unscoped reviewer sees every department
  });

  it('L8: a superadmin supervises (reads, reveals, dashboard) but never records a review decision', async () => {
    const id = (await submit({ text: POTHOLE })).body.complaint.complaint_id as string;
    const asSuper = t.bearer(superadmin);
    expect((await t.http.get(`/api/complaints/${id}`).set('Authorization', asSuper)).status).toBe(200);
    expect((await t.http.get(`/api/complaints/${id}?reveal=1`).set('Authorization', asSuper)).status).toBe(200);
    expect((await t.http.get('/api/dashboard/summary').set('Authorization', asSuper)).status).toBe(200);
    for (const body of [{ decision: 'confirmed' }, { decision: 'referred' }, { decision: 'corrected', final_category: 'Road Infrastructure' }]) {
      expect((await review(id, body, superadmin)).status).toBe(403);
    }
    expect((await runtime.query('SELECT count(*)::int AS n FROM reviews WHERE complaint_id = $1', [id])).rows[0].n).toBe(0);
  });

  it('L9: dataset exports never contain the location', async () => {
    const located = await submit({ text: 'broken pavement and an open manhole near the market', location: { ...PIN, label: 'Market Street 12' } });
    await review(located.body.complaint.complaint_id, { decision: 'confirmed' });
    const exported = await t.http.post('/api/datasets').set('Authorization', t.bearer(admin)).send({ description: 'location check' });
    expect(exported.status).toBe(201);
    const csv = readFileSync(exported.body.file, 'utf8');
    expect(csv).toContain('broken pavement and an open manhole');
    const columns = csv.split('\n')[0].split(',');
    expect(columns.filter((c) => /location|latitude|longitude|accuracy|^label$|submission/.test(c))).toEqual([]);
    expect(csv).not.toContain('Market Street 12');
    expect(csv).not.toContain(String(PIN.latitude));
  });

  it('L10: address lookups are public, validated first, and 503 while disabled (the form keeps working without them)', async () => {
    expect((await t.http.get('/api/geocode/reverse?lat=14.6&lng=121')).body).toMatchObject({ statusCode: 503, message: LOOKUP_DISABLED });
    expect((await t.http.get('/api/geocode/search?q=Quiapo')).status).toBe(503);
    for (const path of ['/api/geocode/reverse?lat=91&lng=1', '/api/geocode/reverse?lat=1', '/api/geocode/search?q=ab', '/api/geocode/search?q=Quiapo&lat=1']) {
      expect((await t.http.get(path)).status).toBe(400);
    }
  });

  it('L11: through a stub upstream, lookups send the configured User-Agent, map the answer, and fail softly', async () => {
    const upstream = await new GeocoderStub().start();
    const userAgent = 'complaint-routing-system/test (tests@example.invalid)';
    const geo = await createTestApp(stub.baseUrl, undefined, { baseUrl: upstream.baseUrl, userAgent });
    try {
      upstream.answer = (path) => (path === '/reverse'
        ? { status: 200, body: { display_name: 'Plaza Miranda, Quiapo, Manila' } }
        : { status: 200, body: [{ display_name: 'Quiapo Church, Manila', lat: '14.5989', lon: '120.9838' }, { display_name: 'broken', lat: 'x', lon: '1' }] });
      const reverse = await geo.http.get('/api/geocode/reverse?lat=14.5987&lng=120.9836');
      expect(reverse.status).toBe(200);
      expect(reverse.body).toEqual({ label: 'Plaza Miranda, Quiapo, Manila' });
      const search = await geo.http.get('/api/geocode/search?q=Quiapo%20Church&lat=14.6&lng=121');
      expect(search.body).toEqual([{ label: 'Quiapo Church, Manila', latitude: 14.5989, longitude: 120.9838 }]);
      expect(upstream.requests.map((r) => r.userAgent)).toEqual([userAgent, userAgent]);
      expect(upstream.requests[1].query.get('q')).toBe('Quiapo Church');
      expect(upstream.requests[1].query.get('limit')).toBe('5');

      // the same point again comes from the cache
      expect((await geo.http.get('/api/geocode/reverse?lat=14.5987&lng=120.9836')).body).toEqual({ label: 'Plaza Miranda, Quiapo, Manila' });
      expect(upstream.requests).toHaveLength(2);

      upstream.answer = () => ({ status: 500, body: { error: 'down' } });
      const failed = await geo.http.get('/api/geocode/reverse?lat=10&lng=10');
      expect(failed.status).toBe(502);
      expect(failed.body.message).toBe(LOOKUP_FAILED);
      // nothing about lookups is stored
      expect((await runtime.query("SELECT count(*)::int AS n FROM audit_log WHERE action LIKE 'geocode%'")).rows[0].n).toBe(0);
    } finally {
      await geo.close();
      await upstream.stop();
    }
  });
});
