import { describe, expect, it } from 'vitest';

import { describeConfidence } from '~/utils/confidence';
import { networkMessage, toApiError, withReadableBody } from '~/utils/errors';
import { codePointLength, excerpt, isBlank, MAX_COMPLAINT_TEXT_CHARS } from '~/utils/text';
import { blobHttpError, httpError, networkError } from './helpers';

describe('T1 text', () => {
  it('counts code points: an emoji is 1', () => {
    expect(codePointLength('abc')).toBe(3);
    expect(codePointLength('\u{1F6A7}\u{1F6A7}')).toBe(2);
    expect('\u{1F6A7}\u{1F6A7}'.length).toBe(4);
  });
  it('allows 5000 and not 5001', () => {
    expect(MAX_COMPLAINT_TEXT_CHARS).toBe(5000);
    expect(codePointLength('a'.repeat(5000)) <= MAX_COMPLAINT_TEXT_CHARS).toBe(true);
    expect(codePointLength('\u{1F6A7}'.repeat(5001)) <= MAX_COMPLAINT_TEXT_CHARS).toBe(false);
  });
  it('detects blank text', () => {
    for (const s of ['', ' ', '\t', '\n', ' \t\n ']) expect(isBlank(s)).toBe(true);
    expect(isBlank(' a ')).toBe(false);
  });
  it('excerpts by code points', () => {
    expect(excerpt('short')).toBe('short');
    expect(excerpt('x'.repeat(130), 120)).toBe(`${'x'.repeat(120)}…`);
  });
});

describe('T2 confidence', () => {
  it('labels every confidence type honestly', () => {
    expect(describeConfidence({ confidence: 0.9959, confidence_type: 'calibrated_probability' })).toEqual({ label: 'Calibrated confidence', value: '99.6 %', isProbability: true });
    expect(describeConfidence({ confidence: 0.5, confidence_type: 'probability' })).toEqual({ label: 'Confidence', value: '50.0 %', isProbability: true });
    const margin = describeConfidence({ confidence: 1.2345, confidence_type: 'decision_margin' });
    expect(margin).toEqual({ label: 'Decision margin (not a probability)', value: '1.234', isProbability: false });
    expect(margin.value).not.toContain('%');
    for (const type of ['not_applicable', 'unavailable', 'unknown']) {
      expect(describeConfidence({ confidence: null, confidence_type: type })).toEqual({ label: 'No confidence available', value: '—', isProbability: false });
    }
  });
  it('a null confidence always shows the dash', () => {
    expect(describeConfidence({ confidence: null, confidence_type: 'calibrated_probability' }).value).toBe('—');
    expect(describeConfidence({ confidence: null, confidence_type: 'decision_margin' }).value).toBe('—');
    expect(describeConfidence(null).value).toBe('—');
  });
});

describe('T3 errors', () => {
  it('normalises a string message', () => {
    expect(toApiError(httpError(409, 'username already exists', 'Conflict'))).toEqual({ status: 409, messages: ['username already exists'] });
  });
  it('normalises an array of messages', () => {
    expect(toApiError(httpError(400, ['text must be a string', 'property threshold should not exist'], 'Bad Request')))
      .toEqual({ status: 400, messages: ['text must be a string', 'property threshold should not exist'] });
  });
  it('a network failure is status 0 with the reachability message', () => {
    expect(toApiError(networkError(), 'http://localhost:3001/api')).toEqual({ status: 0, messages: [networkMessage('http://localhost:3001/api')] });
    expect(networkMessage('http://x/api')).toBe('Cannot reach the backend at http://x/api. Is it running?');
  });

  const blobError = blobHttpError;

  it('a failed download reads the JSON error body from a real Blob (regression: "Request failed (HTTP 409)")', async () => {
    const e = blobError(409, JSON.stringify({ statusCode: 409, message: 'export file is missing or was modified', error: 'Conflict' }));
    expect(toApiError(e)).toEqual({ status: 409, messages: ['Request failed (HTTP 409)'] });   // the defect, without the fix
    expect(toApiError(await withReadableBody(e))).toEqual({ status: 409, messages: ['export file is missing or was modified'] });
  });

  it('a Blob body that is not JSON, or a non-Blob error, is left unchanged', async () => {
    const notJson = blobError(500, 'plain text failure', 'text/plain');
    expect(await withReadableBody(notJson)).toBe(notJson);
    expect(toApiError(await withReadableBody(notJson))).toEqual({ status: 500, messages: ['Request failed (HTTP 500)'] });
    const plain = httpError(403, 'admin only', 'Forbidden');
    expect(await withReadableBody(plain)).toBe(plain);
  });
});
