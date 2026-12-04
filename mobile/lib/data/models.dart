import 'package:material_ui/material_ui.dart';

/// The ledger's data nouns. Field names follow the prototype's `TASKS` /
/// `LEDGER` records so the demo engine and the future API mapping stay legible.
enum TaskStatus { open, deferred, done, abandoned, skipped }

enum RecordStatus { done, abandoned, skipped }

enum Recurrence {
  none('none'),
  daily('daily'),
  weekly('weekly'),
  monthly('monthly'),
  yearly('yearly');

  const Recurrence(this.label);

  final String label;

  static Recurrence fromLabel(String value) =>
      Recurrence.values.firstWhere((r) => r.label == value, orElse: () => Recurrence.none);
}

enum TaskStyle {
  ring('ring'),
  wash('wash');

  const TaskStyle(this.key);

  final String key;
}

class Category {
  Category({required this.id, required this.name, required this.color});

  final int id;
  String name;
  Color color;
}

class Task {
  Task({
    required this.id,
    required this.title,
    required this.status,
    this.cat,
    this.flag = false,
    this.due,
    this.time = '',
    this.remind = false,
    this.rec = Recurrence.none,
    this.deferred,
    required this.created,
    this.notes,
    this.location,
  });

  final int id;
  String title;
  int? cat;
  TaskStatus status;
  bool flag;
  DateTime? due;
  String time;
  bool remind;
  Recurrence rec;
  DateTime? deferred;
  DateTime created;
  String? notes;
  String? location;

  bool get isOpen => status == TaskStatus.open || status == TaskStatus.deferred;
}

class LedgerEntry {
  LedgerEntry({
    required this.id,
    required this.title,
    required this.status,
    required this.at,
    this.cat,
    this.rec = Recurrence.none,
    this.reason,
  });

  final int id;
  final String title;
  final RecordStatus status;
  final DateTime at;
  final int? cat;
  final Recurrence rec;
  final String? reason;
}

/// One line of a record's append-only activity trail.
class ActivityEvent {
  const ActivityEvent(this.event, this.at, {this.note});

  final String event;
  final String at;
  final String? note;
}

/// The side menu's saved views (`VIEWS` in the prototype).
enum SavedView {
  next7('next7', 'Next 7 days'),
  allOpen('allopen', 'All open'),
  recurring('recurring', 'Recurring'),
  deferred('deferred', 'Deferred'),
  flagged('flagged', 'Flagged');

  const SavedView(this.key, this.label);

  final String key;
  final String label;
}

/// Today's scope chips: Due / Upcoming / Someday.
enum Scope {
  due('today', 'Due'),
  upcoming('upcoming', 'Upcoming'),
  someday('nodate', 'Someday');

  const Scope(this.key, this.label);

  final String key;
  final String label;
}

enum SortMode {
  due('Sort · due'),
  newest('Sort · newest first');

  const SortMode(this.label);

  final String label;
}

enum LedgerKind {
  done('done', 'Recorded'),
  abandoned('abandoned', 'Abandoned'),
  all('all', 'Everything');

  const LedgerKind(this.key, this.label);

  final String key;
  final String label;
}

enum ReviewRange {
  week('Week'),
  month('Month'),
  year('Year'),
  all('All time');

  const ReviewRange(this.label);

  final String label;
}
