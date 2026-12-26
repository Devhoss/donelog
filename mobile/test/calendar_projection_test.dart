import 'dart:convert';
import 'dart:io';

import 'package:donelog/data/calendar_models.dart';
import 'package:donelog/data/calendar_projection.dart';
import 'package:donelog/data/models.dart';
import 'package:donelog/data/recurrence_math.dart';
import 'package:flutter_test/flutter_test.dart';

DateTime? _day(String? value) => value == null || value.isEmpty ? null : DateTime.tryParse(value);

Task _task({
  int id = 1,
  String title = 'Water the plants',
  TaskStatus status = TaskStatus.open,
  String? due,
  String? deferred,
  String? instanceDate,
  String time = '',
  Recurrence rec = Recurrence.daily,
  int? cat,
}) =>
    Task(
      id: id,
      title: title,
      status: status,
      cat: cat,
      due: _day(due),
      deferred: _day(deferred),
      instanceDate: _day(instanceDate),
      time: time,
      rec: rec,
      created: DateTime.utc(2027, 1, 1),
    );

CalendarSeries _series({
  int rootId = 1,
  Recurrence recurrence = Recurrence.daily,
  String anchor = 'fixed',
  String? endDate,
  String? stoppedAt,
  Task? root,
  Task? latest,
  List<CalendarOccurrence> occurrences = const [],
}) {
  final rootTask = root ?? _task(id: rootId, rec: recurrence);
  return CalendarSeries(
    rootId: rootId,
    recurrence: recurrence,
    recurrenceAnchor: anchor,
    recurrenceEndDate: endDate,
    seriesStoppedAt: stoppedAt,
    rootTask: rootTask,
    latest: latest ?? _task(id: rootId, rec: recurrence, instanceDate: '2027-01-10'),
    occurrences: occurrences,
  );
}

List<String> _dates(List<CalendarForecast> forecasts) => [for (final f in forecasts) f.date];

void main() {
  group('shared recurrence vectors', () {
    late Map<String, dynamic> vectors;

    setUpAll(() {
      final candidates = [
        '../server/internal/store/testdata/recurrence_vectors.json',
        'server/internal/store/testdata/recurrence_vectors.json',
      ];
      final file = candidates.map(File.new).firstWhere((f) => f.existsSync(),
          orElse: () => throw StateError('recurrence_vectors.json not found'));
      vectors = jsonDecode(file.readAsStringSync()) as Map<String, dynamic>;
    });

    test('every vector matches nextRecurrenceDate chaining', () {
      final cases = (vectors['cases'] as List).cast<Map<String, dynamic>>();
      expect(cases, isNotEmpty);
      for (final c in cases) {
        final rec = Recurrence.fromLabel(c['recurrence'] as String);
        final start = c['start'] as String;
        final end = (c['end_date'] as String?) ?? '';
        final steps = c['steps'] as int;
        final expected = (c['expected'] as List).cast<String>();
        final got = <String>[];
        var current = start;
        for (var i = 0; i < steps; i++) {
          final next = nextRecurrenceDate(rec, current);
          if (next == null) break;
          current = next;
          if (end.isNotEmpty && next.compareTo(end) > 0) continue;
          got.add(next);
        }
        expect(got, expected, reason: c['name'] as String);
      }
    });

    test('projection in one range reproduces chained dates', () {
      final cases = (vectors['cases'] as List).cast<Map<String, dynamic>>();
      for (final c in cases) {
        final rec = Recurrence.fromLabel(c['recurrence'] as String);
        if (rec == Recurrence.none) continue;
        final start = c['start'] as String;
        final end = (c['end_date'] as String?) ?? '';
        final expected = (c['expected'] as List).cast<String>();
        if (expected.isEmpty) continue;
        final last = expected.last;
        final anchor = (c['anchor'] as String?) ?? 'fixed';
        final series = _series(
          recurrence: rec,
          anchor: anchor,
          endDate: end.isEmpty ? null : end,
          latest: _task(
            instanceDate: start,
            due: anchor == 'completion' ? start : null,
            rec: rec,
          ),
        );
        final from = addCivilDate(start, days: 1);
        final to = end.isNotEmpty ? end : last;
        final got = _dates(projectSeries(series, from: from, to: to, today: start));
        final upToLast = expected.where((d) => d.compareTo(to) <= 0).toList();
        expect(got, upToLast, reason: c['name'] as String);
      }
    });
  });

  group('projectSeries bases', () {
    test('fixed series uses the instance date, strictly after base and today', () {
      final series = _series(
        recurrence: Recurrence.monthly,
        latest: _task(instanceDate: '2027-01-31', rec: Recurrence.monthly),
      );
      final got = _dates(projectSeries(series, from: '2027-01-01', to: '2027-05-31', today: '2027-01-01'));
      expect(got, ['2027-03-03', '2027-04-03', '2027-05-03']);
    });

    test('fixed series without instance date falls back to due date', () {
      final series = _series(
        recurrence: Recurrence.weekly,
        latest: _task(due: '2027-02-01', rec: Recurrence.weekly),
      );
      final got = _dates(projectSeries(series, from: '2027-02-01', to: '2027-02-20', today: '2027-02-01'));
      expect(got, ['2027-02-08', '2027-02-15']);
    });

    test('fixed series with no base or due produces nothing', () {
      final series = _series(latest: _task(id: 1));
      expect(seriesBaseDate(series, '2027-02-01'), isNull);
      expect(projectSeries(series, from: '2027-02-01', to: '2027-03-01', today: '2027-02-01'), isEmpty);
    });

    test('completion anchor uses deferred_until even without a due date', () {
      final latest = _task(
        status: TaskStatus.deferred,
        deferred: '2027-02-10',
        rec: Recurrence.weekly,
      );
      final series = _series(anchor: 'completion', recurrence: Recurrence.weekly, latest: latest);
      expect(seriesBaseDate(series, '2027-02-05'), '2027-02-10');
      final got = _dates(projectSeries(series, from: '2027-02-01', to: '2027-02-28', today: '2027-02-05'));
      expect(got, ['2027-02-17', '2027-02-24']);
    });

    test('completion anchor open task with a future due anchors on the due date', () {
      final series = _series(
        anchor: 'completion',
        recurrence: Recurrence.daily,
        latest: _task(due: '2027-02-10', rec: Recurrence.daily),
      );
      expect(seriesBaseDate(series, '2027-02-05'), '2027-02-10');
      expect(
        _dates(projectSeries(series, from: '2027-02-01', to: '2027-02-12', today: '2027-02-05')),
        ['2027-02-11', '2027-02-12'],
      );
    });

    test('completion anchor overdue task anchors on today', () {
      final series = _series(
        anchor: 'completion',
        recurrence: Recurrence.daily,
        latest: _task(due: '2027-02-01', rec: Recurrence.daily),
      );
      expect(seriesBaseDate(series, '2027-02-05'), '2027-02-05');
      expect(
        _dates(projectSeries(series, from: '2027-02-01', to: '2027-02-07', today: '2027-02-05')),
        ['2027-02-06', '2027-02-07'],
      );
    });

    test('completion anchor undated task has no projections', () {
      final series = _series(anchor: 'completion', latest: _task(rec: Recurrence.daily));
      expect(seriesBaseDate(series, '2027-02-05'), isNull);
      expect(projectSeries(series, from: '2027-02-01', to: '2027-02-28', today: '2027-02-05'), isEmpty);
    });

    test('completion anchor forecasts are provisional, fixed are not', () {
      final completion = _series(
        anchor: 'completion',
        latest: _task(due: '2027-02-01', rec: Recurrence.daily),
      );
      final fixed = _series(latest: _task(instanceDate: '2027-02-01', rec: Recurrence.daily));
      final completionForecasts =
          projectSeries(completion, from: '2027-02-01', to: '2027-02-07', today: '2027-02-05');
      expect(completionForecasts, isNotEmpty);
      expect(completionForecasts.every((f) => f.provisional), isTrue);
      final fixedForecasts = projectSeries(fixed, from: '2027-02-01', to: '2027-02-07', today: '2027-02-05');
      expect(fixedForecasts, isNotEmpty);
      expect(fixedForecasts.every((f) => !f.provisional), isTrue);
    });
  });

  group('projectSeries boundaries', () {
    test('strictly future even when the range starts in the past', () {
      final series = _series(latest: _task(instanceDate: '2027-01-01'));
      final got = _dates(projectSeries(series, from: '2026-12-20', to: '2027-01-12', today: '2027-01-10'));
      expect(got, ['2027-01-11', '2027-01-12']);
    });

    test('end date is inclusive and an end at or before the base yields nothing', () {
      final inclusive = _series(endDate: '2027-01-15', latest: _task(instanceDate: '2027-01-10'));
      expect(
        _dates(projectSeries(inclusive, from: '2027-01-01', to: '2027-02-28', today: '2027-01-10')),
        ['2027-01-11', '2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15'],
      );
      final tooEarly = _series(endDate: '2027-01-10', latest: _task(instanceDate: '2027-01-10'));
      expect(projectSeries(tooEarly, from: '2027-01-01', to: '2027-02-28', today: '2027-01-10'), isEmpty);
    });

    test('stopped series never projects', () {
      final series = _series(stoppedAt: '2027-01-05T10:00:00Z', latest: _task(instanceDate: '2027-01-10'));
      expect(projectSeries(series, from: '2027-01-01', to: '2027-02-28', today: '2027-01-01'), isEmpty);
    });

    test('recurrence none never projects', () {
      final series = _series(recurrence: Recurrence.none, latest: _task(instanceDate: '2027-01-10'));
      expect(projectSeries(series, from: '2027-01-01', to: '2027-02-28', today: '2027-01-01'), isEmpty);
    });

    test('persisted occurrences suppress matching forecast dates', () {
      final series = _series(
        latest: _task(instanceDate: '2027-01-10'),
        occurrences: const [
          CalendarOccurrence(id: 2, instanceDate: '2027-01-12', status: 'open'),
          CalendarOccurrence(id: 3, instanceDate: '2027-01-14', status: 'done'),
        ],
      );
      final got = _dates(projectSeries(series, from: '2027-01-10', to: '2027-01-16', today: '2027-01-10'));
      expect(got, ['2027-01-11', '2027-01-13', '2027-01-15', '2027-01-16']);
    });

    test('range after today is clipped to the range', () {
      final series = _series(latest: _task(instanceDate: '2027-01-01'));
      final got = _dates(projectSeries(series, from: '2027-03-01', to: '2027-03-04', today: '2027-02-01'));
      expect(got, ['2027-03-01', '2027-03-02', '2027-03-03', '2027-03-04']);
    });

    test('reversed or invalid input produces nothing', () {
      final series = _series(latest: _task(instanceDate: '2027-01-01'));
      expect(projectSeries(series, from: '2027-02-01', to: '2027-01-01', today: '2027-01-01'), isEmpty);
      expect(projectSeries(series, from: '2027-02-30', to: '2027-03-01', today: '2027-01-01'), isEmpty);
    });

    test('far-future forecasts stay cheap and correct', () {
      final monthly = _series(
        recurrence: Recurrence.monthly,
        latest: _task(id: 1, instanceDate: '2000-01-15', rec: Recurrence.monthly),
      );
      final monthlyDates = _dates(projectSeries(
        monthly,
        from: '2400-01-01',
        to: '2400-03-31',
        today: '2026-12-26',
      ));
      expect(monthlyDates, ['2400-01-15', '2400-02-15', '2400-03-15']);

      final yearly = _series(
        recurrence: Recurrence.yearly,
        latest: _task(id: 1, instanceDate: '2000-02-29', rec: Recurrence.yearly),
      );
      final yearlyDates = _dates(projectSeries(
        yearly,
        from: '2396-01-01',
        to: '2412-12-31',
        today: '2026-12-26',
      ));
      expect(yearlyDates, ['2396-03-01', '2397-03-01', '2398-03-01', '2399-03-01', '2400-03-01', '2401-03-01', '2402-03-01', '2403-03-01', '2404-03-01', '2405-03-01', '2406-03-01', '2407-03-01', '2408-03-01', '2409-03-01', '2410-03-01', '2411-03-01', '2412-03-01']);

      final weekly = _series(
        recurrence: Recurrence.weekly,
        latest: _task(id: 1, instanceDate: '2000-01-01', rec: Recurrence.weekly),
      );
      final weeklyDates = _dates(projectSeries(
        weekly,
        from: '2400-01-01',
        to: '2400-01-31',
        today: '2026-12-26',
      ));
      expect(weeklyDates.first, '2400-01-01');
      expect(weeklyDates.length, 5);
      for (var i = 1; i < weeklyDates.length; i++) {
        expect(civilDayDifference(weeklyDates[i - 1], weeklyDates[i]), 7);
      }
    });
  });
}
