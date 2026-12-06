import 'package:donelog/util/consistency.dart';
import 'package:donelog/util/month_series.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('consistencyLabelFor', () {
    test('fewer days or items than the floor is "Just getting started"', () {
      expect(consistencyLabelFor(const []), consistencyStarting);
      expect(consistencyLabelFor(const [1, 0]), consistencyStarting);
      expect(consistencyLabelFor(const [1, 1, 0]), consistencyStarting, reason: 'only 2 items');
      expect(consistencyLabelFor(const [1, 1, 1]), consistencySteady);
    });

    test('scattered early records fall back to "Keeping at it"', () {
      expect(consistencyLabelFor(const [3, 0, 0, 0, 0]), consistencyFallback);
    });

    test('an even month is "Steady consistency"', () {
      expect(consistencyLabelFor(const [1, 1, 1, 1, 1]), consistencySteady);
    });

    test('steady needs low variation, not just volume', () {
      // 10 items over 6 days, but 0/2 alternation: spread as big as the mean.
      expect(consistencyLabelFor(const [2, 0, 2, 0, 2, 0, 2, 0, 2, 0]), consistencyFallback);
    });

    test('the steady day-share boundary is inclusive', () {
      // Exactly 6 of 10 days active, variation 0.82 — just inside the limit.
      expect(consistencyLabelFor(const [1, 1, 1, 1, 1, 1, 0, 0, 0, 0]), consistencySteady);
      // 5 of 10 days: below the share.
      expect(consistencyLabelFor(const [1, 1, 1, 1, 1, 0, 0, 0, 0, 0]), consistencyFallback);
    });

    test('the last week beating the week before is "Picking up"', () {
      expect(
        consistencyLabelFor(const [1, 1, 1, 1, 0, 0, 0, 1, 1, 1, 1, 1, 1, 0]),
        consistencyPickingUp,
      );
    });

    test('exactly 1.3x is picking up, 1.2x is not', () {
      // prior = 10, recent = 13
      expect(
        consistencyLabelFor(const [2, 2, 2, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 1]),
        consistencyPickingUp,
      );
      // prior = 10, recent = 12 spread over four days: no clear direction and
      // too uneven to call steady.
      expect(
        consistencyLabelFor(const [2, 2, 2, 1, 1, 1, 1, 4, 4, 4, 0, 0, 0, 0]),
        consistencyFallback,
      );
    });

    test('a week with almost nothing before it is not a trend', () {
      // Three records, nothing in the prior week: no baseline to compare with.
      expect(
        consistencyLabelFor(const [0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 0, 0, 0, 0]),
        consistencyFallback,
      );
      // ...and the reverse: two stray records, then a quiet week, is not a
      // slowdown either.
      expect(
        consistencyLabelFor(const [0, 0, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 1, 0]),
        consistencyFallback,
      );
    });

    test('the last week dropping to 0.7x is "Slowing down"', () {
      // prior = 10, recent = 7
      expect(
        consistencyLabelFor(const [2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0]),
        consistencySlowingDown,
      );
      // prior = 10, recent = 8: down, but not clearly enough to say so.
      expect(
        consistencyLabelFor(const [2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2]),
        isNot(consistencySlowingDown),
      );
    });

    test('trend rules wait until both weeks are inside the month', () {
      // 13 elapsed days: late in the month but not enough history to compare.
      expect(consistencyLabelFor(const [1, 1, 1, 1, 1, 1, 0, 1, 1, 1, 1, 1, 1]), consistencySteady);
    });

    test('tuned rules change the answer without touching UI code', () {
      const lenient = ConsistencyRules(steadyDayShare: 0.5, steadyMaxVariation: 2);
      expect(
        consistencyLabelFor(const [2, 0, 2, 0, 2, 0, 2, 0, 2, 0], rules: lenient),
        consistencySteady,
      );
    });
  });

  test('consistencyLabel reads the elapsed part of a month series', () {
    final series = MonthSeries.build(
      today: DateTime(2026, 12, 3),
      records: [DateTime(2026, 12, 1), DateTime(2026, 12, 2), DateTime(2026, 12, 3)],
    );
    expect(consistencyLabel(series), consistencySteady);
    expect(MonthSeries.build(today: DateTime(2026, 12, 3), records: const []).isEmpty, isTrue);
    expect(consistencyLabel(MonthSeries.build(today: DateTime(2026, 12, 3), records: const [])),
        consistencyStarting);
  });
}
