import { describe, expect, it } from 'vitest';
import { parseCapture, newClientOpId } from './lib/parse';
import type { Category } from './lib/types';

const CATS: Category[] = [
  { id: 1, name: 'Work', color: '#0A84FF' },
  { id: 2, name: 'Money', color: '#30D158' },
  { id: 3, name: 'Personal', color: '#FF375F' },
  { id: 4, name: 'Admin', color: '#FF9F0A' },
  { id: 5, name: 'Health', color: '#BF5AF2' },
];

const NOW = new Date(2026, 10, 7, 10, 0, 0);

describe('capture parsing', () => {
  it('produces structured fields for a rich capture line', () => {
    const parsed = parseCapture('Pay rent #money tomorrow 3pm !flag monthly remind 9am next friday', CATS, NOW);
    expect(parsed.title).toBe('Pay rent');
    expect(parsed.category_id).toBe(2);
    expect(parsed.category_name).toBe('Money');
    expect(parsed.due_at).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(parsed.due_time).toBe('15:00');
    expect(parsed.recurrence).toBe('monthly');
    expect(parsed.priority).toBe('flag');
    expect(parsed.reminder_enabled).toBe(true);
    const input = parsed.toInput('op-1');
    expect(input.client_op_id).toBe('op-1');
    expect(input.title).toBe('Pay rent');
  });

  it('handles no-date captures', () => {
    const parsed = parseCapture('Read the book', CATS, NOW);
    expect(parsed.title).toBe('Read the book');
    expect(parsed.due_at).toBeUndefined();
    expect(parsed.recurrence).toBe('none');
    expect(parsed.priority).toBe('none');
    expect(parsed.reminder_enabled).toBe(false);
  });

  it('recognises weekly recurrence and #category', () => {
    const parsed = parseCapture('Dentist #health weekly', CATS, NOW);
    expect(parsed.category_id).toBe(5);
    expect(parsed.recurrence).toBe('weekly');
    expect(parsed.title).toBe('Dentist');
  });

  it('generates unique client op ids', () => {
    expect(newClientOpId()).not.toBe(newClientOpId());
  });

  it('date-only phrases produce due_at with NO due_time (chrono forwardDate bug)', () => {
    const cases: [string, string][] = [
      ['Pay mom #money tomorrow', '2026-11-08'],
      ['Pay mom #money Friday', '2026-11-13'],
      ['Pay mom #money Nov 10', '2026-11-10'],
      ['Pay mom #money in 3 days', '2026-11-10'],
    ];
    for (const [input, expected] of cases) {
      const parsed = parseCapture(input, CATS, NOW);
      expect(parsed.due_at, input).toBe(expected);
      expect(parsed.due_time, input).toBeUndefined();
      expect(parsed.toInput('op-x').due_time, input).toBeUndefined();
    }
  });

  it('keeps due_time only for explicit-time phrases', () => {
    const parsed = parseCapture('Pay mom #money tomorrow 3pm', CATS, NOW);
    expect(parsed.due_at).toBe('2026-11-08');
    expect(parsed.due_time).toBe('15:00');
    const parsed24 = parseCapture('Pay mom #money Nov 10 15:00', CATS, NOW);
    expect(parsed24.due_time).toBe('15:00');
  });
});

describe('flag punctuation', () => {
  it.each(['Doctor appointment. Tuesday, 2 PM. #health!', 'remind!', 'x ! remind', 'call now !'])('standalone or trailing ! flags (%s)', (text) => {
    expect(parseCapture(text, CATS, NOW).priority).toBe('flag');
  });
  it('does not flag glued !x', () => {
    expect(parseCapture('not a flag!x', CATS, NOW).priority).toBe('none');
  });
});
