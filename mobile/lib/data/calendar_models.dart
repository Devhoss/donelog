import '../util/log_time.dart';
import 'models.dart';
import 'recurrence_math.dart';
import 'task_mapper.dart';

/// One persisted instance of a recurring series inside the requested range.
class CalendarOccurrence {
  const CalendarOccurrence({required this.id, this.instanceDate, required this.status});

  final int id;
  final String? instanceDate;
  final String status;

  factory CalendarOccurrence.fromJson(Map<String, dynamic> json) => CalendarOccurrence(
        id: mapInt(json['id']) ?? 0,
        instanceDate: (json['instance_date'] as String?)?.isNotEmpty == true ? json['instance_date'] as String : null,
        status: (json['status'] as String?) ?? 'open',
      );
}

/// A recurring series as the server resolves it: root metadata over the whole
/// series, the latest actionable occurrence, and the persisted occurrences
/// that fall inside the requested range.
class CalendarSeries {
  const CalendarSeries({
    required this.rootId,
    required this.recurrence,
    required this.recurrenceAnchor,
    this.recurrenceEndDate,
    this.seriesStoppedAt,
    required this.rootTask,
    this.latest,
    this.occurrences = const [],
  });

  final int rootId;
  final Recurrence recurrence;
  final String recurrenceAnchor;
  final String? recurrenceEndDate;
  final String? seriesStoppedAt;
  final Task rootTask;
  final Task? latest;
  final List<CalendarOccurrence> occurrences;

  bool get isCompletionAnchor => recurrenceAnchor == 'completion';
  bool get isStopped => (seriesStoppedAt ?? '').isNotEmpty;

  factory CalendarSeries.fromJson(Map<String, dynamic> json) {
    final root = json['root_task'];
    final rootMap = root is Map ? root.cast<String, dynamic>() : null;
    final latest = json['latest'];
    final occurrences = json['occurrences'];
    final anchor = json['recurrence_anchor'] ?? rootMap?['recurrence_anchor'];
    return CalendarSeries(
      rootId: mapInt(json['root_id']) ?? 0,
      recurrence: Recurrence.fromLabel((json['recurrence'] as String?) ?? 'none'),
      recurrenceAnchor: anchor == 'completion' ? 'completion' : 'fixed',
      recurrenceEndDate: (json['recurrence_end_date'] as String?)?.isNotEmpty == true
          ? json['recurrence_end_date'] as String
          : null,
      seriesStoppedAt: (json['series_stopped_at'] as String?)?.isNotEmpty == true
          ? json['series_stopped_at'] as String
          : null,
      rootTask: rootMap != null ? taskFromRow(rootMap) : _placeholderTask(),
      latest: latest is Map ? taskFromRow(latest.cast<String, dynamic>()) : null,
      occurrences: [
        if (occurrences is List)
          for (final row in occurrences)
            if (row is Map) CalendarOccurrence.fromJson(row.cast<String, dynamic>()),
      ],
    );
  }

  static Task _placeholderTask() => Task(id: 0, title: '', status: TaskStatus.open, created: DateTime.now());
}

/// One append-only activity row from the range payload, carrying its task.
class CalendarActivityEntry {
  const CalendarActivityEntry({
    required this.id,
    required this.taskId,
    required this.event,
    this.note = '',
    required this.createdAt,
    required this.task,
  });

  final int id;
  final int taskId;
  final String event;
  final String note;

  /// RFC3339 UTC timestamp exactly as the server sent it.
  final String createdAt;
  final Task task;

  DateTime? get createdAtUtc => parseUtcStamp(createdAt);

  factory CalendarActivityEntry.fromJson(Map<String, dynamic> json) {
    final task = json['task'];
    return CalendarActivityEntry(
      id: mapInt(json['id']) ?? 0,
      taskId: mapInt(json['task_id']) ?? 0,
      event: (json['event'] as String?) ?? '',
      note: (json['note'] as String?) ?? '',
      createdAt: (json['created_at'] as String?) ?? '',
      task: task is Map ? taskFromRow(task.cast<String, dynamic>()) : CalendarSeries._placeholderTask(),
    );
  }
}

/// `GET /api/calendar?from&to` body.
class CalendarRange {
  const CalendarRange({
    required this.from,
    required this.to,
    required this.timezone,
    this.tasks = const [],
    this.series = const [],
    this.activity = const [],
  });

  final String from;
  final String to;
  final String timezone;
  final List<Task> tasks;
  final List<CalendarSeries> series;
  final List<CalendarActivityEntry> activity;

  factory CalendarRange.fromJson(Map<String, dynamic> json) {
    final tasks = json['tasks'];
    final series = json['series'];
    final activity = json['activity'];
    return CalendarRange(
      from: (json['from'] as String?) ?? '',
      to: (json['to'] as String?) ?? '',
      timezone: (json['timezone'] as String?) ?? 'UTC',
      tasks: [
        if (tasks is List)
          for (final row in tasks)
            if (row is Map) taskFromRow(row.cast<String, dynamic>()),
      ],
      series: [
        if (series is List)
          for (final row in series)
            if (row is Map) CalendarSeries.fromJson(row.cast<String, dynamic>()),
      ],
      activity: [
        if (activity is List)
          for (final row in activity)
            if (row is Map) CalendarActivityEntry.fromJson(row.cast<String, dynamic>()),
      ],
    );
  }

  /// The series entry a task belongs to (root or child), if any.
  CalendarSeries? seriesForTask(Task task) {
    final rootId = task.instanceOfId ?? task.id;
    for (final s in series) {
      if (s.rootId == rootId) return s;
    }
    return null;
  }
}

/// The server rejects only ranges whose date difference exceeds 731 days:
/// 2024-01-01..2026-01-01 (731 days) is accepted, 2024-01-01..2026-01-02 (732)
/// is not.
const int maxCalendarRangeDays = 731;

/// True when both dates are real `YYYY-MM-DD`, `from <= to`, and the difference
/// does not exceed the server's [maxCalendarRangeDays].
bool isValidCalendarRange(String from, String to) {
  if (!isValidCivilDate(from) || !isValidCivilDate(to)) return false;
  final days = civilDayDifference(from, to);
  return days != null && days >= 0 && days <= maxCalendarRangeDays;
}
