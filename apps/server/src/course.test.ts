import { nextChapter, parseCourse } from '@lifeos/shared';
import { describe, expect, it } from 'vitest';

const page = `# Rust

Why Rust, and how this course goes.

## Outline
- [x] Chapter 1: Ownership — who owns a value
- [ ] Chapter 2: Borrowing — references without copies
- [ ] **Chapter 3: Lifetimes**

## Chapter 1: Ownership
Text one.

### A subsection
More.

## Chapter 2: Borrowing
Text two.

## Glossary
Words.
`;

describe('courses', () => {
  it('reads the outline and the chapters written so far', () => {
    const c = parseCourse(page);
    expect(c?.outline).toEqual([
      { n: 1, title: 'Ownership', about: 'who owns a value' },
      { n: 2, title: 'Borrowing', about: 'references without copies' },
      { n: 3, title: 'Lifetimes' },
    ]);
    expect(c?.chapters.map((x) => [x.n, x.title])).toEqual([
      [1, 'Ownership'],
      [2, 'Borrowing'],
    ]);
    expect(c?.chapters[0]?.body).toContain('### A subsection');
    expect(c?.intro).toContain('Why Rust');
    expect(c?.rest).toContain('## Glossary');
    expect(c && nextChapter(c)?.n).toBe(3);
  });
  it('a plain lesson is not a course', () => {
    expect(parseCourse('# Riemann\n\n## The idea\nText.')).toBeNull();
  });
});
