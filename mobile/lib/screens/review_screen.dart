import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

import '../data/app_store.dart';
import '../data/app_tab.dart';
import '../data/models.dart';
import '../theme/app_theme.dart';
import '../theme/tokens.dart';
import '../util/dates.dart';
import '../widgets/common.dart';
import '../widgets/sheets.dart';

/// The prototype's Review plays a staggered entrance every time the tab is
/// opened (`.rv-in`): KPIs rise and their rules wipe in, cards follow, then the
/// bars grow, the category fills sweep and the heat cells fade.
class ReviewScreen extends StatefulWidget {
  const ReviewScreen({super.key});

  @override
  State<ReviewScreen> createState() => _ReviewScreenState();
}

class _ReviewScreenState extends State<ReviewScreen> with SingleTickerProviderStateMixin {
  static const int _total = 1800;

  late final AnimationController _c = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: _total),
  );

  int? _lastTab;
  DateTime? _pickedDay;

  @override
  void initState() {
    super.initState();
    _c.forward();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final tab = AppScope.of(context).tabIndex;
    if (tab == AppTab.review.index && _lastTab != AppTab.review.index) _c.forward(from: 0);
    _lastTab = tab;
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final store = AppScope.of(context);
    final t = LogTokens.of(context);
    final topInset = MediaQuery.paddingOf(context).top;
    final series = store.monthlySeries();
    final maxMonthly = series.fold<int>(0, (max, s) => s.count > max ? s.count : max);
    final cats = store.categoryCounts();
    final maxCat = cats.fold<int>(0, (c, row) => row.count > c ? row.count : c);
    final done = store.countInRange(RecordStatus.done);
    final abandoned = store.countInRange(RecordStatus.abandoned);
    final top = cats.firstOrNull;
    final heat = store.heatCells();

    return ListView(
      padding: EdgeInsets.only(top: topInset + 18, bottom: 130),
      physics: const ClampingScrollPhysics(),
      children: [
        _Reveal(
          animation: _c,
          delay: 0,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 22),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('A CHANGELOG OF A LIFE',
                    style: logText(size: 11, mono: true, letterSpacing: 1.8, color: t.faint)),
                const SizedBox(height: 10),
                RichText(
                  text: TextSpan(
                    style: logText(size: 31, weight: 700, height: 1.08, letterSpacing: -.78, color: t.text),
                    children: [
                      const TextSpan(text: 'Kept, '),
                      TextSpan(text: 'counted.', style: TextStyle(color: t.ok)),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 14),
        _Reveal(
          animation: _c,
          delay: 80,
          child: SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: 16),
            child: Row(
              children: [
                for (final r in ReviewRange.values) ...[
                  LogChip(
                    label: r.label,
                    selected: store.range == r,
                    onTap: () => store.setRange(r),
                  ),
                  const SizedBox(width: 7),
                ],
              ],
            ),
          ),
        ),
        _Reveal(
          animation: _c,
          delay: 150,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(22, 14, 22, 0),
            child: Text.rich(
              TextSpan(
                style: logText(size: 19, weight: 600, height: 1.35, letterSpacing: -.3, color: t.dim),
                children: store.busiestDay == null
                    ? [TextSpan(text: store.insight)]
                    : [
                        TextSpan(text: store.busiestDay!, style: TextStyle(color: t.text)),
                        const TextSpan(text: ' is your busiest day. '),
                        TextSpan(
                          text: top?.cat?.name ?? 'Work',
                          style: TextStyle(color: t.ok),
                        ),
                        const TextSpan(text: ' leads with '),
                        TextSpan(text: '${top?.count ?? 0}', style: TextStyle(color: t.text)),
                        TextSpan(text: ' of ${store.monthDone} items this month.'),
                      ],
              ),
            ),
          ),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 0),
          child: Row(
            children: [
              Expanded(
                child: _Reveal(
                  animation: _c,
                  delay: 260,
                  child: _Kpi(
                    label: 'Recorded',
                    value: '$done',
                    detail: 'closed ${store.range.label.toLowerCase()}',
                    color: t.ok,
                    animation: _c,
                    lineDelay: 250,
                  ),
                ),
              ),
              const SizedBox(width: 9),
              Expanded(
                child: _Reveal(
                  animation: _c,
                  delay: 330,
                  child: _Kpi(
                    label: 'Abandoned',
                    value: '$abandoned',
                    detail: 'kept with a reason',
                    color: t.danger,
                    animation: _c,
                    lineDelay: 320,
                  ),
                ),
              ),
            ],
          ),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 9, 16, 0),
          child: Row(
            children: [
              Expanded(
                child: _Reveal(
                  animation: _c,
                  delay: 400,
                  child: _Kpi(
                    label: 'Still open',
                    value: '${store.openCount}',
                    detail: '${store.todayOwed} owed',
                    color: t.info,
                    animation: _c,
                    lineDelay: 390,
                  ),
                ),
              ),
              const SizedBox(width: 9),
              Expanded(
                child: _Reveal(
                  animation: _c,
                  delay: 470,
                  child: _Kpi(
                    label: 'Completion',
                    value: '${store.completionRate}%',
                    detail: 'of closed items',
                    color: t.warn,
                    animation: _c,
                    lineDelay: 460,
                  ),
                ),
              ),
            ],
          ),
        ),
        _Reveal(
          animation: _c,
          delay: 540,
          child: _Card(
            title: 'Recorded days',
            placeholder: 'last 12 weeks · tap a day',
            child: Column(
              children: [
                const SizedBox(height: 14),
                _Heatmap(
                  cells: heat,
                  today: store.today,
                  selected: _pickedDay,
                  animation: _c,
                  onTap: (day) => setState(() => _pickedDay = _pickedDay == day ? null : day),
                ),
                const SizedBox(height: 10),
                Row(
                  mainAxisAlignment: MainAxisAlignment.end,
                  children: [
                    Text('less', style: logText(size: 11, mono: true, color: t.faint)),
                    const SizedBox(width: 6),
                    for (var i = 0; i < 5; i++) ...[
                      Container(
                        width: 11,
                        height: 11,
                        margin: const EdgeInsets.only(right: 4),
                        decoration: BoxDecoration(
                          color: _heatColor(t, i),
                          borderRadius: BorderRadius.circular(3),
                        ),
                      ),
                    ],
                    Text('more', style: logText(size: 11, mono: true, color: t.faint)),
                  ],
                ),
                const SizedBox(height: 12),
                _ReviewDayPeek(
                  store: store,
                  day: _pickedDay,
                  onOpen: (entry) => showTaskSheet(context, entry: entry),
                ),
              ],
            ),
          ),
        ),
        _Reveal(
          animation: _c,
          delay: 620,
          child: _Card(
            title: 'Items done per month',
            placeholder: 'last 12 months · tap a month to open it in the Ledger',
            child: Column(
              children: [
                const SizedBox(height: 16),
                SizedBox(
                  height: 132,
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.end,
                    children: [
                      for (var i = 0; i < series.length; i++) ...[
                        if (i > 0) const SizedBox(width: 5),
                        Expanded(
                          child: GestureDetector(
                            behavior: HitTestBehavior.opaque,
                            onTap: () {
                              store.toggleSelMonth(series[i].key);
                              showMonthAction(context, series[i].key);
                            },
                            child: Column(
                              mainAxisAlignment: MainAxisAlignment.end,
                              children: [
                                _Grow(
                                  animation: _c,
                                  delay: 800 + i * 45,
                                  duration: 400,
                                  axis: Axis.vertical,
                                  child: Text(
                                    '${series[i].count}',
                                    style: logText(size: 11, mono: true, color: t.dim),
                                  ),
                                ),
                                const SizedBox(height: 6),
                                _Grow(
                                  animation: _c,
                                  delay: 380 + i * 45,
                                  duration: 850,
                                  axis: Axis.vertical,
                                  overshoot: true,
                                  child: AnimatedContainer(
                                    duration: const Duration(milliseconds: 180),
                                    height: maxMonthly == 0
                                        ? 3
                                        : (series[i].count / maxMonthly * 80).clamp(3, 80),
                                    decoration: BoxDecoration(
                                      color: store.selMonth == series[i].key
                                          ? t.ok
                                          : t.mix(t.ok, .55, t.bg3),
                                      borderRadius: const BorderRadius.vertical(
                                        top: Radius.circular(4),
                                        bottom: Radius.circular(2),
                                      ),
                                    ),
                                  ),
                                ),
                                const SizedBox(height: 6),
                                Text(
                                  series[i].label,
                                  style: logText(size: 11, mono: true, color: t.faint),
                                ),
                              ],
                            ),
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
                const SizedBox(height: 14),
                Container(
                  padding: const EdgeInsets.only(top: 12),
                  decoration: BoxDecoration(border: Border(top: BorderSide(color: t.line))),
                  child: Row(
                    children: [
                      _FootStat(value: '${store.monthlyAverage.round()}', label: 'avg / mo'),
                      const SizedBox(width: 18),
                      _FootStat(value: '${store.streakMonths} mo', label: 'streak'),
                      const SizedBox(width: 18),
                      _FootStat(value: '${store.monthDone}', label: 'this month'),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
        _Reveal(
          animation: _c,
          delay: 700,
          child: _Card(
            title: 'By category',
            placeholder: 'records closed this month',
            child: Column(
              children: [
                const SizedBox(height: 12),
                if (cats.isEmpty)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 10),
                    child: Text('No records closed this month yet.',
                        style: logText(size: 12.5, color: t.faint)),
                  ),
                for (var i = 0; i < cats.length; i++)
                  Padding(
                    padding: const EdgeInsets.only(top: 10),
                    child: Row(
                      children: [
                        SizedBox(
                          width: 76,
                          child: Text(cats[i].cat?.name ?? '—',
                              style: logText(size: 12.5, color: t.text)),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: ClipRRect(
                            borderRadius: BorderRadius.circular(6),
                            child: Container(
                              height: 9,
                              color: t.bg3,
                              child: _Grow(
                                animation: _c,
                                delay: 650 + i * 90,
                                duration: 900,
                                axis: Axis.horizontal,
                                child: FractionallySizedBox(
                                  alignment: Alignment.centerLeft,
                                  widthFactor: maxCat == 0 ? 0 : cats[i].count / maxCat,
                                  child: ColoredBox(color: cats[i].cat?.color ?? t.faint),
                                ),
                              ),
                            ),
                          ),
                        ),
                        const SizedBox(width: 10),
                        SizedBox(
                          width: 26,
                          child: Text(
                            '${cats[i].count}',
                            textAlign: TextAlign.right,
                            style: logText(size: 11, mono: true, color: t.dim),
                          ),
                        ),
                      ],
                    ),
                  ),
              ],
            ),
          ),
        ),
        _Reveal(
          animation: _c,
          delay: 780,
          child: _Card(
            title: 'Longest open',
            placeholder: 'the owed ones, oldest first',
            child: Column(
              children: [
                if (store.longestOpen().isEmpty)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 12),
                    child: Text('Nothing owed. The ledger is even.',
                        style: logText(size: 12.5, color: t.faint)),
                  ),
                for (final task in store.longestOpen())
                  _MiniRow(
                    dot: store.catOf(task.cat)?.color,
                    title: task.title,
                    trailing: '${daysBetween(store.today, task.created).clamp(0, 9999)}d open',
                    trailingColor:
                        daysBetween(store.today, task.created) > 30 ? t.danger : t.warn,
                  ),
              ],
            ),
          ),
        ),
        _Reveal(
          animation: _c,
          delay: 860,
          child: _Card(
            title: 'Abandoned — kept with reasons',
            placeholder: 'decisions, not deletions',
            child: Column(
              children: [
                if (store.abandonedEntries().isEmpty)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 12),
                    child: Text('Nothing abandoned. Every line is still a decision.',
                        style: logText(size: 12.5, color: t.faint)),
                  ),
                for (final entry in store.abandonedEntries())
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 11),
                    child: Container(
                      alignment: Alignment.topLeft,
                      decoration: BoxDecoration(
                        border: Border(bottom: BorderSide(color: t.line)),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(entry.title,
                              style: logText(size: 13.5, weight: 500, color: t.text)),
                          if (entry.reason != null) ...[
                            const SizedBox(height: 3),
                            Text('“${entry.reason}”',
                                style: logText(size: 12, color: t.dim, height: 1.45)),
                          ],
                        ],
                      ),
                    ),
                  ),
              ],
            ),
          ),
        ),
      ],
    );
  }

  static Color _heatColor(LogTokens t, int level) => switch (level) {
        1 => t.mix(t.ok, .28, t.bg3),
        2 => t.mix(t.ok, .5, t.bg3),
        3 => t.mix(t.ok, .75, t.bg3),
        4 => t.ok,
        _ => t.bg3,
      };
}

/// 0→1 progress for a reveal that starts at [delay] ms and runs [duration] ms
/// inside the screen's 1.8 s entrance.
double _revealProgress(double t, int delay, int duration) {
  final start = delay / _ReviewScreenState._total;
  final length = duration / _ReviewScreenState._total;
  if (length <= 0) return 1;
  return ((t - start) / length).clamp(0.0, 1.0);
}

class _Reveal extends StatelessWidget {
  const _Reveal({
    required this.animation,
    required this.delay,
    required this.child,
  });

  final Animation<double> animation;
  final int delay;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: animation,
      child: child,
      builder: (context, child) {
        final p = _revealProgress(animation.value, delay, 650);
        if (p >= 1) return child!;
        return Opacity(
          opacity: Curves.easeOut.transform(p),
          child: Transform.translate(offset: Offset(0, 16 * (1 - p)), child: child),
        );
      },
    );
  }
}

class _Grow extends StatelessWidget {
  const _Grow({
    required this.animation,
    required this.delay,
    required this.child,
    this.duration = 850,
    this.axis = Axis.vertical,
    this.overshoot = false,
  });

  final Animation<double> animation;
  final int delay;
  final Widget child;
  final int duration;
  final Axis axis;
  final bool overshoot;

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: animation,
      child: child,
      builder: (context, child) {
        final raw = _revealProgress(animation.value, delay, duration);
        final p = overshoot ? math.max(0.0, Curves.easeOutBack.transform(raw)) : raw;
        if (p >= 1) return child!;
        return Opacity(
          opacity: raw <= 0 ? 0 : 1,
          child: Transform.scale(
            scaleX: axis == Axis.horizontal ? p : 1,
            scaleY: axis == Axis.vertical ? p : 1,
            alignment: axis == Axis.horizontal ? Alignment.centerLeft : Alignment.bottomCenter,
            child: child,
          ),
        );
      },
    );
  }
}

class _Kpi extends StatelessWidget {
  const _Kpi({
    required this.label,
    required this.value,
    required this.detail,
    required this.color,
    required this.animation,
    required this.lineDelay,
  });

  final String label;
  final String value;
  final String detail;
  final Color color;
  final Animation<double> animation;
  final int lineDelay;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    return Container(
      padding: const EdgeInsets.fromLTRB(15, 14, 15, 13),
      decoration: BoxDecoration(
        color: t.bg2,
        border: Border.all(color: t.line),
        borderRadius: BorderRadius.circular(LogRadius.m),
      ),
      child: Stack(
        children: [
          Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(label.toUpperCase(),
                  style: logText(size: 11, mono: true, letterSpacing: 1.9, color: t.faint)),
              const SizedBox(height: 5),
              Text(value,
                  style: logText(
                    size: 34,
                    weight: 600,
                    height: 1.1,
                    letterSpacing: -1,
                    color: t.text,
                  )),
              const SizedBox(height: 2),
              Text(detail, style: logText(size: 11.5, color: t.dim)),
            ],
          ),
          Positioned(
            left: -15,
            right: -15,
            bottom: -13,
            child: _Grow(
              animation: animation,
              delay: lineDelay,
              duration: 900,
              axis: Axis.horizontal,
              child: Container(height: 2, color: color),
            ),
          ),
        ],
      ),
    );
  }
}

class _Card extends StatelessWidget {
  const _Card({required this.title, required this.placeholder, required this.child});

  final String title;
  final String placeholder;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    return Container(
      margin: const EdgeInsets.fromLTRB(16, 14, 16, 0),
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: t.bg2,
        border: Border.all(color: t.line),
        borderRadius: BorderRadius.circular(LogRadius.m),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(title,
              style: logText(size: 15, weight: 600, letterSpacing: -.15, color: t.text)),
          const SizedBox(height: 3),
          Text(placeholder, style: logText(size: 11, mono: true, color: t.faint)),
          child,
        ],
      ),
    );
  }
}

/// A day tapped in Review: the rows recorded that day, straight under the
/// grid, exactly like the web review.
class _ReviewDayPeek extends StatelessWidget {
  const _ReviewDayPeek({required this.store, required this.day, required this.onOpen});

  final AppStore store;
  final DateTime? day;
  final ValueChanged<LedgerEntry> onOpen;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    final date = day;
    if (date == null) {
      return Align(
        alignment: Alignment.centerLeft,
        child: Text('Tap a square for the day’s rows.',
            style: logText(size: 12, color: t.faint)),
      );
    }
    final entries = store.recordedOn(date);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          '${fmtDay(date).toUpperCase()} · ${entries.length} recorded',
          style: logText(size: 10.5, mono: true, letterSpacing: 1.2, color: t.faint),
        ),
        const SizedBox(height: 5),
        if (entries.isEmpty)
          Text('Nothing recorded that day.', style: logText(size: 12.5, color: t.faint))
        else
          for (final entry in entries)
            GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: () => onOpen(entry),
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 4),
                child: Row(
                  children: [
                    Container(
                      width: 6,
                      height: 6,
                      decoration: BoxDecoration(
                        color: store.catOf(entry.cat)?.color ?? t.faint,
                        shape: BoxShape.circle,
                      ),
                    ),
                    const SizedBox(width: 7),
                    Expanded(
                      child: Text(
                        '· ${entry.title}',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: logText(size: 12.5, color: t.dim),
                      ),
                    ),
                  ],
                ),
              ),
            ),
      ],
    );
  }
}

class _Heatmap extends StatelessWidget {
  const _Heatmap({
    required this.cells,
    required this.today,
    required this.selected,
    required this.animation,
    required this.onTap,
  });

  final List<({DateTime date, int count, bool future})> cells;
  final DateTime today;
  final DateTime? selected;
  final Animation<double> animation;
  final ValueChanged<DateTime> onTap;

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, constraints) {
        final size = (constraints.maxWidth - 11 * 3) / 12;
        return Row(
          children: [
            for (var week = 0; week < 12; week++) ...[
              if (week > 0) const SizedBox(width: 3),
              Column(
                children: [
                  for (var day = 0; day < 7; day++)
                    _HeatCell(
                      cell: cells[week * 7 + day],
                      size: size,
                      today: today,
                      selected: selected != null && dateOnly(selected!) == cells[week * 7 + day].date,
                      index: week * 7 + day,
                      animation: animation,
                      onTap: () => onTap(cells[week * 7 + day].date),
                    ),
                ],
              ),
            ],
          ],
        );
      },
    );
  }
}

class _HeatCell extends StatelessWidget {
  const _HeatCell({
    required this.cell,
    required this.size,
    required this.today,
    required this.selected,
    required this.index,
    required this.animation,
    required this.onTap,
  });

  final ({DateTime date, int count, bool future}) cell;
  final double size;
  final DateTime today;
  final bool selected;
  final int index;
  final Animation<double> animation;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    final count = cell.future ? 0 : cell.count;
    final level = count == 0
        ? 0
        : count < 2
            ? 1
            : count < 3
                ? 2
                : count < 5
                    ? 3
                    : 4;
    final isToday = dateOnly(cell.date) == today;
    return AnimatedBuilder(
      animation: animation,
      builder: (context, child) {
        final p = _revealProgress(animation.value, 500 + index * 7, 350);
        return Opacity(opacity: p, child: child);
      },
      child: Tooltip(
        message: '${fmtDay(cell.date)} · $count recorded',
        child: Semantics(
          button: !cell.future,
          label: '${fmtDay(cell.date)}: $count recorded',
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: cell.future ? null : onTap,
            child: Container(
              width: size,
              height: size,
              margin: const EdgeInsets.only(bottom: 3),
              decoration: BoxDecoration(
                color: cell.future ? Colors.transparent : _ReviewScreenState._heatColor(t, level),
                borderRadius: BorderRadius.circular(5),
                border: selected
                    ? Border.all(color: t.accent, width: 2)
                    : isToday
                        ? Border.all(color: t.text, width: 2)
                        : null,
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _FootStat extends StatelessWidget {
  const _FootStat({required this.value, required this.label});

  final String value;
  final String label;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(value, style: logText(size: 16, weight: 500, color: t.text)),
        Text(label.toUpperCase(),
            style: logText(size: 11, mono: true, letterSpacing: 1.5, color: t.faint)),
      ],
    );
  }
}

class _MiniRow extends StatelessWidget {
  const _MiniRow({
    required this.dot,
    required this.title,
    required this.trailing,
    required this.trailingColor,
  });

  final Color? dot;
  final String title;
  final String trailing;
  final Color trailingColor;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    return Container(
      padding: const EdgeInsets.symmetric(vertical: 11),
      decoration: BoxDecoration(border: Border(bottom: BorderSide(color: t.line))),
      child: Row(
        children: [
          if (dot != null) ...[
            Container(width: 7, height: 7, decoration: BoxDecoration(color: dot, shape: BoxShape.circle)),
            const SizedBox(width: 10),
          ],
          Expanded(
            child: Text(title,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: logText(size: 13.5, color: t.text)),
          ),
          Text(trailing, style: logText(size: 11, mono: true, color: trailingColor)),
        ],
      ),
    );
  }
}
