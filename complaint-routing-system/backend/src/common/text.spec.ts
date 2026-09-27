import { ValidationError } from './errors';
import { codePointLength, MAX_COMPLAINT_TEXT_CHARS, validateComplaintText } from './text';

describe('U5 complaint text validation', () => {
  it('rejects blank, whitespace-only and non-string text', () => {
    for (const bad of ['', '   ', '\n\t ', undefined, null, 42, ['x']]) {
      expect(() => validateComplaintText(bad)).toThrow(ValidationError);
    }
  });

  it('returns the text unchanged, never trimmed', () => {
    const text = '  Garbage has NOT been collected!!  ';
    expect(validateComplaintText(text)).toBe(text);
  });

  it('accepts 5000 code points and rejects 5001', () => {
    expect(MAX_COMPLAINT_TEXT_CHARS).toBe(5000);
    expect(validateComplaintText('a'.repeat(5000))).toHaveLength(5000);
    expect(() => validateComplaintText('a'.repeat(5001))).toThrow(/5001 characters; the limit is 5000/);
  });

  it('counts code points like Python len(): 5000 emoji (10000 UTF-16 units) are accepted', () => {
    const emoji = '\u{1F6A7}'.repeat(5000);
    expect(emoji.length).toBe(10000);
    expect(codePointLength(emoji)).toBe(5000);
    expect(validateComplaintText(emoji)).toBe(emoji);
    expect(() => validateComplaintText(`${emoji}\u{1F6A7}`)).toThrow(ValidationError);
  });
});
