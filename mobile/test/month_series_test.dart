import 'package:donelog/util/month_series.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('MonthSeries.build', () {
    test('an empty month keeps a whole-month axis and the minimum height', () {
      final series = MonthSeries.build(today: DateTime(2026, 12, 5), records: const []);
      expect(series.isEmpty, isTrue);
      expect(series.total, 0);
      expect(series.elapsedDays, 5);
      expect(series.counts.length, 31);
      expect(series.counts.every((c) => c == 0), isTrue);
      expect(series.yMax, 3, reason: 'a quiet month must not look flat');
      expect(series.activeDays, 0);
    });

    test('the first day of the month plots a single day', () {
      final series = MonthSeries.build(
        today: DateTime(2026, 1, 1),
        records: [DateTime(2026, 1, 1, 9, 30)],
      );
      expect(series.elapsedDays, 1);
      expect(series.total, 1);
      expect(series.elapsed, [1]);
      expect(series.counts.length, 31, reason: 'January has 31 days');
    });

    test('records from another month are ignored at the boundary', () {
      final series = MonthSeries.build(
        today: DateTime(2026, 12, 5),
        records: [
          DateTime(2026, 11, 30, 23, 0), // November: not this month
          DateTime(2026, 12, 1, 8, 0),
          DateTime(2026, 12, 5, 23, 59, 59),
        ],
      );
      expect(series.total, 2);
      expect(series.counts.first, 1);
      expect(series.counts[4], 1);
      expect(series.total, series.elapsed.fold(0, (a, b) => a + b));
    });

    test('a record after today is bucketed but never counted or plotted', () {
      final series = MonthSeries.build(
        today: DateTime(2026, 12, 5),
        records: [DateTime(2026, 12, 2, 9), DateTime(2026, 12, 31, 9)],
      );
      expect(series.total, 1);
      expect(series.elapsedDays, 5);
      expect(series.counts[30], 1, reason: 'the 31st keeps its bucket');
      expect(series.elapsed.last, 0);
    });

    test('UTC instants land on their local day', () {
      // Built in local time then converted, so the expectation holds in every
      // timezone: the builder must localize before reading year/month/day.
      final lateLastMonth = DateTime(2026, 11, 30, 23, 30).toUtc();
      final earlyThisMonth = DateTime(2026, 12, 1, 0, 30).toUtc();
      final series = MonthSeries.build(
        today: DateTime(2026, 12, 5),
        records: [lateLastMonth, earlyThisMonth],
      );
      expect(series.total, 1, reason: 'the November instant stays in November');
      expect(series.counts.first, 1);
    });

    test('one huge day is capped so the other days stay readable', () {
      final series = MonthSeries.build(
        today: DateTime(2026, 12, 5),
        records: [
          DateTime(2026, 12, 1, 9),
          DateTime(2026, 12, 1, 10),
          DateTime(2026, 12, 2, 9),
          DateTime(2026, 12, 4, 9),
          DateTime(2026, 12, 5, 9),
          for (var i = 0; i < 20; i++) DateTime(2026, 12, 3, 8, i),
        ],
      );
      expect(series.counts[2], 20);
      expect(series.yMax, 3, reason: 'the 90th percentile ignores the lone spike');
      expect(series.total, 25);
    });

    test('a normal month scales to its usual peak, not its busiest day', () {
      final series = MonthSeries.build(
        today: DateTime(2026, 6, 10),
        records: [
          for (var day = 1; day <= 9; day++) ...[
            DateTime(2026, 6, day, 9),
            DateTime(2026, 6, day, 10),
            if (day.isEven) DateTime(2026, 6, day, 11),
          ],
        ],
      );
      expect(series.total, 22);
      expect(series.yMax, 3, reason: 'every day is 2–3, so the scale stays at 3');
    });
  });
}
