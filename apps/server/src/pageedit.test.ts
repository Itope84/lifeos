import { describe, expect, it } from 'vitest';
import { getSection, readValue, replaceSection, sections, setCheck, setInput } from './pageedit.ts';

const page = `# ILR

Intro line.

## Checklist

- [ ] Passport
- [x] BRP card
- [ ] Payslips for
  the last 6 months
- [ ] Passport

\`\`\`md
## Not a heading
- [ ] Not an item
\`\`\`

## Details

\`\`\`input passport
label: Passport number
value:
\`\`\`

\`\`\`input
label: Notes
kind: long
\`\`\`
`;

describe('setCheck', () => {
  it('ticks the item with that text', () => {
    const out = setCheck(page, { text: 'Passport', checked: true });
    expect(out?.split('\n')[6]).toBe('- [x] Passport');
    expect(out?.split('\n')[10]).toBe('- [ ] Passport');
  });
  it('picks the nth item with the same text', () => {
    const out = setCheck(page, { text: 'Passport', nth: 1, checked: true });
    expect(out?.split('\n')[6]).toBe('- [ ] Passport');
    expect(out?.split('\n')[10]).toBe('- [x] Passport');
  });
  it('unticks, and matches items that run over lines', () => {
    expect(setCheck(page, { text: 'BRP card', checked: false })).toContain('- [ ] BRP card');
    expect(setCheck(page, { text: 'Payslips for the last 6 months', checked: true })).toContain(
      '- [x] Payslips for\n  the last 6 months',
    );
  });
  it('leaves fenced text alone and returns null when nothing matches', () => {
    expect(setCheck(page, { text: 'Not an item', checked: true })).toBeNull();
    expect(setCheck(page, { text: 'Missing', checked: true })).toBeNull();
  });
  it('works on numbered items', () => {
    expect(setCheck('1. [ ] One\n2. [ ] Two', { text: 'Two', checked: true })).toBe(
      '1. [ ] One\n2. [x] Two',
    );
  });
});

describe('setInput', () => {
  it('sets a named block value as a JSON string', () => {
    const out = setInput(page, { name: 'passport', value: 'AB "12"\nnext' }) ?? '';
    expect(out).toContain('label: Passport number\nvalue: "AB \\"12\\"\\nnext"\n```');
    expect(readValue('"AB \\"12\\"\\nnext"')).toBe('AB "12"\nnext');
  });
  it('adds a value line to an unnamed block without one', () => {
    const out = setInput(page, { name: '', value: 'hello' }) ?? '';
    expect(out).toContain('kind: long\nvalue: "hello"\n```');
  });
  it('finds an unnamed block by its label', () => {
    expect(setInput(page, { name: '', label: 'Notes', value: 'hi' })).toContain('value: "hi"');
    expect(setInput(page, { name: '', label: 'Other', value: 'hi' })).toBeNull();
  });
  it('returns null for an unknown block', () => {
    expect(setInput(page, { name: 'nope', value: 'x' })).toBeNull();
  });
  it('reads bare values', () => {
    expect(readValue(' plain text ')).toBe('plain text');
  });
});

describe('sections', () => {
  it('lists headings outside fences', () => {
    expect(sections(page).map((s) => s.heading)).toEqual(['ILR', 'Checklist', 'Details']);
  });
  it('gets a section without trailing blank lines', () => {
    expect(getSection(page, 'ILR')).toBe('# ILR\n\nIntro line.');
  });
  it('replaces a section and keeps the gap before the next', () => {
    const r = replaceSection(page, {
      heading: 'ILR',
      base: '# ILR\n\nIntro line.',
      text: '# ILR\n\nNew intro.\n',
    });
    expect('md' in r && r.md.startsWith('# ILR\n\nNew intro.\n\n## Checklist')).toBe(true);
  });
  it('refuses when the section changed since the person opened it', () => {
    const r = replaceSection(page, { heading: 'ILR', base: '# ILR\n\nOld.', text: 'x' });
    expect(r).toEqual({ conflict: true, current: '# ILR\n\nIntro line.' });
  });
  it('can rename the heading itself', () => {
    const r = replaceSection(page, {
      heading: 'Details',
      base: getSection(page, 'Details') ?? '',
      text: '## Your details\n\nNone yet.',
    });
    expect('md' in r && r.md.endsWith('## Your details\n\nNone yet.\n')).toBe(true);
  });
});
