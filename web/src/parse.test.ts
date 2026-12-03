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

  it('accepts a bare "repeat" as a weekly cadence, flagged as implied', () => {
    const parsed = parseCapture('Call mum tomorrow 11am repeat', CATS, NOW);
    expect(parsed.recurrence).toBe('weekly');
    expect(parsed.recurrence_implied).toBe(true);
    expect(parsed.title).toBe('Call mum');
  });

  it('marks an explicit cadence as not implied and honours an override', () => {
    const parsed = parseCapture('Stretch repeat daily', CATS, NOW);
    expect(parsed.recurrence_implied).toBe(false);
    expect(parsed.toInput('op', { recurrence: 'monthly' }).recurrence).toBe('monthly');
  });

  it('accepts "repeat <cadence>" and drops the keyword from the title', () => {
    const daily = parseCapture('Stretch repeat daily', CATS, NOW);
    expect(daily.recurrence).toBe('daily');
    expect(daily.title).toBe('Stretch');

    const monthly = parseCapture('Pay rent repeat monthly', CATS, NOW);
    expect(monthly.recurrence).toBe('monthly');
    expect(monthly.title).toBe('Pay rent');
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

  it('defaults a reminder to the final local clock time', () => {
    const parsed = parseCapture('Dentist today 15:00 remind', CATS, NOW);
    const input = parsed.toInput('op-1', { dueTime: '16:00', reminderEnabled: true });
    expect(input.due_time).toBe('16:00');
    expect(input.remind_at).toBe(new Date(2026, 10, 7, 16, 0).toISOString());
  });

  it('uses a separate typed reminder time for the clock and inherits the due date', () => {
    const parsed = parseCapture('Call family Sunday remind 11am', CATS, NOW);
    expect(parsed.due_at).toBe('2026-11-08');
    expect(parsed.due_time).toBe('11:00');
    expect(parsed.remind_at).toBe(new Date(2026, 10, 8, 11, 0).toISOString());
    expect(parsed.toInput('op-1', { dueTime: '11:00', reminderEnabled: true })).toMatchObject({
      due_at: '2026-11-08',
      due_time: '11:00',
      remind_at: new Date(2026, 10, 8, 11, 0).toISOString(),
    });
  });

  it('keeps an explicit reminder date and time separate from the due time', () => {
    const parsed = parseCapture('Pay rent tomorrow 3pm remind 9am next friday', CATS, NOW);
    expect(parsed.due_time).toBe('15:00');
    expect(parsed.remind_at).toBe(new Date(2026, 10, 13, 9, 0).toISOString());
    expect(parsed.toInput('op-1', { dueTime: '15:00', reminderEnabled: true }).remind_at)
      .toBe(new Date(2026, 10, 13, 9, 0).toISOString());
  });

  it('honors a manual reminder clock edit on the typed reminder date', () => {
    const parsed = parseCapture('Call family Sunday remind 11am', CATS, NOW);
    const input = parsed.toInput('op-1', {
      dueTime: '12:15',
      reminderEnabled: true,
      reminderTime: '12:15',
    });
    expect(input.due_time).toBe('12:15');
    expect(input.remind_at).toBe(new Date(2026, 10, 8, 12, 15).toISOString());
  });
});

describe('account-timezone capture parsing', () => {
  const NY_NOW = new Date('2026-11-08T02:30:00Z'); // Saturday 21:30 in New York.

  it('interprets natural-language due and reminder wall times in the account zone', () => {
    const parsed = parseCapture('Call mom tomorrow 3pm remind', CATS, NY_NOW, 'America/New_York');
    expect(parsed.due_at).toBe('2026-11-08');
    expect(parsed.due_time).toBe('15:00');
    expect(parsed.toInput('op-ny').remind_at).toBe('2026-11-08T20:00:00.000Z');
  });

  it('uses the account date when the UTC date has already crossed midnight', () => {
    const parsed = parseCapture('Pay mom tomorrow', CATS, NY_NOW, 'America/New_York');
    expect(parsed.due_at).toBe('2026-11-08');
    expect(parsed.due_time).toBeUndefined();
  });

  it('keeps a manual reminder edit on the account-zone due date', () => {
    const parsed = parseCapture('Dentist today 3pm remind', CATS, NY_NOW, 'America/New_York');
    expect(parsed.due_at).toBe('2026-11-07');
    expect(parsed.toInput('op-ny', {
      dueTime: '16:00',
      reminderEnabled: true,
      reminderTime: '16:00',
    })).toMatchObject({
      due_at: '2026-11-07',
      due_time: '16:00',
      remind_at: '2026-11-07T21:00:00.000Z',
    });
  });

  it('uses the account-zone due date for a manually entered reminder on a date-only capture', () => {
    const parsed = parseCapture('Dentist today remind', CATS, NY_NOW, 'America/New_York');
    expect(parsed.due_at).toBe('2026-11-07');
    expect(parsed.toInput('op-ny', {
      reminderEnabled: true,
      reminderTime: '09:00',
    }).remind_at).toBe('2026-11-07T14:00:00.000Z');
  });

  it('preserves explicit UTC and offset instants while keeping due fields in the owner zone', () => {
    const parsed = parseCapture('Sync 2026-11-08T15:00Z remind 2026-11-08T14:00+02:00', CATS, NY_NOW, 'America/New_York');
    expect(parsed.due_at).toBe('2026-11-08');
    expect(parsed.due_time).toBe('10:00');
    expect(parsed.remind_at).toBe('2026-11-08T12:00:00.000Z');
  });

  it('applies the earlier-occurrence policy to an ambiguous account-zone reminder', () => {
    const parsed = parseCapture('Policy check November 1 2026 1:30am remind', CATS, new Date('2026-01-01T12:00:00Z'), 'America/New_York');
    expect(parsed.due_at).toBe('2026-11-01');
    expect(parsed.due_time).toBe('01:30');
    expect(parsed.toInput('op-ny').remind_at).toBe('2026-11-01T05:30:00.000Z');
  });

  it('shifts a nonexistent account-zone reminder forward without changing its due wall time', () => {
    const parsed = parseCapture('Policy check March 8 2026 2:30am remind', CATS, new Date('2026-01-01T12:00:00Z'), 'America/New_York');
    expect(parsed.due_at).toBe('2026-03-08');
    expect(parsed.due_time).toBe('02:30');
    expect(parsed.toInput('op-ny').remind_at).toBe('2026-03-08T07:30:00.000Z');
  });

  it('keeps UTC parsing unchanged', () => {
    const parsed = parseCapture('Call mom tomorrow 3pm remind', CATS, NY_NOW, 'UTC');
    expect(parsed.due_at).toBe('2026-11-09');
    expect(parsed.due_time).toBe('15:00');
    expect(parsed.toInput('op-utc').remind_at).toBe('2026-11-09T15:00:00.000Z');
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
