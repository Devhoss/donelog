import 'dart:math' as math;

/// One calendar month of recorded items, one bucket per day.
///
/// The drawer graphs the whole month, not a rolling window: on the 2nd the line
/// only reaches the 2nd, and the rest of the month is drawn as a faint
/// baseline. Keeping the x-axis fixed also means the same day always sits under
/// the same place in the block.
class MonthSeries {
  const MonthSeries({
    required this.year,
    required this.month,
    required this.daysInMonth,
    required this.elapsedDays,
    required this.counts,
    required this.total,
    required this.yMax,
  });

  final int year;
  final int month;

  /// Every day of the month, including the ones that have not happened yet.
  final int daysInMonth;

  /// Days from the 1st through today, inclusive.
  final int elapsedDays;

  /// One count per day of the month (`counts[0]` is the 1st). Days after today
  /// are always zero.
  final List<int> counts;

  /// Recorded items from the 1st through today.
  final int total;

  /// The chart's top of scale: roughly the 90th percentile of the elapsed days
  /// so a single huge day cannot flatten the rest, but never below
  /// [_minChartHeight] so a quiet month still reads as a line.
  final int yMax;

  static const int _minChartHeight = 3;

  bool get isEmpty => total == 0;

  /// The days that have happened, in order.
  List<int> get elapsed => counts.sublist(0, elapsedDays);

  int get activeDays => elapsed.where((c) => c > 0).length;

  /// Builds the month around [today] from raw record timestamps. Timestamps are
  /// localized first, so a server RFC3339 instant near midnight lands on the
  /// day the user actually saw, not its UTC day.
  factory MonthSeries.build({required DateTime today, required Iterable<DateTime> records}) {
    final day = DateTime(today.year, today.month, today.day);
    final days = DateTime(day.year, day.month + 1, 0).day;
    final elapsed = day.day.clamp(1, days);
    final counts = List<int>.filled(days, 0);
    for (final raw in records) {
      final at = raw.toLocal();
      if (at.year != day.year || at.month != day.month) continue;
      counts[at.day - 1] += 1;
    }
    final total = counts.take(elapsed).fold(0, (a, b) => a + b);
    return MonthSeries(
      year: day.year,
      month: day.month,
      daysInMonth: days,
      elapsedDays: elapsed,
      counts: counts,
      total: total,
      yMax: _chartHeight(counts.take(elapsed)),
    );
  }

  /// `floor(0.9 * (n - 1))` keeps a lone spike out of the scale (with five days
  /// a nearest-rank p90 would just be the spike itself).
  static int _chartHeight(Iterable<int> values) {
    final sorted = values.toList()..sort();
    if (sorted.isEmpty) return _minChartHeight;
    final index = (0.9 * (sorted.length - 1)).floor().clamp(0, sorted.length - 1);
    return math.max(_minChartHeight, sorted[index]);
  }
}
