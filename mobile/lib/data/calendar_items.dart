/// The Calendar's normalized read model: schedule, history and forecast items
/// derived from one range payload. Nothing here is persisted.
library;

import '../util/dates.dart';
import '../util/log_time.dart';
import 'calendar_models.dart';
import 'calendar_projection.dart';
import 'models.dart';
import 'recurrence_math.dart';

enum CalendarLayer { schedule, history, forecast }

enum CalendarItemKind { task, history, projection }

enum CalendarItemStatus { open, deferred, done, abandoned, skipped, reopened, created, projected }

class CalendarItem {
  const CalendarItem({
    required this.key,
    required this.kind,
    required this.layer,
    required this.status,
    required this.title,
    this.categoryId,
    required this.date,
    this.time,
    required this.task,
    this.activity,
    this.series,
    this.provisional = false,
    this.seriesRootId,
  });

  final String key;
  final CalendarItemKind kind;
  final CalendarLayer layer;
  final CalendarItemStatus status;
  final String title;
  final int? categoryId;

  /// `YYYY-MM-DD`, account timezone.
  final String date;

  /// `HH:MM` account wall-clock for timed items; null for date-only.
  final String? time;
  final Task task;
  final CalendarActivityEntry? activity;
  final CalendarSeries? series;
  final bool provisional;
  final int? seriesRootId;
}

final RegExp _timeRx = RegExp(r'^([01]\d|2[0-3]):[0-5]\d$');

String? validCalendarTime(String? value) =>
    value != null && _timeRx.hasMatch(value) ? value : null;

/// The one schedule rule: deferred tasks sit on `deferred_until` when present,
/// everything else sits on `due_at`. Open tasks without a date and deferred
/// tasks without `deferred_until` have no schedule placement.
String? schedulePlacementDate(Task task) {
  if (task.status == TaskStatus.open) return task.due == null ? null : isoDay(task.due!);
  if (task.status == TaskStatus.deferred) return task.deferred == null ? null : isoDay(task.deferred!);
  return null;
}

/// The original due date of a deferred task, kept as context only.
String? deferredFromDate(Task task) {
  if (task.status != TaskStatus.deferred || task.deferred == null || task.due == null) return null;
  return isoDay(task.due!);
}

CalendarItemStatus? _activityStatus(String event) => switch (event) {
      'completed' => CalendarItemStatus.done,
      'abandoned' => CalendarItemStatus.abandoned,
      'deferred' => CalendarItemStatus.deferred,
      'reopened' => CalendarItemStatus.reopened,
      'skipped' => CalendarItemStatus.skipped,
      'created' => CalendarItemStatus.created,
      _ => null,
    };

String _pad(int n) => n.toString().padLeft(2, '0');

/// Timeline items for one range, from the server payload plus (optionally) the
/// in-memory task list as a fallback for the Schedule layer.
///
/// - Schedule: open/deferred tasks placed by [schedulePlacementDate].
/// - History: one row per real `activity_log` event, placed by the
///   account-timezone date and time of its UTC timestamp; `created` rows are
///   kept for task details but omitted from the timeline.
/// - Forecasts: [projectSeries] over every server-resolved series.
List<CalendarItem> buildCalendarItems(
  CalendarRange range, {
  List<Task> fallbackTasks = const [],
  String? timezone,
  String? today,
}) {
  final from = range.from;
  final to = range.to;
  if (!isValidCivilDate(from) || !isValidCivilDate(to) || from.compareTo(to) > 0) return const [];
  final zone = (timezone ?? range.timezone).trim().isEmpty ? 'UTC' : (timezone ?? range.timezone);
  final items = <CalendarItem>[];

  final scheduleTasks = <int, Task>{};
  for (final task in fallbackTasks) {
    scheduleTasks[task.id] = task;
  }
  for (final task in range.tasks) {
    scheduleTasks[task.id] = task;
  }
  final seriesByRoot = {for (final s in range.series) s.rootId: s};
  for (final task in scheduleTasks.values) {
    if (task.status != TaskStatus.open && task.status != TaskStatus.deferred) continue;
    final date = schedulePlacementDate(task);
    if (date == null || date.compareTo(from) < 0 || date.compareTo(to) > 0) continue;
    final series = seriesByRoot[task.instanceOfId ?? task.id];
    items.add(CalendarItem(
      key: 'task:${task.id}',
      kind: CalendarItemKind.task,
      layer: CalendarLayer.schedule,
      status: task.status == TaskStatus.deferred ? CalendarItemStatus.deferred : CalendarItemStatus.open,
      title: task.title,
      categoryId: task.cat,
      date: date,
      time: validCalendarTime(task.time),
      task: task,
      series: series,
      seriesRootId: series?.rootId,
    ));
  }

  final todayDay = today ?? isoDay(accountToday(zone));
  for (final entry in range.activity) {
    final status = _activityStatus(entry.event);
    if (status == null || status == CalendarItemStatus.created) continue;
    final utc = entry.createdAtUtc;
    if (utc == null) continue;
    final wall = accountWallClock(utc, zone);
    final date = isoDay(wall);
    if (date.compareTo(from) < 0 || date.compareTo(to) > 0) continue;
    final task = entry.task;
    final series = seriesByRoot[task.instanceOfId ?? task.id];
    items.add(CalendarItem(
      key: 'act:${entry.id}',
      kind: CalendarItemKind.history,
      layer: CalendarLayer.history,
      status: status,
      title: task.title,
      categoryId: task.cat,
      date: date,
      time: validCalendarTime('${_pad(wall.hour)}:${_pad(wall.minute)}'),
      task: task,
      activity: entry,
      series: series,
      seriesRootId: series?.rootId,
    ));
  }

  for (final series in range.series) {
    for (final forecast in projectSeries(series, from: from, to: to, today: todayDay)) {
      final time = validCalendarTime(forecast.task.time) ?? validCalendarTime(series.rootTask.time);
      items.add(CalendarItem(
        key: forecast.key,
        kind: CalendarItemKind.projection,
        layer: CalendarLayer.forecast,
        status: CalendarItemStatus.projected,
        title: forecast.task.title,
        categoryId: forecast.task.cat ?? series.rootTask.cat,
        date: forecast.date,
        time: time,
        task: forecast.task,
        series: series,
        provisional: forecast.provisional,
        seriesRootId: series.rootId,
      ));
    }
  }

  items.sort((a, b) {
    final byDate = a.date.compareTo(b.date);
    if (byDate != 0) return byDate;
    final aTimed = a.time == null ? 0 : 1;
    final bTimed = b.time == null ? 0 : 1;
    if (aTimed != bTimed) return aTimed - bTimed;
    final byTime = (a.time ?? '').compareTo(b.time ?? '');
    if (byTime != 0) return byTime;
    return a.key.compareTo(b.key);
  });
  return items;
}
