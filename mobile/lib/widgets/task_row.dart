import 'package:material_ui/material_ui.dart';

import '../data/models.dart';
import '../theme/app_theme.dart';
import '../theme/tokens.dart';
import '../util/dates.dart';
import 'app_icons.dart';

/// One open task. Swipe right records it, swipe left opens the defer sheet —
/// the two gestures the prototype's `attachRow` implements.
class TaskRow extends StatefulWidget {
  const TaskRow({
    super.key,
    required this.task,
    required this.today,
    required this.style,
    required this.categories,
    required this.onRecord,
    required this.onDefer,
    required this.onOpen,
    required this.onMenu,
  });

  final Task task;
  final DateTime today;
  final TaskStyle style;
  final List<Category> categories;
  final VoidCallback onRecord;
  final VoidCallback onDefer;
  final VoidCallback onOpen;
  final VoidCallback onMenu;

  @override
  State<TaskRow> createState() => _TaskRowState();
}

class _TaskRowState extends State<TaskRow> {
  double _dx = 0;
  bool _dragging = false;

  Category? get _cat => widget.categories.where((c) => c.id == widget.task.cat).firstOrNull;

  void _end() {
    final dx = _dx;
    setState(() {
      _dx = 0;
      _dragging = false;
    });
    if (dx > 96) {
      widget.onRecord();
    } else if (dx < -70) {
      widget.onDefer();
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    final task = widget.task;
    final cat = _cat;
    final washStyle = widget.style == TaskStyle.wash && cat != null;

    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Stack(
        children: [
          Positioned.fill(
            child: ClipRRect(
              borderRadius: BorderRadius.circular(LogRadius.m),
              child: Row(
                children: [
                  Expanded(
                    child: ColoredBox(
                      color: t.okWash,
                      child: Opacity(
                        opacity: (_dx > 0 ? (_dx / 110).clamp(0, 1) : 0).toDouble(),
                        child: Align(
                          alignment: Alignment.centerLeft,
                          child: Padding(
                            padding: const EdgeInsets.only(left: 20),
                            child: Text(
                              'RECORD →',
                              style: logText(size: 11, mono: true, letterSpacing: .9, color: t.ok),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                  Expanded(
                    child: ColoredBox(
                      color: t.info.withValues(alpha: .12),
                      child: Opacity(
                        opacity: (_dx < 0 ? (-_dx / 110).clamp(0, 1) : 0).toDouble(),
                        child: Align(
                          alignment: Alignment.centerRight,
                          child: Padding(
                            padding: const EdgeInsets.only(right: 20),
                            child: Text(
                              '← DEFER',
                              style: logText(size: 11, mono: true, letterSpacing: .9, color: t.info),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
          Transform.translate(
            offset: Offset(_dx, 0),
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: widget.onOpen,
              onHorizontalDragStart: (_) => setState(() => _dragging = true),
              onHorizontalDragUpdate: (details) =>
                  setState(() => _dx = (_dx + details.delta.dx).clamp(-160, 160)),
              onHorizontalDragEnd: (_) => _end(),
              onHorizontalDragCancel: () => setState(() {
                _dx = 0;
                _dragging = false;
              }),
              child: AnimatedContainer(
                duration: _dragging ? Duration.zero : LogMotion.fast,
                constraints: const BoxConstraints(minHeight: 64),
                padding: const EdgeInsets.fromLTRB(16, 11, 14, 11),
                decoration: BoxDecoration(
                  color: washStyle ? t.mix(cat.color, .12, t.bg2) : t.bg2,
                  borderRadius: BorderRadius.circular(LogRadius.m),
                  border: Border.all(
                    color: washStyle ? t.mix(cat.color, .24, t.line) : t.line,
                  ),
                ),
                child: Stack(
                  children: [
                    if (cat != null)
                      Positioned(
                        left: -16,
                        top: 1,
                        bottom: 1,
                        child: Container(
                          width: 3,
                          decoration: BoxDecoration(
                            color: cat.color,
                            borderRadius: const BorderRadius.horizontal(left: Radius.circular(3)),
                          ),
                        ),
                      ),
                    Row(
                      crossAxisAlignment: CrossAxisAlignment.center,
                      children: [
                        _Tick(
                          color: cat?.color,
                          style: widget.style,
                          onTap: widget.onRecord,
                          title: task.title,
                        ),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Row(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  if (task.flag) ...[
                                    Padding(
                                      padding: const EdgeInsets.only(top: 2),
                                      child: AppIcon(
                                        AppIconName.flag,
                                        size: 12,
                                        color: t.danger,
                                        strokeWidth: 2.2,
                                      ),
                                    ),
                                    const SizedBox(width: 6),
                                  ],
                                  Expanded(
                                    child: Text(
                                      task.title,
                                      maxLines: 2,
                                      overflow: TextOverflow.ellipsis,
                                      style: logText(
                                        size: 15.5,
                                        weight: 500,
                                        height: 1.3,
                                        color: t.text,
                                        letterSpacing: -.08,
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                              const SizedBox(height: 3),
                              _TaskMeta(task: task, cat: cat, today: widget.today),
                            ],
                          ),
                        ),
                        GestureDetector(
                          behavior: HitTestBehavior.opaque,
                          onTap: widget.onMenu,
                          child: SizedBox(
                            width: 26,
                            height: 26,
                            child: Center(child: AppIcon(AppIconName.more, size: 15, color: t.faint)),
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _Tick extends StatelessWidget {
  const _Tick({required this.color, required this.style, required this.onTap, required this.title});

  final Color? color;
  final TaskStyle style;
  final VoidCallback onTap;
  final String title;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    final ringColor = style == TaskStyle.ring
        ? (color ?? t.text.withValues(alpha: .28))
        : t.text.withValues(alpha: .28);
    return Semantics(
      button: true,
      label: 'Record $title',
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: SizedBox(
          width: 42,
          height: 42,
          child: Center(
            child: Container(
              width: 25,
              height: 25,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                border: Border.all(color: ringColor, width: 1.7),
              ),
              child: Center(
                child: AppIcon(AppIconName.check, size: 13, color: t.ok, strokeWidth: 2.4),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _TaskMeta extends StatelessWidget {
  const _TaskMeta({required this.task, required this.cat, required this.today});

  final Task task;
  final Category? cat;
  final DateTime today;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    final spans = <InlineSpan>[];
    void add(String text, Color color) => spans.add(TextSpan(text: text, style: TextStyle(color: color)));
    void sep() => add('  ·  ', t.faint.withValues(alpha: .4));

    if (cat != null) {
      spans.add(WidgetSpan(
        alignment: PlaceholderAlignment.middle,
        child: Container(
          width: 6,
          height: 6,
          margin: const EdgeInsets.only(right: 6),
          decoration: BoxDecoration(color: cat!.color, shape: BoxShape.circle),
        ),
      ));
      add(cat!.name, t.faint);
      sep();
    }

    if (task.due != null) {
      final due = dateOnly(task.due!);
      if (due.isBefore(today)) {
        add('${fmtDay(due)} owed', t.danger);
      } else if (due == today) {
        add('today', t.warn);
      } else {
        add('${dowName(due)} ${fmtDay(due)}', t.faint);
      }
    } else {
      add('someday', t.faint);
    }

    if (task.status == TaskStatus.deferred) {
      sep();
      spans.add(WidgetSpan(
        alignment: PlaceholderAlignment.middle,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 1),
          decoration: BoxDecoration(
            border: Border.all(color: t.info.withValues(alpha: .45)),
            borderRadius: BorderRadius.circular(6),
          ),
          child: Text(
            'DEFERRED → ${fmtDay(task.deferred ?? today).toUpperCase()}',
            style: logText(size: 11, mono: true, weight: 600, color: t.info, letterSpacing: .4),
          ),
        ),
      ));
    }

    final extra = task.time.isNotEmpty
        ? (task.time, t.info)
        : task.rec != Recurrence.none
            ? (task.rec.label, t.plum)
            : task.remind
                ? ('bell', t.ok)
                : null;
    if (extra != null) {
      sep();
      add(extra.$1, extra.$2);
    }

    return Text.rich(
      TextSpan(style: logText(size: 11, mono: true, color: t.faint, height: 1.35), children: spans),
      maxLines: 1,
      overflow: TextOverflow.ellipsis,
    );
  }
}

/// A recorded line in a day view (`.rrow`) — dimmer, with a filled check.
class RecordedRow extends StatelessWidget {
  const RecordedRow({super.key, required this.entry, required this.categories});

  final LedgerEntry entry;
  final List<Category> categories;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    final cat = categories.where((c) => c.id == entry.cat).firstOrNull;
    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
      decoration: BoxDecoration(
        color: t.bg2,
        border: Border.all(color: t.line),
        borderRadius: BorderRadius.circular(LogRadius.m),
      ),
      child: Opacity(
        opacity: .85,
        child: Row(
          children: [
            Container(
              width: 24,
              height: 24,
              decoration: BoxDecoration(color: t.ok, shape: BoxShape.circle),
              child: Center(child: AppIcon(AppIconName.check, size: 14, color: t.okInk, strokeWidth: 2.6)),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(entry.title, style: logText(size: 15, weight: 500, color: t.text)),
                  const SizedBox(height: 3),
                  Text(
                    '${cat != null ? '${cat.name} · ' : ''}${timeOf(entry.at)}',
                    style: logText(size: 11, mono: true, color: t.faint),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
