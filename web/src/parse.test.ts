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
});
