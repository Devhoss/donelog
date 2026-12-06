import 'package:material_ui/material_ui.dart';

import '../data/app_store.dart';
import '../theme/app_theme.dart';
import '../theme/tokens.dart';
import 'app_icons.dart';

/// The pill that sits in every chip row (`.chip`).
class LogChip extends StatelessWidget {
  const LogChip({
    super.key,
    required this.label,
    this.count,
    this.selected = false,
    this.onTap,
    this.dot,
    this.warn = false,
  });

  final String label;
  final int? count;
  final bool selected;
  final VoidCallback? onTap;
  final Color? dot;
  final bool warn;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    final fill = t.isLight ? t.ok : t.accent;
    final ink = t.isLight ? t.okInk : t.accentInk;
    final selectedColor = warn ? t.danger : (t.isLight ? ink : ink);
    return Semantics(
      button: true,
      selected: selected,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: AnimatedContainer(
          duration: LogMotion.fast,
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
          decoration: BoxDecoration(
            color: selected ? fill : t.bg2,
            borderRadius: BorderRadius.circular(999),
            border: Border.all(
              color: selected ? (warn ? t.danger : fill) : t.line,
            ),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (dot != null) ...[
                Container(width: 7, height: 7, decoration: BoxDecoration(color: dot, shape: BoxShape.circle)),
                const SizedBox(width: 6),
              ],
              Text(
                label,
                style: logText(
                  size: 12.5,
                  color: selected ? selectedColor : t.dim,
                  weight: 500,
                ),
              ),
              if (count != null) ...[
                const SizedBox(width: 6),
                Text(
                  '$count',
                  style: logText(
                    size: 11,
                    mono: true,
                    color: selected ? selectedColor.withValues(alpha: .85) : t.faint,
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

class MonoLabel extends StatelessWidget {
  const MonoLabel(this.text, {super.key, this.color, this.size = 11, this.spacing = 1.8});

  final String text;
  final Color? color;
  final double size;
  final double spacing;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    return Text(
      text.toUpperCase(),
      style: logText(size: size, mono: true, color: color ?? t.faint, letterSpacing: spacing),
    );
  }
}

/// The `.gh` group header with its hairline rule.
class GroupHeader extends StatelessWidget {
  const GroupHeader({
    super.key,
    required this.label,
    required this.count,
    this.over = false,
    this.progress,
  });

  final String label;
  final Object count;
  final bool over;
  final ({int done, int total})? progress;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    return Padding(
      padding: const EdgeInsets.fromLTRB(2, 0, 2, 7),
      child: Row(
        children: [
          Text(
            '$label · $count'.toUpperCase(),
            style: logText(
              size: 11,
              mono: true,
              letterSpacing: 2.2,
              color: over ? t.danger : t.faint,
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: progress == null
                ? Container(height: 1, color: t.line)
                : LayoutBuilder(
                    builder: (context, c) {
                      final p = progress!.total == 0 ? 0.0 : progress!.done / progress!.total;
                      return Container(
                        height: 3,
                        decoration: BoxDecoration(
                          borderRadius: BorderRadius.circular(2),
                          gradient: LinearGradient(
                            colors: [t.ok, t.line2],
                            stops: [p.clamp(0, 1), p.clamp(0, 1)],
                          ),
                        ),
                      );
                    },
                  ),
          ),
        ],
      ),
    );
  }
}

/// `.empty` — the dashed stamp with a headline and one calm sentence.
class EmptyState extends StatelessWidget {
  const EmptyState({
    super.key,
    required this.title,
    required this.body,
    this.icon = AppIconName.check,
    this.compact = false,
  });

  final String title;
  final String body;
  final AppIconName icon;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    return Padding(
      padding: EdgeInsets.symmetric(horizontal: 30, vertical: compact ? 34 : 52),
      child: Column(
        children: [
          Container(
            width: 58,
            height: 58,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              border: Border.all(color: t.line2, width: 1.6),
            ),
            child: Center(child: AppIcon(icon, size: 24, color: t.faint, strokeWidth: 1.5)),
          ),
          const SizedBox(height: 18),
          Text(
            title,
            textAlign: TextAlign.center,
            style: logText(size: 21, weight: 600, color: t.dim, letterSpacing: -.2),
          ),
          const SizedBox(height: 8),
          Text(
            body,
            textAlign: TextAlign.center,
            style: logText(size: 13, color: t.faint, height: 1.6),
          ),
        ],
      ),
    );
  }
}

class LogSwitch extends StatelessWidget {
  const LogSwitch({super.key, required this.value, required this.onChanged, this.label});

  final bool value;
  final ValueChanged<bool> onChanged;
  final String? label;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    return Semantics(
      toggled: value,
      label: label,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: () => onChanged(!value),
        child: AnimatedContainer(
          duration: LogMotion.fast,
          width: 40,
          height: 24,
          decoration: BoxDecoration(
            color: value ? t.ok : t.bg3,
            borderRadius: BorderRadius.circular(999),
            border: Border.all(color: value ? t.ok : t.line),
          ),
          child: AnimatedAlign(
            duration: LogMotion.fast,
            curve: LogMotion.ease,
            alignment: value ? Alignment.centerRight : Alignment.centerLeft,
            child: Container(
              margin: const EdgeInsets.symmetric(horizontal: 2.5),
              width: 17,
              height: 17,
              decoration: BoxDecoration(
                color: value ? t.okInk : t.faint,
                shape: BoxShape.circle,
              ),
            ),
          ),
        ),
      ),
    );
  }
}

enum LogButtonKind { primary, secondary, danger, ghost }

class LogButton extends StatelessWidget {
  const LogButton(
    this.label, {
    super.key,
    this.onTap,
    this.kind = LogButtonKind.secondary,
    this.icon,
    this.expand = false,
    this.enabled = true,
  });

  final String label;
  final VoidCallback? onTap;
  final LogButtonKind kind;
  final AppIconName? icon;
  final bool expand;
  final bool enabled;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    final (bg, fg, border) = switch (kind) {
      LogButtonKind.primary => (t.accent, t.accentInk, Colors.transparent),
      LogButtonKind.secondary => (t.bg3, t.text, t.line),
      LogButtonKind.danger => (t.dangerWash, t.danger, t.danger.withValues(alpha: .35)),
      LogButtonKind.ghost => (Colors.transparent, t.dim, Colors.transparent),
    };
    final child = GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: enabled ? onTap : null,
      child: AnimatedOpacity(
        duration: LogMotion.fast,
        opacity: enabled ? 1 : .4,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 11),
          decoration: BoxDecoration(
            color: bg,
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: border),
          ),
          child: Row(
            mainAxisSize: expand ? MainAxisSize.max : MainAxisSize.min,
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              if (icon != null) ...[
                AppIcon(icon!, size: 15, color: fg, strokeWidth: 2.2),
                const SizedBox(width: 7),
              ],
              Text(label, style: logText(size: 14.5, weight: 600, color: fg)),
            ],
          ),
        ),
      ),
    );
    return expand ? SizedBox(width: double.infinity, child: child) : child;
  }
}

/// A row inside a settings card (`.srow`).
class SettingRow extends StatelessWidget {
  const SettingRow({
    super.key,
    required this.title,
    this.subtitle,
    this.value,
    this.trailing,
    this.onTap,
    this.danger = false,
  });

  final String title;
  final String? subtitle;
  final String? value;
  final Widget? trailing;
  final VoidCallback? onTap;
  final bool danger;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.symmetric(vertical: 12, horizontal: 2),
        decoration: BoxDecoration(border: Border(bottom: BorderSide(color: t.line))),
        child: Row(
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(title, style: logText(size: 14.5, weight: 500, color: danger ? t.danger : t.text)),
                  if (subtitle != null) ...[
                    const SizedBox(height: 2),
                    Text(subtitle!, style: logText(size: 11.5, color: t.faint, height: 1.45)),
                  ],
                ],
              ),
            ),
            if (value != null) Text(value!, style: logText(size: 11, mono: true, color: t.dim)),
            if (trailing != null) ...[const SizedBox(width: 8), trailing!],
            if (onTap != null && trailing == null) ...[
              const SizedBox(width: 6),
              AppIcon(AppIconName.chevronRight, size: 14, color: t.faint),
            ],
          ],
        ),
      ),
    );
  }
}

/// A sheet field row (`.fr`) with an optional inline value.
class FieldRow extends StatelessWidget {
  const FieldRow({
    super.key,
    required this.label,
    this.icon,
    this.value,
    this.valueColor,
    this.valueWidget,
    this.chevron = false,
    this.onTap,
    this.trailing,
    this.border = true,
  });

  final String label;
  final AppIconName? icon;
  final String? value;
  final Color? valueColor;
  final Widget? valueWidget;
  final bool chevron;
  final VoidCallback? onTap;
  final Widget? trailing;
  final bool border;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.symmetric(vertical: 13, horizontal: 2),
        decoration: border ? BoxDecoration(border: Border(bottom: BorderSide(color: t.line))) : null,
        child: Row(
          children: [
            if (icon != null) ...[
              AppIcon(icon!, size: 15, color: t.faint, strokeWidth: 1.8),
              const SizedBox(width: 12),
            ],
            Expanded(child: Text(label, style: logText(size: 14.5, color: t.text))),
            ?valueWidget,
            if (value case final value?)
              Text(value, style: logText(size: 11.5, mono: true, color: valueColor ?? t.dim)),
            if (trailing != null) const SizedBox(width: 8),
            ?trailing,
            if (chevron) ...[
              const SizedBox(width: 6),
              AppIcon(AppIconName.chevronRight, size: 14, color: t.faint),
            ],
          ],
        ),
      ),
    );
  }
}

/// The dashed-outline "can't reach your server" card (`.errcard`).
class ErrorCard extends StatelessWidget {
  const ErrorCard({
    super.key,
    required this.onRetry,
    required this.onKeepWorking,
    this.body = 'It may be asleep. Everything you log stays on this phone and syncs when it’s back.',
  });

  final VoidCallback onRetry;
  final VoidCallback onKeepWorking;
  final String body;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    return Container(
      margin: const EdgeInsets.fromLTRB(16, 22, 16, 0),
      padding: const EdgeInsets.fromLTRB(22, 30, 22, 24),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(LogRadius.l),
        border: Border.all(color: t.line2, style: BorderStyle.solid),
      ),
      child: Column(
        children: [
          Container(
            width: 54,
            height: 54,
            decoration: BoxDecoration(
              color: t.accentWash,
              borderRadius: BorderRadius.circular(18),
            ),
            child: Center(child: AppIcon(AppIconName.cloudOff, size: 26, color: t.accent, strokeWidth: 1.8)),
          ),
          const SizedBox(height: 16),
          Text('Can’t reach your server', style: logText(size: 19, weight: 700, letterSpacing: -.38, color: t.text)),
          const SizedBox(height: 8),
          Text(
            body,
            textAlign: TextAlign.center,
            style: logText(size: 13, height: 1.6, color: t.dim),
          ),
          const SizedBox(height: 18),
          Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              LogButton('Retry', kind: LogButtonKind.primary, onTap: onRetry),
              const SizedBox(width: 8),
              LogButton('Keep working', onTap: onKeepWorking),
            ],
          ),
        ],
      ),
    );
  }
}

// -------------------------------------------------------------------- brand

/// The DoneLog mark from the logo pack: an open checkbox, a check, and the
/// blue "logged" dash underneath. Drawn so it stays crisp at any size and
/// needs no SVG dependency.
class LogMark extends StatelessWidget {
  const LogMark({super.key, this.size = 24, this.ink, this.accent});

  final double size;
  final Color? ink;
  final Color? accent;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    return CustomPaint(
      size: Size.square(size),
      painter: _LogMarkPainter(ink: ink ?? t.text, accent: accent ?? t.accent),
    );
  }
}

class _LogMarkPainter extends CustomPainter {
  _LogMarkPainter({required this.ink, required this.accent});

  final Color ink;
  final Color accent;

  @override
  void paint(Canvas canvas, Size size) {
    final s = size.width / 64;
    final line = Paint()
      ..style = PaintingStyle.stroke
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round
      ..color = ink;
    canvas.drawRRect(
      RRect.fromRectAndRadius(
        Rect.fromLTWH(9 * s, 9 * s, 46 * s, 46 * s),
        Radius.circular(13 * s),
      ),
      line..strokeWidth = 5 * s,
    );
    canvas.drawPath(
      Path()
        ..moveTo(19 * s, 32 * s)
        ..lineTo(28 * s, 41 * s)
        ..lineTo(43 * s, 24 * s),
      line..strokeWidth = 6.5 * s,
    );
    canvas.drawLine(
      Offset(32 * s, 46 * s),
      Offset(44 * s, 46 * s),
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeCap = StrokeCap.round
        ..strokeWidth = 6.5 * s
        ..color = accent,
    );
  }

  @override
  bool shouldRepaint(_LogMarkPainter old) => old.ink != ink || old.accent != accent;
}

// ------------------------------------------------------------------- sheets

class Gripper extends StatelessWidget {
  const Gripper({super.key});

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    return Padding(
      padding: const EdgeInsets.only(top: 9, bottom: 3),
      child: Center(
        child: Container(
          width: 40,
          height: 4.5,
          decoration: BoxDecoration(color: t.line2, borderRadius: BorderRadius.circular(4)),
        ),
      ),
    );
  }
}

class SheetHead extends StatelessWidget {
  const SheetHead({super.key, required this.label, required this.onClose});

  final String label;
  final VoidCallback onClose;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    return Padding(
      padding: const EdgeInsets.fromLTRB(18, 8, 18, 12),
      child: Row(
        children: [
          Expanded(
            child: Text(
              label.toUpperCase(),
              style: logText(size: 11, mono: true, letterSpacing: 1.5, color: t.faint),
            ),
          ),
          GestureDetector(
            onTap: onClose,
            child: Container(
              width: 30,
              height: 30,
              decoration: BoxDecoration(color: t.bg3, borderRadius: BorderRadius.circular(10)),
              child: Center(child: AppIcon(AppIconName.close, size: 14, color: t.dim, strokeWidth: 2)),
            ),
          ),
        ],
      ),
    );
  }
}

/// Opens a sheet with the prototype's rounded top, dim scrim and spring slide.
Future<T?> showLogSheet<T>(BuildContext context, Widget Function(BuildContext) builder) {
  final t = LogTokens.of(context);
  return showModalBottomSheet<T>(
    context: context,
    isScrollControlled: true,
    backgroundColor: t.bg2,
    barrierColor: t.scrim,
    useSafeArea: true,
    shape: const RoundedRectangleBorder(
      borderRadius: BorderRadius.vertical(top: Radius.circular(LogRadius.l)),
    ),
    builder: builder,
  );
}

/// A small segmented control (`.mini-seg`) used by the task sheet and Review.
class MiniSeg<T> extends StatelessWidget {
  const MiniSeg({super.key, required this.options, required this.value, required this.onChanged, this.scroll = true});

  final List<(T, String)> options;
  final T? value;
  final ValueChanged<T> onChanged;
  final bool scroll;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    final row = Row(
      children: [
        for (final (v, label) in options)
          Expanded(
            child: Padding(
              padding: const EdgeInsets.all(2),
              child: GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: () => onChanged(v),
                child: AnimatedContainer(
                  duration: LogMotion.fast,
                  padding: const EdgeInsets.symmetric(vertical: 7, horizontal: 6),
                  decoration: BoxDecoration(
                    color: v == value ? t.bg3 : Colors.transparent,
                    borderRadius: BorderRadius.circular(7),
                  ),
                  child: Text(
                    label,
                    textAlign: TextAlign.center,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: logText(size: 12, color: v == value ? t.text : t.dim),
                  ),
                ),
              ),
            ),
          ),
      ],
    );
    return Container(
      padding: const EdgeInsets.all(3),
      decoration: BoxDecoration(
        border: Border.all(color: t.line),
        borderRadius: BorderRadius.circular(10),
      ),
      child: scroll ? SingleChildScrollView(scrollDirection: Axis.horizontal, child: row) : row,
    );
  }
}

/// Toast pills, anchored above the tab bar by the shell.
class ToastLayer extends StatelessWidget {
  const ToastLayer({super.key});

  @override
  Widget build(BuildContext context) {
    final store = AppScope.of(context);
    final t = LogTokens.of(context);
    return IgnorePointer(
      ignoring: false,
      child: Padding(
        padding: const EdgeInsets.only(left: 24, right: 24, bottom: 98),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.end,
          children: [
            for (final toast in store.toasts)
              Padding(
                padding: const EdgeInsets.only(top: 8),
                child: TweenAnimationBuilder<double>(
                  key: ValueKey(toast.id),
                  tween: Tween(begin: 0, end: 1),
                  duration: const Duration(milliseconds: 260),
                  curve: LogMotion.spring,
                  builder: (context, v, child) => Opacity(
                    opacity: v,
                    child: Transform.translate(offset: Offset(0, 10 * (1 - v)), child: child),
                  ),
                  child: Container(
                    decoration: BoxDecoration(
                      color: t.bg3,
                      borderRadius: BorderRadius.circular(999),
                      border: Border.all(color: t.line2),
                      boxShadow: t.shadow,
                    ),
                    child: ClipRRect(
                      borderRadius: BorderRadius.circular(999),
                      child: Stack(
                        children: [
                          Padding(
                            padding: EdgeInsets.fromLTRB(15, toast.undo == null ? 9 : 8, toast.undo == null ? 15 : 8, toast.undo == null ? 9 : 10),
                            child: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Container(
                                  width: 7,
                                  height: 7,
                                  decoration: BoxDecoration(
                                    color: toast.warn ? t.warn : t.ok,
                                    shape: BoxShape.circle,
                                  ),
                                ),
                                const SizedBox(width: 9),
                                Flexible(
                                  child: Text(
                                    toast.text,
                                    style: logText(size: 11.5, mono: true, color: t.text),
                                  ),
                                ),
                                if (toast.undo != null)
                                  GestureDetector(
                                    onTap: () => store.runUndo(toast),
                                    child: Padding(
                                      padding: const EdgeInsets.fromLTRB(10, 3, 4, 3),
                                      child: Text('Undo', style: logText(size: 12, weight: 700, color: t.accent)),
                                    ),
                                  ),
                              ],
                            ),
                          ),
                          if (toast.undo != null)
                            Positioned.fill(
                              child: IgnorePointer(
                                child: _UndoBorder(color: t.accent, track: t.line2),
                              ),
                            ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

/// The five-second countdown drawn around the rim of an undo toast: the
/// accent line runs clockwise from the top and is gone when the undo window
/// closes.
class _UndoBorder extends StatelessWidget {
  const _UndoBorder({required this.color, required this.track});

  final Color color;
  final Color track;

  @override
  Widget build(BuildContext context) {
    return TweenAnimationBuilder<double>(
      tween: Tween(begin: 1, end: 0),
      duration: const Duration(seconds: 5),
      curve: Curves.linear,
      builder: (context, v, _) => CustomPaint(
        size: Size.infinite,
        painter: _UndoBorderPainter(progress: v, color: color, track: track),
      ),
    );
  }
}

class _UndoBorderPainter extends CustomPainter {
  const _UndoBorderPainter({required this.progress, required this.color, required this.track});

  final double progress;
  final Color color;
  final Color track;

  @override
  void paint(Canvas canvas, Size size) {
    if (size.width <= 2 || size.height <= 2) return;
    final rrect = RRect.fromRectAndRadius(
      Rect.fromLTWH(1, 1, size.width - 2, size.height - 2),
      Radius.circular(size.height / 2),
    );
    canvas.drawRRect(
      rrect,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2
        ..color = track,
    );
    final path = Path()..addRRect(rrect);
    final metric = path.computeMetrics().first;
    final sweep = metric.length * progress.clamp(0.0, 1.0);
    if (sweep <= 0) return;
    canvas.drawPath(
      metric.extractPath(0, sweep),
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2
        ..strokeCap = StrokeCap.round
        ..color = color,
    );
  }

  @override
  bool shouldRepaint(_UndoBorderPainter old) =>
      old.progress != progress || old.color != color || old.track != track;
}
