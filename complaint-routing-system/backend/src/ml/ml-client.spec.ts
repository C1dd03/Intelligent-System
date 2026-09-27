import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';

import { MlClient } from './ml-client';
import { MlClientError } from './ml-client-error';
import { VALID_PREDICTION } from './prediction-contract.spec';

type Handler = (req: IncomingMessage, body: string, res: ServerResponse) => void;

async function startServer(handler: Handler): Promise<{ server: Server; baseUrl: string }> {
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => handler(req, body, res));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

const json = (res: ServerResponse, status: number, body: unknown): void => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
};

async function failure(promise: Promise<unknown>): Promise<MlClientError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(MlClientError);
    return error as MlClientError;
  }
  throw new Error('expected the call to fail');
}

describe('U2 MlClient', () => {
  const servers: Server[] = [];
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => new Promise<void>((r) => s.close(() => r()))));
  });

  it('returns the validated prediction and sends exactly {"text": ...}', async () => {
    const seen: string[] = [];
    const { server, baseUrl } = await startServer((req, body, res) => {
      seen.push(`${req.method} ${req.url} ${body}`);
      json(res, 200, VALID_PREDICTION);
    });
    servers.push(server);
    const client = new MlClient(baseUrl);
    const text = 'there is a large pothole on the main road near the bus stop';
    expect(await client.predict(text)).toEqual(VALID_PREDICTION);
    expect(seen).toEqual([`POST /predict ${JSON.stringify({ text })}`]);
  });

  it('a 500 is unavailable', async () => {
    const { server, baseUrl } = await startServer((_req, _body, res) => json(res, 500, { detail: 'boom' }));
    servers.push(server);
    const error = await failure(new MlClient(baseUrl).predict('x'));
    expect(error.reason).toBe('unavailable');
  });

  it('a closed port is unavailable', async () => {
    const { server, baseUrl } = await startServer((_req, _body, res) => json(res, 200, {}));
    await new Promise<void>((r) => server.close(() => r()));
    const error = await failure(new MlClient(baseUrl).predict('x'));
    expect(error.reason).toBe('unavailable');
  });

  it('a response slower than the timeout is unavailable', async () => {
    const { server, baseUrl } = await startServer((_req, _body, res) => { setTimeout(() => json(res, 200, VALID_PREDICTION), 1500); });
    servers.push(server);
    const client = new MlClient(baseUrl);
    client.predictTimeoutMs = 200;
    const error = await failure(client.predict('x'));
    expect(error.reason).toBe('unavailable');
    expect(error.message).toMatch(/timeout/);
  });

  it('a 422 is rejected, with the detail', async () => {
    const { server, baseUrl } = await startServer((_req, _body, res) => json(res, 422, { detail: 'text has 5001 characters; the limit is 5000' }));
    servers.push(server);
    const error = await failure(new MlClient(baseUrl).predict('x'));
    expect(error.reason).toBe('rejected');
    expect(error.detail).toBe('text has 5001 characters; the limit is 5000');
    expect(error.message).toContain('the limit is 5000');
  });

  it('non-JSON and an invalid body are invalid_response', async () => {
    const first = await startServer((_req, _body, res) => { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('not json'); });
    servers.push(first.server);
    expect((await failure(new MlClient(first.baseUrl).predict('x'))).reason).toBe('invalid_response');

    const second = await startServer((_req, _body, res) => json(res, 200, { ...VALID_PREDICTION, confidence: 2 }));
    servers.push(second.server);
    const error = await failure(new MlClient(second.baseUrl).predict('x'));
    expect(error.reason).toBe('invalid_response');
    expect(error.message).toMatch(/confidence/);
  });

  it('health returns the body or throws unavailable', async () => {
    const { server, baseUrl } = await startServer((req, _body, res) =>
      req.url === '/health' ? json(res, 200, { status: 'ok', model_artifact_sha256: 'abc' }) : json(res, 404, {}));
    servers.push(server);
    expect(await new MlClient(baseUrl).health()).toEqual({ status: 'ok', model_artifact_sha256: 'abc' });
    await new Promise<void>((r) => server.close(() => r()));
    expect((await failure(new MlClient(baseUrl).health())).reason).toBe('unavailable');
  });
});
