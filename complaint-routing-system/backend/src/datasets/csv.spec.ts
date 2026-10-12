import { csvField, pythonJsonDumps, structuredField, toCsv } from './csv';
import { EXPORT_COLUMNS } from './export.service';

describe('U2 csv.ts', () => {
  it('quotes only fields with a comma, a quote, CR or LF, and doubles quotes', () => {
    expect(csvField('plain text')).toBe('plain text');
    expect(csvField('a, b')).toBe('"a, b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField('line1\nline2')).toBe('"line1\nline2"');
    expect(csvField('cr\rhere')).toBe('"cr\rhere"');
    expect(csvField('café ñ 漢字 🚧')).toBe('café ñ 漢字 🚧');
  });

  it('writes null as empty, booleans as True/False, numbers with String(n), dates as ISO UTC', () => {
    expect(csvField(null)).toBe('');
    expect(csvField(undefined)).toBe('');
    expect(csvField(true)).toBe('True');
    expect(csvField(false)).toBe('False');
    expect(csvField(0.9959)).toBe('0.9959');
    expect(csvField(0.65)).toBe('0.65');
    expect(csvField(new Date('2026-10-10T01:02:03.456Z'))).toBe('2026-10-10T01:02:03.456Z');
  });

  it('writes the header in the given order, LF line endings and no BOM', () => {
    const csv = toCsv(['a', 'b'], [{ a: 1, b: 'x,y' }, { a: null, b: true }]);
    expect(csv).toBe('a,b\n1,"x,y"\n,True\n');
    expect(csv.charCodeAt(0)).not.toBe(0xfeff);
    expect(csv).not.toContain('\r');
  });

  it('export columns: the reference row keys, then text_hash, duplicate_group, is_duplicate', () => {
    expect(EXPORT_COLUMNS).toEqual([
      'complaint_id', 'submitted_at_utc', 'channel', 'raw_text', 'normalized_text', 'model_input_text', 'structured', 'pii_flag',
      'predicted_category', 'confidence', 'confidence_type', 'needs_manual_review', 'predicted_department', 'model_version',
      'threshold_used', 'decision', 'final_category', 'final_department', 'override', 'reviewer_id', 'reviewed_at_utc',
      'suggestion_shown', 'label_quality', 'review_id', 'excluded', 'exclusion_reason', 'text_hash', 'duplicate_group', 'is_duplicate',
    ]);
  });

  it('structured: Python json.dumps formatting, empty for null / {} / []', () => {
    expect(pythonJsonDumps({ location_type: 'Street', n: 2, ok: true, none: null, list: [1, 'a'] }))
      .toBe('{"location_type": "Street", "n": 2, "ok": true, "none": null, "list": [1, "a"]}');
    expect(pythonJsonDumps({ place: 'café' })).toBe('{"place": "caf\\u00e9"}');
    expect(structuredField({ location_type: 'Street' })).toBe('{"location_type": "Street"}');
    expect(structuredField(null)).toBe('');
    expect(structuredField({})).toBe('');
    expect(structuredField([])).toBe('');
  });
});
