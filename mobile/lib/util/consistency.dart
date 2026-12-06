import 'dart:math' as math;

import 'month_series.dart';

/// Every threshold and every string behind the drawer's consistency caption.
/// Tune this file, not the UI.
///
/// The wording is deliberately encouraging and honest: it describes what the
/// month looks like, never scolds the user for a quiet week.
class ConsistencyRules {
  const ConsistencyRules({
    this.minItems = 3,
    this.minDays = 3,
    this.trendWindow = 7,
    this.trendMinDays = 14,
    this.pickupRatio = 1.3,
    this.slowdownRatio = 0.7,
    this.steadyDayShare = 0.6,
    this.steadyMaxVariation = 0.85,
  });

  /// Fewer recorded items than this (or fewer days elapsed) is "still starting".
  final int minItems;
  final int minDays;

  /// The two windows compared by the trend rules, and the elapsed days needed
  /// before both windows are full enough to mean anything.
  final int trendWindow;
  final int trendMinDays;

  /// The last week must beat the week before by this factor to count as
  /// picking up, and fall below this factor to count as slowing down. The week
  /// before must hold at least [minItems] records before either verdict
  /// applies.
  final double pickupRatio;
  final double slowdownRatio;

  /// Steady needs records on at least this share of elapsed days, with a
  /// coefficient of variation (spread ÷ mean) no larger than
  /// [steadyMaxVariation].
  final double steadyDayShare;
  final double steadyMaxVariation;

  static const ConsistencyRules standard = ConsistencyRules();
}

const String consistencyStarting = 'Just getting started';
const String consistencyPickingUp = 'Picking up';
const String consistencySlowingDown = 'Slowing down';
const String consistencySteady = 'Steady consistency';
const String consistencyFallback = 'Keeping at it';

/// Builds the caption from the elapsed part of [series].
String consistencyLabel(MonthSeries series, {ConsistencyRules rules = ConsistencyRules.standard}) =>
    consistencyLabelFor(series.elapsed, rules: rules);

/// Pure, deterministic rules. [counts] holds one recorded count per elapsed
/// day, newest last; its length is the number of days elapsed this month.
String consistencyLabelFor(List<int> counts, {ConsistencyRules rules = ConsistencyRules.standard}) {
  final days = counts.length;
  final total = counts.fold(0, (a, b) => a + b);
  if (days < rules.minDays || total < rules.minItems) return consistencyStarting;

  final window = rules.trendWindow;
  if (days >= rules.trendMinDays && days >= window * 2) {
    final recent = _sum(counts, days - window, days);
    final prior = _sum(counts, days - window * 2, days - window);
    // A trend verdict needs a real week to compare against: one or two records
    // is not a baseline, and calling that week "slowing down" would scold.
    if (prior >= rules.minItems) {
      // A tiny epsilon keeps an exact 1.3× (or 0.7×) on the intended side of
      // the line despite binary floating point.
      if (recent + 1e-9 >= prior * rules.pickupRatio) return consistencyPickingUp;
      if (recent <= prior * rules.slowdownRatio + 1e-9) return consistencySlowingDown;
    }
  }

  final active = counts.where((c) => c > 0).length;
  final mean = total / days;
  final variation = _variation(counts, mean);
  if (active / days >= rules.steadyDayShare && variation <= rules.steadyMaxVariation) {
    return consistencySteady;
  }
  return consistencyFallback;
}

int _sum(List<int> values, int start, int end) {
  var total = 0;
  for (var i = start; i < end; i++) {
    total += values[i];
  }
  return total;
}

/// Coefficient of variation: 0 is perfectly even, 1 means the spread is as big
/// as the mean.
double _variation(List<int> values, double mean) {
  if (mean <= 0) return 0;
  var squares = 0.0;
  for (final value in values) {
    final delta = value - mean;
    squares += delta * delta;
  }
  return math.sqrt(squares / values.length) / mean;
}
