import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

import '../util/month_series.dart';

/// The drawer's month graph: one point per elapsed day, joined with monotone
/// cubic segments so the line never sinks below zero or overshoots a real peak,
/// then a faint flat baseline for the rest of the month.
///
/// The block keeps the prototype's 200×50 look and its 2.4px accent stroke.
/// Nothing is drawn until [play] turns true (the drawer is open) and the
/// draw-in never replays on rebuilds.
class ConsistencyChart extends StatefulWidget {
  const ConsistencyChart({
    super.key,
    required this.series,
    required this.color,
    required this.play,
    this.height = 46,
  });

  final MonthSeries series;
  final Color color;
  final bool play;
  final double height;

  @override
  State<ConsistencyChart> createState() => _ConsistencyChartState();
}

class _ConsistencyChartState extends State<ConsistencyChart> with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 720),
    value: 0,
  );
  bool _started = false;
  bool _reduceMotion = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _reduceMotion = MediaQuery.maybeOf(context)?.disableAnimations ?? false;
    if (widget.play) _start();
  }

  @override
  void didUpdateWidget(ConsistencyChart old) {
    super.didUpdateWidget(old);
    if (widget.play && !old.play) _start();
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  /// One draw-in per open; a rebuild while the drawer stays open changes
  /// nothing, and reduce-motion gets the finished line immediately.
  void _start() {
    if (_started) return;
    _started = true;
    if (_reduceMotion || widget.series.isEmpty) {
      _controller.value = 1;
    } else {
      _controller.forward(from: 0);
    }
  }

  @override
  Widget build(BuildContext context) {
    final series = widget.series;
    return Semantics(
      label: series.isEmpty
          ? 'This month: nothing recorded yet'
          : 'This month: ${series.total} recorded across ${series.elapsedDays} '
              '${series.elapsedDays == 1 ? 'day' : 'days'}',
      child: SizedBox(
        height: widget.height,
        width: double.infinity,
        child: AnimatedBuilder(
          animation: _controller,
          builder: (context, _) => CustomPaint(
            painter: _MonthChartPainter(
              series: series,
              color: widget.color,
              progress: _controller.value,
            ),
          ),
        ),
      ),
    );
  }
}

class _MonthChartPainter extends CustomPainter {
  _MonthChartPainter({required this.series, required this.color, required this.progress});

  final MonthSeries series;
  final Color color;
  final double progress;

  static const double _inset = 3; // room for the stroke at both edges
  static const double _stroke = 2.4;

  @override
  void paint(Canvas canvas, Size size) {
    if (size.width <= 2 || size.height <= 2) return;
    final baseline = size.height - _inset;

    if (series.isEmpty) {
      _dashedBaseline(canvas, size, 1 + _inset, size.width - _inset, baseline, color.withValues(alpha: .28));
      return;
    }

    double xAt(int index) {
      final span = math.max(1, series.daysInMonth - 1);
      return 1 + (size.width - 2) * (index / span);
    }

    double yAt(num value) {
      final plot = size.height - _inset * 2;
      final capped = value.clamp(0, series.yMax);
      return baseline - plot * (capped / series.yMax);
    }

    final last = series.elapsedDays - 1;
    final path = Path();
    final ys = [for (var i = 0; i <= last; i++) yAt(series.counts[i])];

    if (last == 0) {
      // The first day of the month: one honest dot, not a broken line.
      canvas.drawCircle(Offset(xAt(0), ys.first), _stroke / 2 + .3, Paint()..color = color);
    } else {
      final xs = [for (var i = 0; i <= last; i++) xAt(i)];
      final tangents = _monotoneTangents(xs, ys);
      path.moveTo(xs[0], ys[0]);
      for (var i = 0; i < last; i++) {
        final dx = xs[i + 1] - xs[i];
        path.cubicTo(
          xs[i] + dx / 3,
          ys[i] + tangents[i] * dx / 3,
          xs[i + 1] - dx / 3,
          ys[i + 1] - tangents[i + 1] * dx / 3,
          xs[i + 1],
          ys[i + 1],
        );
      }
      canvas.save();
      if (progress < 1) {
        canvas.clipRect(Rect.fromLTWH(0, 0, size.width * progress, size.height));
      }
      canvas.drawPath(
        path,
        Paint()
          ..color = color
          ..style = PaintingStyle.stroke
          ..strokeWidth = _stroke
          ..strokeCap = StrokeCap.round
          ..strokeJoin = StrokeJoin.round,
      );
      canvas.restore();
    }

    // The rest of the month: the line's last value carried flat to the end as a
    // faint dashed reminder of the days still to come, ending on the baseline.
    final endX = xAt(series.daysInMonth - 1);
    final from = xAt(last);
    if (endX - from > 2) {
      _dashedBaseline(canvas, size, from + 2, endX, baseline, color.withValues(alpha: .24));
    }
  }

  /// Fritsch–Carlson slopes: the cubic stays monotone between points, so a
  /// quiet day cannot dip below zero and a peak cannot be overshot.
  List<double> _monotoneTangents(List<double> xs, List<double> ys) {
    final n = xs.length;
    final slopes = <double>[for (var i = 0; i < n - 1; i++) (ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i])];
    final tangents = List<double>.filled(n, 0);
    tangents[0] = slopes.first;
    tangents[n - 1] = slopes.last;
    for (var i = 1; i < n - 1; i++) {
      if (slopes[i - 1] * slopes[i] <= 0) {
        tangents[i] = 0;
      } else {
        tangents[i] = (slopes[i - 1] + slopes[i]) / 2;
      }
    }
    for (var i = 0; i < n - 1; i++) {
      if (slopes[i] == 0) {
        tangents[i] = 0;
        tangents[i + 1] = 0;
        continue;
      }
      final a = tangents[i] / slopes[i];
      final b = tangents[i + 1] / slopes[i];
      final magnitude = a * a + b * b;
      if (magnitude > 9) {
        final tau = 3 / math.sqrt(magnitude);
        tangents[i] = tau * a * slopes[i];
        tangents[i + 1] = tau * b * slopes[i];
      }
    }
    return tangents;
  }

  void _dashedBaseline(Canvas canvas, Size size, double from, double to, double y, Color ink) {
    final paint = Paint()
      ..color = ink
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.2
      ..strokeCap = StrokeCap.round;
    const dash = 3.0;
    const gap = 3.0;
    for (var x = from; x < to; x += dash + gap) {
      canvas.drawLine(Offset(x, y), Offset(math.min(x + dash, to), y), paint);
    }
  }

  @override
  bool shouldRepaint(_MonthChartPainter old) =>
      old.progress != progress || old.color != color || !identical(old.series, series);
}
