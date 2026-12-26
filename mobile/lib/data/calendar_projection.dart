/// Virtual future occurrences of recurring series.
///
/// This is the Dart port of the deployed web rules in
/// `web/src/lib/calendar-recurrence.ts` (the authoritative projection
/// contract): server-resolved series root metadata, server-chosen latest
/// actionable occurrence, range-scoped persisted occurrences, strictly future
/// dates, inclusive end dates and Go `time.AddDate` chaining. Nothing here
/// persists or spawns anything.
library;

import 'calendar_models.dart';
import 'models.dart';
import 'recurrence_math.dart';

class CalendarForecast {
  const CalendarForecast({
    required this.rootId,
    required this.date,
    required this.task,
    required this.series,
    required this.provisional,
  });

  final int rootId;
  final String date;
  final Task task;
  final CalendarSeries series;

  /// Completion-anchored dates are estimates, not fixed appointments.
  final bool provisional;

  String get key => 'proj:$rootId:$date';
}

String? _dateOf(DateTime? value) => value == null ? null : formatCivilDate(value);

/// The date the first virtual occurrence is computed from, or null when no
/// reliable base exists.
String? seriesBaseDate(CalendarSeries series, String today) {
  final latest = series.latest;
  if (latest == null) return null;
  if (series.isCompletionAnchor) {
    if (latest.status == TaskStatus.deferred) {
      final deferred = _dateOf(latest.deferred);
      if (isValidCivilDate(deferred)) return deferred;
    }
    final due = _dateOf(latest.due);
    if (isValidCivilDate(due)) {
      return due!.compareTo(today) >= 0 ? due : today;
    }
    return null;
  }
  final instance = _dateOf(latest.instanceDate);
  if (isValidCivilDate(instance)) return instance;
  final due = _dateOf(latest.due);
  if (isValidCivilDate(due)) return due;
  return null;
}

String? seriesEndDate(CalendarSeries series) {
  if (isValidCivilDate(series.recurrenceEndDate)) return series.recurrenceEndDate;
  final rootEnd = _dateOf(series.rootTask.recurrenceEnd);
  if (isValidCivilDate(rootEnd)) return rootEnd;
  return null;
}

bool _safeToJumpMonthly(String date) {
  final d = parseCivilDate(date);
  return d != null && d.day <= 28;
}

bool _safeToJumpYearly(String date) {
  final d = parseCivilDate(date);
  return d != null && !(d.month == 2 && d.day == 29);
}

bool _safeToJump(String date, Recurrence recurrence) =>
    recurrence == Recurrence.monthly ? _safeToJumpMonthly(date) : _safeToJumpYearly(date);

/// The first occurrence at or after [lower], reached without walking from the
/// series start: daily/weekly jump arithmetically; monthly/yearly chain only
/// until the day-of-month settles out of overflow, then jump whole months/years.
String _firstOnOrAfter(String base, Recurrence recurrence, String lower) {
  if (recurrence == Recurrence.daily || recurrence == Recurrence.weekly) {
    final step = recurrence == Recurrence.daily ? 1 : 7;
    final gap = civilDayDifference(base, lower) ?? 0;
    final rawSteps = (gap / step).ceil();
    final steps = rawSteps < 1 ? 1 : rawSteps;
    var candidate = addCivilDate(base, days: steps * step);
    var guard = 0;
    while (candidate.compareTo(lower) < 0 && guard < 8) {
      candidate = addCivilDate(candidate, days: step);
      guard++;
    }
    return candidate;
  }

  var current = nextRecurrenceDate(recurrence, base) ?? base;
  var guard = 0;
  while (current.compareTo(lower) < 0 && !_safeToJump(current, recurrence) && guard < 240) {
    current = nextRecurrenceDate(recurrence, current) ?? current;
    guard++;
  }
  if (current.compareTo(lower) < 0) {
    final currentParts = parseCivilDate(current);
    final lowerParts = parseCivilDate(lower);
    if (currentParts != null && lowerParts != null) {
      if (recurrence == Recurrence.monthly) {
        final delta = monthsBetweenDates(current, lower);
        current = addCivilDate(current, months: delta < 0 ? 0 : delta);
      } else {
        final delta = lowerParts.year - currentParts.year;
        current = addCivilDate(current, years: delta < 0 ? 0 : delta);
      }
    }
    var extra = 0;
    while (current.compareTo(lower) < 0 && extra < 64) {
      current = nextRecurrenceDate(recurrence, current) ?? current;
      extra++;
    }
  }
  return current;
}

/// Virtual occurrences of one series within [from]..[to] inclusive.
///
/// Guarantees: stopped series and unknown recurrences produce nothing; dates
/// are strictly after [today] and after the base; an end date is inclusive;
/// dates already held by a persisted occurrence in `series.occurrences` are
/// suppressed; the loop is bounded and costs the same next week or in year 2400.
List<CalendarForecast> projectSeries(
  CalendarSeries series, {
  required String from,
  required String to,
  required String today,
}) {
  if (!isValidCivilDate(from) || !isValidCivilDate(to) || !isValidCivilDate(today)) return const [];
  if (from.compareTo(to) > 0) return const [];
  final recurrence = series.recurrence;
  if (recurrence == Recurrence.none) return const [];
  if (series.isStopped) return const [];
  final latest = series.latest;
  if (latest == null) return const [];

  final base = seriesBaseDate(series, today);
  if (base == null) return const [];

  final endDate = seriesEndDate(series);
  if (endDate != null && endDate.compareTo(base) <= 0) return const [];

  final occupied = <String>{};
  for (final occurrence in series.occurrences) {
    if (isValidCivilDate(occurrence.instanceDate)) occupied.add(occurrence.instanceDate!);
  }

  final afterToday = addCivilDate(today, days: 1);
  final afterBase = addCivilDate(base, days: 1);
  var lower = from;
  if (afterToday.compareTo(lower) > 0) lower = afterToday;
  if (afterBase.compareTo(lower) > 0) lower = afterBase;
  if (lower.compareTo(to) > 0) return const [];
  if (endDate != null && lower.compareTo(endDate) > 0) return const [];

  final out = <CalendarForecast>[];
  var current = _firstOnOrAfter(base, recurrence, lower);
  var guard = 0;
  while (current.compareTo(to) <= 0 && (endDate == null || current.compareTo(endDate) <= 0) && guard < 100000) {
    if (current.compareTo(today) > 0 &&
        current.compareTo(base) > 0 &&
        current.compareTo(from) >= 0 &&
        !occupied.contains(current)) {
      out.add(CalendarForecast(
        rootId: series.rootId,
        date: current,
        task: latest,
        series: series,
        provisional: series.isCompletionAnchor,
      ));
    }
    final next = nextRecurrenceDate(recurrence, current);
    if (next == null || next.compareTo(current) <= 0) break;
    current = next;
    guard++;
  }
  return out;
}
