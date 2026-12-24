import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { onHomeToday, readBoard, widgetState, writeBoard } from './home.ts';

describe('Home board', () => {
  it('keeps Today to timed items and moves the rest to Pick up next', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lifeos-home-'));
    const b = writeBoard(dir, {
      headline: 'A quiet Friday',
      today: [{ text: 'Dentist', time: '09:30' }, { text: 'Gym: Day A' }],
      pickUpNext: [{ text: 'Pillowcases', taskId: 't1' }],
    });
    expect(b.today.map((i) => i.text)).toEqual(['Dentist']);
    expect(b.pickUpNext.map((i) => i.text)).toEqual(['Gym: Day A', 'Pillowcases']);
    expect(readBoard(dir)?.today).toHaveLength(1);
  });
});

describe('Widget', () => {
  const board = {
    builtAt: '2026-12-05T03:00:00Z',
    headline: 'A quiet Saturday',
    needsYou: [{ text: 'Reply to the landlord', taskId: 't1', from: 'email' }],
    today: [
      { text: 'Gym', time: '09:00' },
      { text: 'Dinner', time: '19:30', detail: 'Ola' },
    ],
    pickUpNext: [
      { text: 'Done already', taskId: 'gone' },
      { text: 'Book the boiler service', taskId: 't2' },
      { text: 'Read chapter 3' },
      { text: 'Fourth' },
    ],
    worthKnowing: [],
  };
  const open = [
    { id: 't1', text: 'Reply', kind: 'task' as const, done: false, createdAt: '' },
    { id: 't2', text: 'Boiler', kind: 'task' as const, done: false, createdAt: '' },
  ];
  const approval = {
    id: 'a1',
    chatId: 'c',
    chatTitle: 'Tidy',
    action: 'Run a command',
    tool: 'Bash',
    input: 'rm x',
    write: true,
    at: '',
  };

  it('picks the next timed thing, counts needs-you with approvals, drops done tasks', () => {
    const w = widgetState(board, open, [approval], new Date(2026, 11, 5, 12, 0));
    expect(w.next).toEqual({ text: 'Dinner', time: '19:30', detail: 'Ola' });
    expect(w.needsYou).toBe(2);
    expect(w.approval?.id).toBe('a1');
    expect(w.items.map((i) => i.text)).toEqual([
      'Reply to the landlord',
      'Book the boiler service',
      'Read chapter 3',
    ]);
    expect(w.items[0]).not.toHaveProperty('from');
  });

  it('is empty without a board', () => {
    const w = widgetState(undefined, [], [], new Date(2026, 11, 5, 22, 0));
    expect(w).toEqual({
      headline: '',
      builtAt: null,
      next: null,
      needsYou: 0,
      approval: null,
      items: [],
    });
  });
});

describe('Home task dates', () => {
  const now = new Date(2026, 11, 9, 10, 0);
  const t = (o: object) =>
    ({ id: 'x', text: 'x', kind: 'task', done: false, createdAt: '', ...o }) as never;
  it('hides dated tasks and reminders until their day', () => {
    expect(onHomeToday(t({ due: '2026-12-11' }), now)).toBe(false);
    expect(onHomeToday(t({ kind: 'reminder', remindAt: '2026-12-11T09:00:00' }), now)).toBe(false);
    expect(onHomeToday(t({ due: '2026-12-09' }), now)).toBe(true);
    expect(onHomeToday(t({ due: '2026-12-01' }), now)).toBe(true);
    expect(onHomeToday(t({}), now)).toBe(true);
  });
  it('shows later items within a week', () => {
    expect(onHomeToday(t({ kind: 'later', due: '2026-12-14' }), now)).toBe(true);
    expect(onHomeToday(t({ kind: 'later', due: '2027-03-01' }), now)).toBe(false);
  });
});
