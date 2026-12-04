import 'package:material_ui/material_ui.dart';

import '../theme/app_theme.dart';
import '../theme/tokens.dart';
import 'app_icons.dart';

enum SyncState { ok, offline, error }

enum MenuPane { calendar, views, tags }

class MenuViewItem {
  const MenuViewItem(this.label, this.count);

  final String label;
  final int count;
}

class MenuTagItem {
  const MenuTagItem(this.name, this.color, this.count);

  final String name;
  final Color color;
  final int count;
}

/// The slide-in menu from the prototype (`aside.drawer`): 64px progress avatar
/// with a themed gradient and a status dot, the greeting and name, three
/// collapsible panes (Calendar / Views / Tags), Settings, and the sparkline
/// footer. The screen slides over it — the menu itself only owns the left 74%,
/// which is what the `padding-right: calc(26% + 6px)` in the mock reserves.
class SideMenu extends StatelessWidget {
  const SideMenu({
    super.key,
    required this.userName,
    required this.greeting,
    required this.progress,
    required this.sync,
    required this.monthLabel,
    required this.today,
    required this.daysInMonth,
    required this.firstWeekday,
    required this.markedDays,
    required this.views,
    required this.tags,
    required this.openPane,
    required this.onTogglePane,
    required this.selectedView,
    required this.onSelectView,
    required this.selectedTag,
    required this.onSelectTag,
    required this.onSettings,
    this.topInset = 0,
  });

  final String userName;
  final String greeting;
  final double progress;
  final SyncState sync;
  final String monthLabel;
  final int today;
  final int daysInMonth;

  /// 0 = Sunday … 6 = Saturday, for the first of the month.
  final int firstWeekday;
  final Set<int> markedDays;
  final List<MenuViewItem> views;
  final List<MenuTagItem> tags;
  final MenuPane? openPane;
  final ValueChanged<MenuPane> onTogglePane;
  final int? selectedView;
  final ValueChanged<int> onSelectView;
  final String? selectedTag;
  final ValueChanged<String> onSelectTag;
  final VoidCallback onSettings;
  final double topInset;

  static const Color _white92 = Color(0xEBFFFFFF);
  static const Color _white80 = Color(0xCCFFFFFF);
  static const Color _white60 = Color(0x99FFFFFF);
  static const Color _white50 = Color(0x80FFFFFF);
  static const Color _white38 = Color(0x61FFFFFF);

  @override
  Widget build(BuildContext context) {
    final tokens = LogTokens.of(context);
    final width = MediaQuery.sizeOf(context).width;

    return DecoratedBox(
      decoration: tokens.drawerBackground,
      child: Padding(
        padding: EdgeInsets.only(
          top: topInset + 26,
          left: 24,
          // The screen covers the right 26% when open; keep the copy out from
          // under it, exactly like the mock's `calc(26% + 6px)`.
          right: width * .26 + 6,
          bottom: 28,
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            _Avatar(progress: progress, sync: sync, tokens: tokens),
            const SizedBox(height: 16),
            Text(greeting, style: logText(size: 13, color: _white60)),
            const SizedBox(height: 2),
            Text(
              userName,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: logText(size: 26, weight: 700, color: Colors.white, letterSpacing: -.52),
            ),
            const SizedBox(height: 22 - 4),
            Expanded(
              child: SingleChildScrollView(
                padding: EdgeInsets.zero,
                physics: const ClampingScrollPhysics(),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    _MenuItem(
                      icon: AppIconName.calendar,
                      label: 'Calendar',
                      open: openPane == MenuPane.calendar,
                      onTap: () => onTogglePane(MenuPane.calendar),
                    ),
                    _Pane(
                      open: openPane == MenuPane.calendar,
                      child: _MiniCalendar(
                        monthLabel: monthLabel,
                        today: today,
                        daysInMonth: daysInMonth,
                        firstWeekday: firstWeekday,
                        markedDays: markedDays,
                        tokens: tokens,
                      ),
                    ),
                    _MenuItem(
                      icon: AppIconName.layers,
                      label: 'Views',
                      open: openPane == MenuPane.views,
                      onTap: () => onTogglePane(MenuPane.views),
                    ),
                    _Pane(
                      open: openPane == MenuPane.views,
                      child: Column(
                        children: [
                          for (var i = 0; i < views.length; i++)
                            _TagRow(
                              label: views[i].label,
                              count: views[i].count,
                              selected: selectedView == i,
                              onTap: () => onSelectView(i),
                            ),
                        ],
                      ),
                    ),
                    _MenuItem(
                      icon: AppIconName.tag,
                      label: 'Tags',
                      open: openPane == MenuPane.tags,
                      onTap: () => onTogglePane(MenuPane.tags),
                    ),
                    _Pane(
                      open: openPane == MenuPane.tags,
                      child: Column(
                        children: [
                          for (final tag in tags)
                            _TagRow(
                              label: tag.name,
                              count: tag.count,
                              color: tag.color,
                              selected: selectedTag == tag.name,
                              onTap: () => onSelectTag(tag.name),
                            ),
                        ],
                      ),
                    ),
                    _MenuItem(
                      icon: AppIconName.gear,
                      label: 'Settings',
                      onTap: onSettings,
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 12),
            Sparkline(color: tokens.accent),
            const SizedBox(height: 10),
            Text('This month', style: logText(size: 12, color: _white50)),
            Text('Steady consistency', style: logText(size: 17, weight: 600, color: Colors.white)),
          ],
        ),
      ),
    );
  }
}

class _Avatar extends StatelessWidget {
  const _Avatar({required this.progress, required this.sync, required this.tokens});

  final double progress;
  final SyncState sync;
  final LogTokens tokens;

  @override
  Widget build(BuildContext context) {
    final dot = switch (sync) {
      SyncState.ok => tokens.ok,
      SyncState.offline => tokens.warn,
      SyncState.error => tokens.danger,
    };
    return SizedBox(
      width: 64,
      height: 64,
      child: Stack(
        clipBehavior: Clip.none,
        children: [
          ProgressRing(
            progress: progress,
            track: const Color(0x28FFFFFF),
            value: tokens.accent,
            dot: dot,
            dotBorder: const Color(0xFF0A1220),
          ),
          Positioned(
            left: 7,
            top: 7,
            right: 7,
            bottom: 7,
            child: DecoratedBox(
              decoration: BoxDecoration(shape: BoxShape.circle, gradient: tokens.avatarGradient),
              child: Center(
                child: AppIcon(
                  AppIconName.check,
                  size: 24,
                  strokeWidth: 2.2,
                  color: tokens.accentInk,
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _MenuItem extends StatelessWidget {
  const _MenuItem({
    required this.icon,
    required this.label,
    required this.onTap,
    this.open = false,
  });

  final AppIconName icon;
  final String label;
  final VoidCallback onTap;
  final bool open;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      expanded: open,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 13),
          child: Row(
            children: [
              AppIcon(icon, size: 21, color: SideMenu._white50),
              const SizedBox(width: 14),
              Text(label, style: logText(size: 16, color: SideMenu._white92)),
              const Spacer(),
              AnimatedRotation(
                turns: open ? .5 : 0,
                duration: const Duration(milliseconds: 300),
                curve: LogMotion.spring,
                child: const AppIcon(
                  AppIconName.chevronDown,
                  size: 16,
                  color: SideMenu._white50,
                  strokeWidth: 2,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _Pane extends StatelessWidget {
  const _Pane({required this.open, required this.child});

  final bool open;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return ClipRect(
      child: AnimatedSize(
        duration: const Duration(milliseconds: 350),
        curve: LogMotion.spring,
        alignment: Alignment.topCenter,
        child: open ? child : const SizedBox(width: double.infinity),
      ),
    );
  }
}

class _MiniCalendar extends StatelessWidget {
  const _MiniCalendar({
    required this.monthLabel,
    required this.today,
    required this.daysInMonth,
    required this.firstWeekday,
    required this.markedDays,
    required this.tokens,
  });

  final String monthLabel;
  final int today;
  final int daysInMonth;
  final int firstWeekday;
  final Set<int> markedDays;
  final LogTokens tokens;

  @override
  Widget build(BuildContext context) {
    const dow = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
    final cells = <int?>[
      for (var i = 0; i < firstWeekday; i++) null,
      for (var d = 1; d <= daysInMonth; d++) d,
    ];
    while (cells.length % 7 != 0) {
      cells.add(null);
    }
    final rows = <Widget>[];
    for (var r = 0; r < cells.length ~/ 7; r++) {
      rows.add(
        Row(
          children: [
            for (var c = 0; c < 7; c++)
              Expanded(
                child: _MiniDay(
                  day: cells[r * 7 + c],
                  isToday: cells[r * 7 + c] == today,
                  marked: markedDays.contains(cells[r * 7 + c]),
                  tokens: tokens,
                ),
              ),
          ],
        ),
      );
    }

    return Padding(
      padding: const EdgeInsets.only(top: 4, bottom: 10),
      child: Column(
        children: [
          Text(
            monthLabel.toUpperCase(),
            style: logText(size: 10, mono: true, color: SideMenu._white38, letterSpacing: 1.2),
          ),
          const SizedBox(height: 6),
          Row(
            children: [
              for (final d in dow)
                Expanded(
                  child: Padding(
                    padding: const EdgeInsets.symmetric(vertical: 2),
                    child: Text(
                      d,
                      textAlign: TextAlign.center,
                      style: logText(size: 11, color: SideMenu._white38),
                    ),
                  ),
                ),
            ],
          ),
          ...rows,
        ],
      ),
    );
  }
}

class _MiniDay extends StatelessWidget {
  const _MiniDay({
    required this.day,
    required this.isToday,
    required this.marked,
    required this.tokens,
  });

  final int? day;
  final bool isToday;
  final bool marked;
  final LogTokens tokens;

  @override
  Widget build(BuildContext context) {
    if (day == null) return const SizedBox(height: 26);
    return Padding(
      padding: const EdgeInsets.all(1),
      child: Container(
        height: 26,
        alignment: Alignment.center,
        decoration: BoxDecoration(
          color: isToday ? tokens.accent : Colors.transparent,
          borderRadius: BorderRadius.circular(10),
        ),
        child: Stack(
          alignment: Alignment.center,
          children: [
            Text(
              '$day',
              style: logText(
                size: 11,
                weight: isToday ? 700 : 400,
                color: isToday ? Colors.white : SideMenu._white60,
              ),
            ),
            if (marked && !isToday)
              Positioned(
                bottom: 1,
                child: Container(
                  width: 3,
                  height: 3,
                  decoration: BoxDecoration(color: tokens.accent, shape: BoxShape.circle),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _TagRow extends StatelessWidget {
  const _TagRow({
    required this.label,
    required this.count,
    required this.selected,
    required this.onTap,
    this.color,
  });

  final String label;
  final int count;
  final bool selected;
  final VoidCallback onTap;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      selected: selected,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 9),
          decoration: BoxDecoration(
            color: selected ? const Color(0x14FFFFFF) : Colors.transparent,
            borderRadius: BorderRadius.circular(10),
          ),
          // Baseline alignment keeps the mono count sitting on the same line
          // as the label instead of floating a pixel or two off it.
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.baseline,
            textBaseline: TextBaseline.alphabetic,
            children: [
              if (color != null) ...[
                Baseline(
                  baseline: 10,
                  baselineType: TextBaseline.alphabetic,
                  child: Container(
                    width: 9,
                    height: 9,
                    decoration: BoxDecoration(color: color, shape: BoxShape.circle),
                  ),
                ),
                const SizedBox(width: 12),
              ],
              Expanded(
                child: Text(
                  label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: logText(
                    size: 14.5,
                    color: selected ? Colors.white : SideMenu._white80,
                  ),
                ),
              ),
              Text('$count', style: logText(size: 11.5, mono: true, color: SideMenu._white50)),
            ],
          ),
        ),
      ),
    );
  }
}
