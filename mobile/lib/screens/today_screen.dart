import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../data/app_store.dart';
import '../data/demo_data.dart';
import '../data/models.dart';
import '../theme/app_theme.dart';
import '../theme/tokens.dart';
import '../util/dates.dart';
import '../widgets/app_icons.dart';
import '../widgets/common.dart';
import '../widgets/sheets.dart';
import '../widgets/task_row.dart';

class TodayScreen extends StatefulWidget {
  const TodayScreen({super.key, required this.onOpenMenu, required this.onSearch});

  final VoidCallback onOpenMenu;
  final VoidCallback onSearch;

  @override
  State<TodayScreen> createState() => _TodayScreenState();
}

class _TodayScreenState extends State<TodayScreen> {
  bool _weekOpen = false;
  int _example = 0;
  Timer? _exampleTimer;

  @override
  void initState() {
    super.initState();
    _exampleTimer = Timer.periodic(const Duration(milliseconds: 3600), (_) {
      if (mounted) setState(() => _example = (_example + 1) % demoCaptureExamples.length);
    });
  }

  @override
  void dispose() {
    _exampleTimer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final store = AppScope.of(context);
    final t = LogTokens.of(context);
    final topInset = MediaQuery.paddingOf(context).top;
    final week = _weekDays(store.today);
    final groupList = store.scopedTasks();
    final groups = store.groupsFor(groupList);

    return RefreshIndicator(
      color: t.accent,
      backgroundColor: t.bg2,
      onRefresh: () async {
        await store.refresh();
        if (store.loadError) return;
        store.showToast(store.offline ? 'Queued 3 · will sync' : 'Synced just now', warn: store.offline);
      },
      child: ListView(
        padding: EdgeInsets.only(top: topInset + 18, bottom: 130),
        physics: const AlwaysScrollableScrollPhysics(parent: ClampingScrollPhysics()),
        children: [
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 22),
            child: Row(
              children: [
                _MenuButton(
                  done: store.todayDone,
                  open: store.todayOwed,
                  onTap: widget.onOpenMenu,
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: GestureDetector(
                    behavior: HitTestBehavior.opaque,
                    onTap: () => setState(() => _weekOpen = !_weekOpen),
                    child: Row(
                      children: [
                        Flexible(
                          child: Text(
                            _dateLabel(store),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: logText(size: 11.5, mono: true, letterSpacing: 1.2, color: t.faint),
                          ),
                        ),
                        const SizedBox(width: 5),
                        AnimatedRotation(
                          turns: _weekOpen ? .5 : 0,
                          duration: const Duration(milliseconds: 350),
                          curve: LogMotion.spring,
                          child: AppIcon(AppIconName.chevronDown, size: 14, color: t.faint, strokeWidth: 2),
                        ),
                      ],
                    ),
                  ),
                ),
                if (store.day != null)
                  GestureDetector(
                    onTap: () => store.pickDay(store.today),
                    child: Container(
                      margin: const EdgeInsets.only(left: 4, right: 4),
                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                      decoration: BoxDecoration(
                        color: t.accent,
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: Text('Today', style: logText(size: 11, weight: 600, color: t.accentInk)),
                    ),
                  ),
                _SyncPill(store: store),
                GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onTap: widget.onSearch,
                  child: Padding(
                    padding: const EdgeInsets.only(left: 6),
                    child: AppIcon(AppIconName.search, size: 19, color: t.dim, strokeWidth: 1.8),
                  ),
                ),
              ],
            ),
          ),
          AnimatedSize(
            duration: const Duration(milliseconds: 450),
            curve: LogMotion.spring,
            alignment: Alignment.topCenter,
            child: ClipRect(
              child: !_weekOpen
                  ? const SizedBox(width: double.infinity)
                  : Padding(
                      padding: const EdgeInsets.only(top: 12),
                      child: SizedBox(
                        height: 76,
                        child: ListView.separated(
                          scrollDirection: Axis.horizontal,
                          padding: const EdgeInsets.symmetric(horizontal: 16),
                          itemCount: week.length,
                          separatorBuilder: (_, _) => const SizedBox(width: 6),
                          itemBuilder: (context, i) => SizedBox(
                            width: (MediaQuery.sizeOf(context).width - 32 - 36) / 7,
                            child: _WeekDay(
                              day: week[i],
                              selected: (store.day ?? store.today) == week[i],
                              hasItems: store.openTasks.any((task) => task.due != null && dateOnly(task.due!) == week[i]) ||
                                  store.recordedOn(week[i]).isNotEmpty,
                              onTap: () {
                                store.pickDay(week[i]);
                                setState(() => _weekOpen = false);
                              },
                            ),
                          ),
                        ),
                      ),
                    ),
            ),
          ),
          const SizedBox(height: 14),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16),
            child: _CaptureBar(example: demoCaptureExamples[_example], onTap: () => showComposer(context)),
          ),
          const SizedBox(height: 14),
          _ScopeChips(store: store),
          if (store.loadError)
            ErrorCard(
              body: store.isRemote
                  ? (store.loadErrorText ??
                      'Your ledger lives on the server, not on this phone. Check the address in Settings and that you are on the same network or Tailscale.')
                  : 'It may be asleep. Everything you log stays on this phone and syncs when it’s back.',
              onRetry: store.retryLoad,
              onKeepWorking: () {
                store.setLoadError(false);
                store.setOffline(true);
                store.showToast('Offline · changes queued', warn: true);
              },
            )
          else if (store.loading)
            const Padding(
              padding: EdgeInsets.fromLTRB(16, 48, 16, 0),
              child: Center(child: CircularProgressIndicator(strokeWidth: 2)),
            )
          else if (groups.isEmpty && store.day == null && store.todayDone == 0)
            const EmptyState(title: EmptyCopy.quietLedgerTitle, body: EmptyCopy.quietLedgerBody)
          else if (groups.isEmpty && store.day == null)
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 18, 16, 0),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  GroupHeader(label: 'Today', count: '${store.todayDone} of ${store.todayDone}', progress: (done: 1, total: 1)),
                  Padding(
                    padding: const EdgeInsets.fromLTRB(4, 14, 4, 4),
                    child: Text('All recorded. Nothing owed today.', style: logText(size: 13.5, color: t.dim)),
                  ),
                ],
              ),
            )
          else if (store.day != null)
            _DayGroups(store: store, day: store.day!)
          else
            for (final group in groups)
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 16, 16, 0),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    GroupHeader(
                      label: group.label,
                      count: group.progress == null ? group.items.length : '${group.progress!.done} of ${group.progress!.total}',
                      over: group.over,
                      progress: group.progress,
                    ),
                    for (final task in group.items)
                      TaskRow(
                        key: ValueKey(task.id),
                        task: task,
                        today: store.today,
                        style: store.style,
                        categories: store.cats,
                        onRecord: () => store.complete(task.id),
                        onDefer: () => showDeferSheet(context, task),
                        onOpen: () => showTaskSheet(context, task: task),
                        onMenu: () => showRowActions(context, task),
                      ),
                  ],
                ),
              ),
        ],
      ),
    );
  }

  static const _monthsFull = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];

  List<DateTime> _weekDays(DateTime today) {
    final monday = addDays(today, -weekStartIndex(today));
    return [for (var i = 0; i < 7; i++) addDays(monday, i)];
  }

  String _dateLabel(AppStore store) {
    final day = store.day ?? store.today;
    return '${dowName(day)} · ${_monthsFull[day.month - 1]} ${day.day}';
  }
}

class _MenuButton extends StatelessWidget {
  const _MenuButton({required this.done, required this.open, required this.onTap});

  final int done;
  final int open;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    final total = done + open;
    final p = total == 0 ? 0.0 : done / total;
    return Semantics(
      button: true,
      label: 'Open menu · $done of $total recorded today',
      child: GestureDetector(
        key: const Key('menu-button'),
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: SizedBox(
          width: 38,
          height: 38,
          child: Stack(
            alignment: Alignment.center,
            children: [
              SizedBox(
                width: 38,
                height: 38,
                child: CustomPaint(painter: _MenuRing(progress: p, track: t.line2, value: t.ok)),
              ),
              if (total > 0 && open == 0)
                AppIcon(AppIconName.check, size: 16, color: t.ok, strokeWidth: 2.4)
              else
                AppIcon(AppIconName.menu, size: 16, color: t.dim, strokeWidth: 2),
            ],
          ),
        ),
      ),
    );
  }
}

class _MenuRing extends CustomPainter {
  _MenuRing({required this.progress, required this.track, required this.value});

  final double progress;
  final Color track;
  final Color value;

  @override
  void paint(Canvas canvas, Size size) {
    final center = size.center(Offset.zero);
    final radius = 15.0;
    canvas.drawCircle(
      center,
      radius,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2.6
        ..color = track,
    );
    canvas.drawArc(
      Rect.fromCircle(center: center, radius: radius),
      -1.5708,
      2 * 3.14159 * progress,
      false,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2.6
        ..strokeCap = StrokeCap.round
        ..color = value,
    );
  }

  @override
  bool shouldRepaint(_MenuRing old) => old.progress != progress || old.value != value;
}

class _SyncPill extends StatelessWidget {
  const _SyncPill({required this.store});

  final AppStore store;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    final color = store.loadError
        ? t.danger
        : store.offline
            ? t.warn
            : t.ok;
    return Semantics(
      button: true,
      label: 'Sync status: ${store.syncLabel}',
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: () => store.showToast(store.syncLabel, warn: !store.loadError && store.offline),
        child: SizedBox(
          width: 30,
          height: 30,
          child: Center(
            child: Container(
              width: 8,
              height: 8,
              decoration: BoxDecoration(
                color: color,
                shape: BoxShape.circle,
                boxShadow: [BoxShadow(color: color.withValues(alpha: .24), spreadRadius: 3)],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _WeekDay extends StatelessWidget {
  const _WeekDay({required this.day, required this.selected, required this.hasItems, required this.onTap});

  final DateTime day;
  final bool selected;
  final bool hasItems;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: onTap,
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 200),
        curve: LogMotion.ease,
        padding: const EdgeInsets.only(top: 9, bottom: 8),
        decoration: BoxDecoration(
          color: selected ? t.accent : Colors.transparent,
          borderRadius: BorderRadius.circular(16),
        ),
        child: Column(
          children: [
            Text(
              weekdayShort[weekStartIndex(day)],
              style: logText(size: 11, weight: 500, color: selected ? t.accentInk : t.dim),
            ),
            const SizedBox(height: 5),
            Text(
              '${day.day}',
              style: logText(size: 16, weight: 700, color: selected ? t.accentInk : t.text),
            ),
            const SizedBox(height: 5),
            Container(
              width: 5,
              height: 5,
              decoration: BoxDecoration(
                color: selected ? t.accentInk : (hasItems ? t.ok : Colors.transparent),
                shape: BoxShape.circle,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _CaptureBar extends StatelessWidget {
  const _CaptureBar({required this.example, required this.onTap});

  final String example;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
        decoration: BoxDecoration(
          color: t.bg2.withValues(alpha: .88),
          borderRadius: BorderRadius.circular(LogRadius.l),
          border: Border.all(color: t.line),
        ),
        child: Row(
          children: [
            Container(
              width: 30,
              height: 30,
              decoration: BoxDecoration(color: t.okWash, borderRadius: BorderRadius.circular(10)),
              child: Center(child: AppIcon(AppIconName.plus, size: 15, color: t.ok, strokeWidth: 2.1)),
            ),
            const SizedBox(width: 11),
            Expanded(
              child: AnimatedSwitcher(
                duration: const Duration(milliseconds: 350),
                transitionBuilder: (child, animation) => FadeTransition(
                  opacity: animation,
                  child: SlideTransition(
                    position: Tween(begin: const Offset(0, -.25), end: Offset.zero).animate(animation),
                    child: child,
                  ),
                ),
                child: Text(
                  example,
                  key: ValueKey(example),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: logText(size: 14.5, color: t.faint),
                ),
              ),
            ),
            const SizedBox(width: 8),
            Text('tap', style: logText(size: 11, mono: true, color: t.faint)),
          ],
        ),
      ),
    );
  }
}

class _ScopeChips extends StatelessWidget {
  const _ScopeChips({required this.store});

  final AppStore store;

  @override
  Widget build(BuildContext context) {
    final counts = store.scopeCounts();
    final cat = store.catOf(store.catFilter);
    final view = store.view;
    final pinned = [
      for (final candidate in SavedView.values)
        if (store.isPinned(candidate) && candidate != view) candidate,
    ];
    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      padding: const EdgeInsets.symmetric(horizontal: 16),
      child: Row(
        children: [
          if (view != null) ...[
            LogChip(
              label: '${view.label} ✕',
              selected: true,
              onTap: () => store.setView(null),
            ),
            const SizedBox(width: 7),
          ],
          // Views pinned in the side menu sit here as one-tap filters.
          for (final pin in pinned) ...[
            LogChip(
              label: pin.label,
              selected: view == pin,
              onTap: () => store.setView(view == pin ? null : pin),
            ),
            const SizedBox(width: 7),
          ],
          if (cat != null) ...[
            LogChip(
              label: '${cat.name} ✕',
              selected: true,
              dot: cat.color,
              onTap: () => store.setCategoryFilter(null),
            ),
            const SizedBox(width: 7),
          ],
          for (final scope in Scope.values) ...[
            LogChip(
              label: scope.label,
              count: counts[scope],
              selected: store.scope == scope && view == null,
              onTap: () => store.setScope(scope),
            ),
            const SizedBox(width: 7),
          ],
          LogChip(
            label: store.sort.label,
            onTap: () => showLogSheet(context, (ctx) {
              final t2 = LogTokens.of(ctx);
              return SafeArea(
                top: false,
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    const Gripper(),
                    SheetHead(label: 'Sort', onClose: () => Navigator.of(ctx).pop()),
                    for (final mode in SortMode.values)
                      FieldRow(
                        label: mode.label,
                        onTap: () {
                          store.setSort(mode);
                          Navigator.of(ctx).pop();
                        },
                        border: mode != SortMode.values.last,
                      ),
                    Padding(
                      padding: const EdgeInsets.only(top: 16),
                      child: Text(
                        '${store.scopedTasks().length} items in view',
                        style: logText(size: 11.5, mono: true, color: t2.faint),
                      ),
                    ),
                    const SizedBox(height: 22),
                  ],
                ),
              );
            }),
          ),
        ],
      ),
    );
  }
}

/// The prototype's day view: the day's open items, then what it recorded.
class _DayGroups extends StatelessWidget {
  const _DayGroups({required this.store, required this.day});

  final AppStore store;
  final DateTime day;

  @override
  Widget build(BuildContext context) {
    final open = store.tasks
        .where((task) =>
            task.isOpen &&
            task.due != null &&
            dateOnly(task.due!) == dateOnly(day) &&
            (store.catFilter == null || task.cat == store.catFilter))
        .toList();
    final recorded = store.recordedOn(day);

    if (open.isEmpty && recorded.isEmpty) {
      return EmptyState(
        compact: true,
        title: 'Nothing on ${dowName(day)}.',
        body: 'A free day. Log something with the bar above and it lands here.',
      );
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (open.isNotEmpty)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 16, 16, 0),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                GroupHeader(label: 'Due', count: open.length),
                for (final task in open)
                  TaskRow(
                    key: ValueKey(task.id),
                    task: task,
                    today: store.today,
                    style: store.style,
                    categories: store.cats,
                    onRecord: () => store.complete(task.id),
                    onDefer: () => showDeferSheet(context, task),
                    onOpen: () => showTaskSheet(context, task: task),
                    onMenu: () => showRowActions(context, task),
                  ),
              ],
            ),
          ),
        if (recorded.isNotEmpty)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 16, 16, 0),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                GroupHeader(label: 'Recorded', count: recorded.length),
                for (final entry in recorded) RecordedRow(entry: entry, categories: store.cats),
              ],
            ),
          ),
      ],
    );
  }
}
