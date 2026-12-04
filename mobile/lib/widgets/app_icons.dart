import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

/// The prototype's line icons, redrawn from its SVG paths on a 24×24 grid so
/// the tab bar and the drawer match the mock stroke for stroke.
enum AppIconName {
  clock,
  ledger,
  bars,
  gear,
  calendar,
  layers,
  tag,
  chevronDown,
  check,
  menu,
  search,
  chevronRight,
  close,
  plus,
  more,
  flag,
  bell,
  repeat,
  cloudOff,
  minus,
}

class AppIcon extends StatelessWidget {
  const AppIcon(
    this.name, {
    super.key,
    this.size = 21,
    this.color,
    this.strokeWidth = 1.7,
  });

  final AppIconName name;
  final double size;
  final Color? color;
  final double strokeWidth;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: size,
      height: size,
      child: CustomPaint(
        painter: _IconPainter(
          name: name,
          color: color ?? IconTheme.of(context).color ?? Colors.white,
          strokeWidth: strokeWidth,
        ),
      ),
    );
  }
}

class _IconPainter extends CustomPainter {
  _IconPainter({required this.name, required this.color, required this.strokeWidth});

  final AppIconName name;
  final Color color;
  final double strokeWidth;

  @override
  void paint(Canvas canvas, Size size) {
    final scale = size.width / 24;
    canvas.scale(scale);
    final paint = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = strokeWidth
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;
    final fill = Paint()..color = color;

    switch (name) {
      case AppIconName.clock:
        canvas.drawCircle(const Offset(12, 12), 8.6, paint);
        canvas.drawPath(
          Path()
            ..moveTo(12, 7.6)
            ..lineTo(12, 12)
            ..lineTo(15, 14),
          paint,
        );
      case AppIconName.ledger:
        canvas.drawRRect(
          RRect.fromRectAndRadius(
            const Rect.fromLTRB(5, 3, 19, 21),
            const Radius.circular(1.5),
          ),
          paint,
        );
        canvas.drawPath(
          Path()
            ..moveTo(8.5, 8)
            ..lineTo(15.5, 8)
            ..moveTo(8.5, 12)
            ..lineTo(15.5, 12)
            ..moveTo(8.5, 16)
            ..lineTo(12.5, 16),
          paint,
        );
      case AppIconName.bars:
        canvas.drawPath(
          Path()
            ..moveTo(4, 20)
            ..lineTo(4, 10)
            ..moveTo(10, 20)
            ..lineTo(10, 4)
            ..moveTo(16, 20)
            ..lineTo(16, 13)
            ..moveTo(2.5, 20)
            ..lineTo(21.5, 20),
          paint,
        );
      case AppIconName.gear:
        canvas.drawCircle(const Offset(12, 12), 3.2, paint);
        for (final (cx, cy) in const <(double, double)>[
          (12.0, 2.8),
          (12.0, 21.2),
          (2.8, 12.0),
          (21.2, 12.0),
          (5.5, 5.5),
          (18.5, 18.5),
          (18.5, 5.5),
          (5.5, 18.5),
        ]) {
          final dir = Offset(cx - 12, cy - 12);
          final unit = dir / dir.distance;
          canvas.drawLine(
            Offset(12, 12) + unit * 7.6,
            Offset(12, 12) + unit * 10.2,
            paint,
          );
        }
      case AppIconName.calendar:
        canvas.drawRRect(
          RRect.fromRectAndRadius(
            const Rect.fromLTRB(4, 5.5, 20, 19.5),
            const Radius.circular(3),
          ),
          paint,
        );
        canvas.drawPath(
          Path()
            ..moveTo(4, 10)
            ..lineTo(20, 10)
            ..moveTo(8.5, 3.5)
            ..lineTo(8.5, 7.5)
            ..moveTo(15.5, 3.5)
            ..lineTo(15.5, 7.5),
          paint,
        );
      case AppIconName.layers:
        canvas.drawPath(
          Path()
            ..moveTo(12, 3)
            ..lineTo(3, 8)
            ..lineTo(12, 13)
            ..lineTo(21, 8)
            ..close(),
          paint,
        );
        canvas.drawPath(
          Path()
            ..moveTo(3, 13)
            ..lineTo(12, 18)
            ..lineTo(21, 13),
          paint,
        );
      case AppIconName.tag:
        canvas.drawPath(
          Path()
            ..moveTo(4, 12)
            ..lineTo(4, 5)
            ..lineTo(11, 5)
            ..lineTo(20, 14)
            ..lineTo(13, 21)
            ..close(),
          paint,
        );
        canvas.drawCircle(const Offset(8, 9), 1, fill);
      case AppIconName.chevronDown:
        canvas.drawPath(
          Path()
            ..moveTo(6, 9)
            ..lineTo(12, 15)
            ..lineTo(18, 9),
          paint,
        );
      case AppIconName.check:
        canvas.drawPath(
          Path()
            ..moveTo(5, 12.5)
            ..lineTo(9.5, 17)
            ..lineTo(19, 7.5),
          paint,
        );
      case AppIconName.menu:
        canvas.drawPath(
          Path()
            ..moveTo(4, 8)
            ..lineTo(20, 8)
            ..moveTo(4, 16)
            ..lineTo(14, 16),
          paint,
        );
      case AppIconName.search:
        canvas.drawCircle(const Offset(11, 11), 6.5, paint);
        canvas.drawLine(const Offset(16.2, 16.2), const Offset(21, 21), paint);
      case AppIconName.chevronRight:
        canvas.drawPath(
          Path()
            ..moveTo(9, 6)
            ..lineTo(15, 12)
            ..lineTo(9, 18),
          paint,
        );
      case AppIconName.close:
        canvas.drawPath(
          Path()
            ..moveTo(6, 6)
            ..lineTo(18, 18)
            ..moveTo(18, 6)
            ..lineTo(6, 18),
          paint,
        );
      case AppIconName.plus:
        canvas.drawPath(
          Path()
            ..moveTo(12, 5)
            ..lineTo(12, 19)
            ..moveTo(5, 12)
            ..lineTo(19, 12),
          paint,
        );
      case AppIconName.more:
        for (final x in const [5.5, 12.0, 18.5]) {
          canvas.drawCircle(Offset(x, 12), 1.4, fill);
        }
      case AppIconName.flag:
        canvas.drawPath(
          Path()
            ..moveTo(5, 21)
            ..lineTo(5, 4)
            ..lineTo(18, 4)
            ..lineTo(15.5, 8)
            ..lineTo(18, 12)
            ..lineTo(5, 12),
          paint,
        );
      case AppIconName.bell:
        canvas.drawPath(
          Path()
            ..moveTo(6, 9)
            ..arcToPoint(const Offset(18, 9), radius: const Radius.circular(6), clockwise: true)
            ..lineTo(18, 9)
            ..cubicTo(18, 13, 19.5, 14.5, 19.5, 14.5)
            ..lineTo(4.5, 14.5)
            ..cubicTo(4.5, 14.5, 6, 13, 6, 9),
          paint,
        );
        canvas.drawPath(
          Path()
            ..moveTo(10, 18)
            ..arcToPoint(const Offset(14, 18), radius: const Radius.circular(2)),
          paint,
        );
      case AppIconName.repeat:
        canvas.drawPath(
          Path()
            ..moveTo(4, 12)
            ..arcToPoint(const Offset(17.6, 6.3), radius: const Radius.circular(8), clockwise: true)
            ..moveTo(20, 8.5)
            ..lineTo(17.6, 6.3)
            ..lineTo(16, 8.5)
            ..moveTo(20, 12)
            ..arcToPoint(const Offset(6.4, 17.7), radius: const Radius.circular(8), clockwise: true)
            ..moveTo(4, 15.5)
            ..lineTo(6.4, 17.7)
            ..lineTo(8, 15.5),
          paint,
        );
      case AppIconName.minus:
        canvas.drawLine(const Offset(6, 12), const Offset(18, 12), paint);
      case AppIconName.cloudOff:
        canvas.drawPath(
          Path()
            ..moveTo(7, 18)
            ..arcToPoint(const Offset(6.4, 9.04), radius: const Radius.circular(4.5), clockwise: true)
            ..moveTo(9.5, 6.4)
            ..arcToPoint(const Offset(18, 10), radius: const Radius.circular(6), clockwise: true)
            ..arcToPoint(const Offset(18, 18), radius: const Radius.circular(4), clockwise: true)
            ..lineTo(7, 18)
            ..moveTo(4, 4)
            ..lineTo(20, 20),
          paint,
        );
    }
  }

  @override
  bool shouldRepaint(_IconPainter old) =>
      old.name != name || old.color != color || old.strokeWidth != strokeWidth;
}

/// The drawer avatar's progress ring: r=29 on a 64 box, stroke 3, rotated -90°.
class ProgressRing extends StatelessWidget {
  const ProgressRing({
    super.key,
    required this.progress,
    required this.track,
    required this.value,
    this.size = 64,
    this.stroke = 3,
    this.dot,
    this.dotBorder,
  });

  final double progress;
  final Color track;
  final Color value;
  final double size;
  final double stroke;

  /// The 13px status dot at the bottom-right, with its 2.5px cut-out border.
  final Color? dot;
  final Color? dotBorder;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: size,
      height: size,
      child: CustomPaint(
        painter: _RingPainter(
          progress: progress.clamp(0, 1),
          track: track,
          value: value,
          stroke: stroke,
          dot: dot,
          dotBorder: dotBorder,
        ),
      ),
    );
  }
}

class _RingPainter extends CustomPainter {
  _RingPainter({
    required this.progress,
    required this.track,
    required this.value,
    required this.stroke,
    this.dot,
    this.dotBorder,
  });

  final double progress;
  final Color track;
  final Color value;
  final double stroke;
  final Color? dot;
  final Color? dotBorder;

  @override
  void paint(Canvas canvas, Size size) {
    final center = size.center(Offset.zero);
    final radius = (size.width / 2) - (stroke / 2) - 1.5;
    final base = Paint()
      ..color = track
      ..style = PaintingStyle.stroke
      ..strokeWidth = stroke;
    canvas.drawCircle(center, radius, base);

    final arc = Paint()
      ..color = value
      ..style = PaintingStyle.stroke
      ..strokeWidth = stroke
      ..strokeCap = StrokeCap.round;
    canvas.drawArc(
      Rect.fromCircle(center: center, radius: radius),
      -math.pi / 2,
      2 * math.pi * progress,
      false,
      arc,
    );

    if (dot != null) {
      final r = 6.5;
      final c = Offset(size.width - r - 0.5, size.height - r - 0.5);
      if (dotBorder != null) {
        canvas.drawCircle(c, r, Paint()..color = dotBorder!);
      }
      canvas.drawCircle(c, r - 2.5, Paint()..color = dot!);
    }
  }

  @override
  bool shouldRepaint(_RingPainter old) =>
      old.progress != progress || old.value != value || old.dot != dot;
}

/// The drawer's footer sparkline, traced from the prototype's 200×50 path.
class Sparkline extends StatelessWidget {
  const Sparkline({super.key, required this.color, this.height = 46});

  final Color color;
  final double height;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      height: height,
      width: double.infinity,
      child: CustomPaint(painter: _SparkPainter(color)),
    );
  }
}

class _SparkPainter extends CustomPainter {
  _SparkPainter(this.color);

  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    final sx = size.width / 200;
    final sy = size.height / 50;
    final spark = Path()
      ..moveTo(2 * sx, 36 * sy)
      ..cubicTo(16 * sx, 44 * sy, 22 * sx, 28 * sy, 36 * sx, 32 * sy)
      ..cubicTo(50 * sx, 36 * sy, 54 * sx, 10 * sy, 70 * sx, 10 * sy)
      ..cubicTo(86 * sx, 10 * sy, 90 * sx, 26 * sy, 108 * sx, 20 * sy)
      ..cubicTo(126 * sx, 14 * sy, 130 * sx, 34 * sy, 148 * sx, 28 * sy)
      ..cubicTo(166 * sx, 22 * sy, 178 * sx, 22 * sy, 200 * sx, 14 * sy);
    canvas.drawPath(
      spark,
      Paint()
        ..color = color
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2.4
        ..strokeCap = StrokeCap.round,
    );
  }

  @override
  bool shouldRepaint(_SparkPainter old) => old.color != color;
}
