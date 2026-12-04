import 'package:material_ui/material_ui.dart';

import '../util/dates.dart';
import 'models.dart';

/// The demo ledger is seeded relative to the day the app opens, so the week
/// strip, the overdue pile and the Review charts always line up with "today".
final DateTime demoToday = dateOnly(DateTime.now());

List<Category> demoCategories() => [
      Category(id: 1, name: 'Health', color: const Color(0xFF4E9E6F)),
      Category(id: 2, name: 'Money', color: const Color(0xFFC08A2D)),
      Category(id: 3, name: 'Work', color: const Color(0xFF5B7EA6)),
      Category(id: 4, name: 'Home', color: const Color(0xFFC25E4A)),
      Category(id: 5, name: 'Learning', color: const Color(0xFF8E68A8)),
    ];

List<Task> demoTasks([DateTime? now]) {
  final t = now ?? demoToday;
  DateTime d(int offset) => addDays(t, offset);
  return [
    Task(
      id: 12,
      title: 'Pay car insurance',
      cat: 2,
      status: TaskStatus.open,
      flag: true,
      due: d(-3),
      time: '17:00',
      remind: true,
      created: d(-10),
      notes: 'Policy 88-A, renewal notice in the drawer.',
    ),
    Task(
      id: 11,
      title: 'Renew passport photos — two new prints against a white background, before the consulate appointment',
      cat: 4,
      status: TaskStatus.deferred,
      due: d(-2),
      deferred: d(-1),
      created: d(-14),
    ),
    Task(
      id: 21,
      title: 'Dentist appointment',
      cat: 1,
      status: TaskStatus.open,
      due: d(0),
      time: '15:00',
      remind: true,
      created: d(-8),
      notes: 'Dr. Ivanova, bring the X-ray folder.',
    ),
    Task(
      id: 22,
      title: 'Send invoice to Marta',
      cat: 3,
      status: TaskStatus.open,
      flag: true,
      due: d(0),
      time: '18:00',
      rec: Recurrence.monthly,
      created: d(-27),
      notes: 'Studio retainer, October.',
    ),
    Task(
      id: 23,
      title: 'Water the plants',
      cat: 4,
      status: TaskStatus.open,
      due: d(0),
      created: d(-1),
    ),
    Task(
      id: 24,
      title: 'Read 20 pages — Caught by the River',
      cat: 5,
      status: TaskStatus.open,
      due: d(0),
      rec: Recurrence.daily,
      created: d(-18),
    ),
    Task(
      id: 31,
      title: 'Book flights for the December trip',
      cat: 2,
      status: TaskStatus.open,
      due: d(2),
      remind: true,
      created: d(-6),
    ),
    Task(
      id: 32,
      title: 'Monthly budget review',
      cat: 2,
      status: TaskStatus.open,
      due: addDays(DateTime(t.year, t.month + 1, 1), 0),
      time: '09:00',
      rec: Recurrence.monthly,
      created: d(-54),
    ),
    Task(
      id: 33,
      title: 'Call grandmother',
      cat: 4,
      status: TaskStatus.open,
      due: d(1),
      rec: Recurrence.weekly,
      created: d(-74),
    ),
    Task(
      id: 41,
      title: 'Sort the garage shelves',
      cat: 4,
      status: TaskStatus.open,
      created: d(-39),
    ),
    Task(
      id: 42,
      title: 'Outline essay on marginalia',
      cat: 5,
      status: TaskStatus.open,
      created: d(-23),
      notes: 'Three sources found; thesis is "notes are a second self".',
    ),
    Task(
      id: 43,
      title: 'Fix the leaking kitchen tap washer',
      cat: 4,
      status: TaskStatus.deferred,
      due: d(7),
      deferred: d(7),
      created: d(-16),
    ),
  ];
}

List<LedgerEntry> demoLedger([DateTime? now]) {
  final t = now ?? demoToday;
  final last = DateTime(t.year, t.month - 1, 1);
  return [
    LedgerEntry(
      id: 81,
      title: 'Submit VAT return',
      cat: 2,
      status: RecordStatus.done,
      at: DateTime(t.year, t.month, t.day, 18, 22),
    ),
    LedgerEntry(
      id: 82,
      title: 'Morning swim — 40 laps',
      cat: 1,
      status: RecordStatus.done,
      at: DateTime(t.year, t.month, t.day, 7, 40),
    ),
    LedgerEntry(
      id: 83,
      title: 'Weekly review with the team',
      cat: 3,
      status: RecordStatus.done,
      at: DateTime(t.year, t.month, t.day - 2, 16, 5),
      rec: Recurrence.weekly,
    ),
    LedgerEntry(
      id: 84,
      title: 'Fix the porch light',
      cat: 4,
      status: RecordStatus.done,
      at: DateTime(t.year, t.month, t.day - 3, 19, 48),
    ),
    LedgerEntry(
      id: 85,
      title: 'Gym trial membership',
      cat: 1,
      status: RecordStatus.abandoned,
      at: DateTime(t.year, t.month, t.day - 4, 9, 10),
      reason: 'Too far from home — kept the note, joined the pool instead.',
    ),
    LedgerEntry(
      id: 86,
      title: 'Rewrite the reading-list page',
      cat: 5,
      status: RecordStatus.done,
      at: DateTime(t.year, t.month, t.day - 5, 21, 12),
    ),
    LedgerEntry(
      id: 87,
      title: 'Back up the photo archive',
      cat: 4,
      status: RecordStatus.done,
      at: DateTime(t.year, t.month, t.day - 6, 23, 2),
      rec: Recurrence.monthly,
    ),
    LedgerEntry(
      id: 88,
      title: 'Reorganise the bookmark bar',
      cat: 5,
      status: RecordStatus.skipped,
      at: DateTime(t.year, t.month, t.day - 7, 10, 0),
    ),
    LedgerEntry(
      id: 91,
      title: 'Book the dentist',
      cat: 1,
      status: RecordStatus.done,
      at: DateTime(last.year, last.month, 19, 11, 31),
    ),
    LedgerEntry(
      id: 92,
      title: 'Finish the tax folder',
      cat: 2,
      status: RecordStatus.done,
      at: DateTime(last.year, last.month, 17, 20, 44),
    ),
    LedgerEntry(
      id: 93,
      title: 'Repaint the hallway',
      cat: 4,
      status: RecordStatus.abandoned,
      at: DateTime(last.year, last.month, 8, 18, 0),
      reason: 'Waiting on the landlord, not mine to paint.',
    ),
    LedgerEntry(
      id: 94,
      title: 'Draft November newsletter',
      cat: 3,
      status: RecordStatus.done,
      at: DateTime(last.year, last.month, 4, 15, 27),
      rec: Recurrence.monthly,
    ),
  ];
}

Map<int, List<ActivityEvent>> demoActivity([DateTime? now]) {
  final t = now ?? demoToday;
  String at(int offset) => fmtDay(addDays(t, offset));
  return {
    21: [
      ActivityEvent('created', '${at(-8)} · 09:12'),
      ActivityEvent('edited', '${at(-8)} · 09:13', note: 'Added the X-ray reminder note.'),
      ActivityEvent('reminder set', '${at(-2)} · 20:30', note: 'Phone alarm · today 14:30'),
    ],
    12: [
      ActivityEvent('created', '${at(-10)} · 12:40'),
      ActivityEvent('flagged', '${at(-4)} · 08:02'),
      ActivityEvent('reminder set', '${at(-4)} · 08:03', note: '1 day before due'),
    ],
    32: [
      ActivityEvent('created', '${at(-54)} · 10:00'),
      ActivityEvent('deferred', '${at(-27)} · 09:00', note: 'from Nov 1 → Dec 1'),
      ActivityEvent('recurring', 'monthly · anchored to the 1st'),
    ],
  };
}

/// Recent searches offered above the search results.
const List<String> demoRecents = ['#Money', 'flagged', 'dentist', 'monthly'];

/// The capture bar's rotating syntax examples, as plain text.
const List<String> demoCaptureExamples = [
  'Dentist #Health tomorrow 15:00',
  'Pay rent #Money monthly !',
  'Call mum Friday remind',
  'Water plants weekly',
];

/// The copy the prototype uses for each empty state.
class EmptyCopy {
  static const quietLedgerTitle = 'A quiet ledger.';
  static const quietLedgerBody =
      'Nothing owed today. Log something done with the bar above — plain words are enough.';
  static const noLinesTitle = 'No lines yet.';
  static const noLinesBody =
      'Records land here the moment they are made — nothing is ever deleted.';
  static const noMatchesTitle = 'Nothing under that name.';
}
