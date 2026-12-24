import { describe, expect, it } from 'vitest';
import { onward, pieces, reading, spoken } from './readable.ts';

const said = (md: string) => pieces(md).map((p) => p.text);
const long = (n: number) =>
  Array.from({ length: n }, (_, i) => `Sentence number ${i} says a little.`).join(' ');

describe('pieces', () => {
  it('keeps a paragraph whole and pauses between paragraphs', () => {
    const a = `${long(3)} It ends here.`;
    expect(pieces(`${a}\n\n${long(4)}`)).toEqual([
      { text: a, gap: 0.7 },
      { text: long(4), gap: 0.7 },
    ]);
  });

  it('joins wrapped lines, and a heading to what follows it', () => {
    expect(said(`# Plan\n\n## First\n\n${long(2)}\nand more.`)).toEqual([
      `Plan. First. ${long(2)} and more.`,
    ]);
  });

  it('starts afresh at a heading', () => {
    expect(said('Short.\n\n## Next\n\nMore words.')).toEqual(['Short.', 'Next. More words.']);
  });

  it('reads list items together, each stopping, with numbers and ticks', () => {
    expect(said('1. **One** thing\n2. Two\n   goes on\n- [x] Paid\n- [ ] Not yet')).toEqual([
      '1: One thing. 2: Two goes on. Done: Paid. Not yet.',
    ]);
  });

  it('cuts a long paragraph at sentences, into like sizes with a shorter pause', () => {
    const p = pieces(long(30));
    expect(p.map((x) => x.text).join(' ')).toBe(long(30));
    expect(p.length).toBeGreaterThan(2);
    for (const x of p) expect(x.text.length).toBeLessThanOrEqual(450);
    expect(Math.min(...p.map((x) => x.text.length))).toBeGreaterThan(150);
    expect(p.map((x) => x.gap)).toEqual([...p.slice(1).map(() => 0.35), 0.7]);
  });

  it('cuts even a sentence that never ends, losing nothing', () => {
    const text = 'word '.repeat(300).trim();
    const p = said(text);
    for (const x of p) expect(x.length).toBeLessThanOrEqual(451);
    expect(p.join(' ')).toBe(`${text}.`);
    expect(said('x'.repeat(2000)).join('')).toBe(`${'x'.repeat(2000)}.`);
  });

  it('says what is on screen for what can’t be read, and skips code', () => {
    const md = [
      '| | |\n|---|---|\n| | — |',
      '```card\n{"kind":"table","title":"New jobs","rows":[]}\n```',
      '```file\npath: artifacts/x.pdf\ntitle: The report\n```',
      '```bash\nrm -rf node_modules\n```',
      '```mermaid\nflowchart LR\n```',
      '![A sofa](https://x.test/a.png)',
    ].join('\n\n');
    const all = said(md).join(' ');
    expect(all).toBe(
      'There’s a table on screen. A card on screen: New jobs. A file on screen: The report. There’s a diagram on screen. A picture on screen: A sofa.',
    );
  });

  it('reads inside callouts and folds, and a filled-in input', () => {
    const md =
      '```callout kind=tip title="Mind this"\nWords **inside**.\n```\n\n```input voice\nlabel: Which voice?\nkind: choice\nvalue: "Emma"\n```';
    expect(said(md).join(' ')).toBe('Mind this. Words inside. Which voice? You put: Emma.');
  });

  it('has nothing to say for only code, or nothing', () => {
    expect(pieces('```js\nx\n```')).toEqual([]);
    expect(pieces('  \n---\n')).toEqual([]);
    expect(pieces('```js\nnever closed')).toEqual([]);
  });
});

describe('tables', () => {
  const rows = (n: number) =>
    Array.from({ length: n }, (_, i) => `| Album ${i} | wrong order | ${i} |`).join('\n');

  it('says two columns as one leading to the other', () => {
    expect(
      said('| Part | Takes |\n|---|---:|\n| Loading the **model** | 1.5 s |\n| Why? | — |'),
    ).toEqual(['Part: Takes. Loading the model: 1.5 s. Why?']);
    expect(said('| | Takes |\n|--|--|\n| Loading: | 1.5 s |')).toEqual(['Loading: 1.5 s.']);
  });

  it('says more columns with their headings, and leaves out what’s empty', () => {
    const md = `| Album | Order | Tracks | Live |
|---|---|---|---|
| Saffron | wrong | 12 | ✓ |
| Gulf \\| War | \`ok\` | - | ❌ not yet |
|  | right | | |`;
    expect(said(md)).toEqual([
      'Saffron. Order: wrong. Tracks: 12. Live: yes. Gulf, War. Order: ok. Live: no, not yet. Order: right.',
    ]);
  });

  it('says plus and minus amounts', () => {
    expect(said('| | |\n|---|---|\n| Home | **+£90.24** |\n| Gifts | −£412 left |')).toEqual([
      'Home: plus £90.24. Gifts: minus £412 left.',
    ]);
  });

  it('reads one with no headings, and rows missing their last bar', () => {
    expect(said('| a | b |\n| c | d |')).toEqual(['a, b. c, d.']);
    expect(said('| A | B\n|---|---\n| c | d')).toEqual(['A: B. c: d.']);
  });

  it('goes with its heading and nothing else, and can be passed over whole', () => {
    const md = `Before.\n\n## Albums\n\n| Album | Order | No |\n|---|---|---|\n${rows(40)}\n\nAfter.`;
    const p = pieces(md);
    expect(p[0]?.text).toBe('Before.');
    expect(p[1]?.text).toMatch(
      /^Albums\. A table with 40 rows\. Album 0\. Order: wrong order\. No: 0\./,
    );
    expect(p.at(-1)?.text).toBe('After.');
    const last = p.length - 1;
    expect(onward(p)).toEqual([1, ...Array(last - 1).fill(last), last + 1]);
    expect(p.map((x) => x.gap)).toEqual([0.7, ...Array(last - 2).fill(0.35), 0.7, 0.7]);
    // With nothing after it, Next goes on through it.
    expect(onward(p.slice(0, -1)).slice(0, 3)).toEqual([1, 2, 3]);
  });

  it('keeps two tables apart', () => {
    const t = '| A | B |\n|---|---|\n| c | d |';
    expect(onward(pieces(`${t}\n\n\`\`\`callout\n${t}\n\`\`\`\n\nx`))).toEqual([1, 2, 3]);
  });

  it('reads a table card as it’s shown', () => {
    const card = {
      kind: 'table',
      title: 'Spending',
      columns: [
        { key: 'shop', label: 'Shop' },
        { key: 'n' },
        { key: 'sum', label: 'Spent', format: 'gbp' },
      ],
      rows: [
        { shop: 'Asda', n: 2, sum: 41.5 },
        { shop: 'Boots', n: 1, sum: 1200 },
      ],
      show: 1,
      totals: { sum: 1241.5 },
    };
    expect(said(`\`\`\`card\n${JSON.stringify(card)}\n\`\`\``)).toEqual([
      'Spending. Asda. n: 2. Spent: £41.50. And 1 more. Total. Spent: £1,242.',
    ]);
  });
});

describe('spoken', () => {
  it('drops marks and addresses but keeps names with underscores apart', () => {
    expect(
      spoken('See [the **plan**](https://a.b/c) and `note_new` at https://www.bbc.co.uk/x/y'),
    ).toBe('See the plan and note new at bbc.co.uk');
  });
  it('says symbols as words and leaves money alone', () => {
    expect(spoken('A → B, 1.5× faster, ~£84.20 · 5 * 3 🎉')).toBe(
      'A to B, 1.5 times faster, about £84.20, 5 3',
    );
    expect(spoken('It costs $5 and then $6')).toBe('It costs $5 and then $6');
  });
});

describe('reading from a place', () => {
  const md = `# Plan

The same words open this one. It says a little more after that.

## Sentences or paragraphs

The same three paragraphs, in **Emma's** voice. By sentence, most pauses are about 1.1 s.

| Speed | Result |
|---|---|
| Fast | about thirteen times |

- [x] Order the compost
- [ ] Fix the fence
1. First thing
2. Second thing

The same ending as before, more or less.`;
  /** What's said first, and what's just before it. */
  const at = (text: string, before = '') => {
    const r = reading(md, { text, before });
    return r && [r.pieces[r.start - 1]?.text, r.pieces[r.start]?.text];
  };

  it('starts at the words chosen, telling the same words apart by those around them', () => {
    expect(at('The same three paragraphs, in Emma’s', 'Sentences or paragraphs\n')).toEqual([
      'Sentences or paragraphs.',
      "The same three paragraphs, in Emma's voice. By sentence, most pauses are about 1.1 s.",
    ]);
    expect(at('The same ending as')?.[1]).toBe('The same ending as before, more or less.');
    expect(at('same', 'more after that. Sentences or paragraphs The')?.[1]).toMatch(/^same three/);
  });

  it('starts in the middle of a paragraph and keeps what came before to go back to', () => {
    const [last, first] = at('By sentence, most pauses are', "in Emma's voice. ") ?? [];
    expect(last).toBe("Sentences or paragraphs. The same three paragraphs, in Emma's voice.");
    expect(first).toMatch(/^By sentence, most pauses are about 1\.1 s\./);
    const r = reading(md, { text: 'By sentence, most pauses are' });
    expect(r?.pieces.map((p) => p.text).join(' ')).toBe(said(md).join(' '));
  });

  it('starts at a list item with its number or tick, and at a heading', () => {
    expect(at('Second thing The same ending')?.[1]).toMatch(/^2: Second thing\./);
    expect(at('Order the compost Fix the fence')?.[1]).toMatch(/^Done: Order the compost\./);
    expect(at('Sentences or paragraphs The same three')?.[1]).toMatch(/^Sentences or paragraphs\./);
  });

  it('starts at a table’s row from anywhere in it, and at the top from its headings', () => {
    const row = 'Fast: about thirteen times.';
    expect(at('Fast')).toEqual(['Speed: Result.', row]);
    expect(at('thirteen times Order the compost', 'Speed Result Fast about')?.[1]).toBe(row);
    expect(at('Result Fast about thirteen', 'Speed')?.[1]).toBe(`Speed: Result. ${row}`);
  });

  it('tells the same cells apart by their row, whatever is said that isn’t shown', () => {
    const table = `| Album | Order | Tracks |\n|---|---|---|\n${['Saffron', 'Gulf', 'Lonely']
      .map((x) => `| ${x} | wrong | 12 |`)
      .join('\n')}`;
    const r = reading(table, {
      text: 'wrong 12 Lonely wrong 12',
      before: 'Album Order Tracks Saffron wrong 12 Gulf',
    });
    expect(r?.pieces[r.start]?.text).toMatch(/^Gulf\. Order: wrong/);
  });

  it('goes on to what follows when the words are in code, and says so when they lead nowhere', () => {
    const code = '```js\nlet zebra = 1;\n```\n\nThe words that follow it.';
    const r = reading(code, { text: 'let zebra 1 The words that follow it' });
    expect(r?.pieces[r.start]?.text).toBe('The words that follow it.');
    expect(at('zebra crossing')).toBeNull();
  });
});
