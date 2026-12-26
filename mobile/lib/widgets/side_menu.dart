import 'dart:typed_data';

import 'package:material_ui/material_ui.dart';

import '../app_version.dart';
import '../theme/app_theme.dart';
import '../theme/tokens.dart';
import '../util/consistency.dart';
import '../util/month_series.dart';
import 'app_icons.dart';
import 'avatar.dart';
import 'common.dart';
import 'consistency_chart.dart';

enum MenuPane { calendar, views, tags }

class MenuViewItem {
  const MenuViewItem(this.label, this.count, {this.pinned = false});

  final String label;
  final int count;
  final bool pinned;
}

class MenuTagItem {
  const MenuTagItem(this.name, this.color, this.count);

  final String name;
  final Color color;
  final int count;
}

/// The slide-in menu: one header row (44px avatar, then the greeting and the
/// account name), three collapsible panes (Calendar / Views / Tags), Settings,
/// the sparkline footer and a quiet version line. The screen slides over it —
/// the menu itself only owns the left 74%, which is what the
/// `padding-right: calc(26% + 6px)` in the mock reserves.
class SideMenu extends StatelessWidget {
  const SideMenu({
    super.key,
    required this.userName,
    required this.greeting,
    required this.initial,
    required this.monthLabel,
    required this.today,
    required this.daysInMonth,
    required this.firstWeekday,
    required this.markedDays,
    required this.series,
    required this.drawChart,
    required this.views,
    required this.tags,
    required this.openPane,
    required this.onTogglePane,
    required this.selectedView,
    required this.onSelectView,
    required this.onTogglePin,
    required this.selectedTag,
    required this.onSelectTag,
    required this.onSelectDay,
    required this.onOpenCalendar,
    required this.onSettings,
    this.selectedDay,
    this.avatarBytes,
    this.topInset = 0,
  });

  final String userName;
  final String greeting;

  /// The account's picture, already in memory: the drawer never waits on disk.
  final Uint8List? avatarBytes;

  /// Fallback for the circle when there is no picture.
  final String initial;
  final String monthLabel;
  final int today;
  final int daysInMonth;

  /// 0 = Sunday … 6 = Saturday, for the first of the month.
  final int firstWeekday;
  final Set<int> markedDays;

  /// This month's recorded items, one bucket per day.
  final MonthSeries series;

  /// The drawer is open, so the footer graph may draw itself in once.
  final bool drawChart;
  final List<MenuViewItem> views;
  final List<MenuTagItem> tags;
  final MenuPane? openPane;
  final ValueChanged<MenuPane> onTogglePane;
  final int? selectedView;
  final ValueChanged<int> onSelectView;
  final ValueChanged<int> onTogglePin;
  final String? selectedTag;
  final ValueChanged<String> onSelectTag;
  final ValueChanged<int> onSelectDay;
  final int? selectedDay;
  final VoidCallback onOpenCalendar;
  final VoidCallback onSettings;
  final double topInset;

  /// One left margin for the avatar, the menu icons, the sparkline and the
  /// version line, so every edge in the drawer lines up.
  static const double pad = 24;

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
          left: pad,
          // The screen covers the right 26% when open; keep the copy out from
          // under it, exactly like the mock's `calc(26% + 6px)`.
          right: width * .26 + 6,
          bottom: 22,
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            _Header(
              avatarBytes: avatarBytes,
              initial: initial,
              greeting: greeting,
              userName: userName,
            ),
            const SizedBox(height: 20),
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
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          _MiniCalendar(
                            monthLabel: monthLabel,
                            today: today,
                            daysInMonth: daysInMonth,
                            firstWeekday: firstWeekday,
                            markedDays: markedDays,
                            selectedDay: selectedDay,
                            onSelectDay: onSelectDay,
                            tokens: tokens,
                          ),
                          const SizedBox(height: 2),
                          _OpenCalendarRow(onTap: onOpenCalendar, tokens: tokens),
                        ],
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
                              pinned: views[i].pinned,
                              onTogglePin: () => onTogglePin(i),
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
            ConsistencyChart(series: series, color: tokens.accent, play: drawChart),
            const SizedBox(height: 10),
            Text('This month', style: logText(size: 12, color: _white50)),
            Text(consistencyLabel(series), style: logText(size: 17, weight: 600, color: Colors.white)),
            const SizedBox(height: 18),
            const _Colophon(),
          ],
        ),
      ),
    );
  }
}

/// The avatar and the two-line identity block, vertically centred together.
class _Header extends StatelessWidget {
  const _Header({
    required this.avatarBytes,
    required this.initial,
    required this.greeting,
    required this.userName,
  });

  final Uint8List? avatarBytes;
  final String initial;
  final String greeting;
  final String userName;

  @override
  Widget build(BuildContext context) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.center,
      children: [
        LogAvatar(bytes: avatarBytes, initial: initial, size: 44),
        const SizedBox(width: 13),
        Expanded(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(greeting, style: logText(size: 12.5, color: SideMenu._white60)),
              const SizedBox(height: 1),
              Text(
                userName,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: logText(size: 21, weight: 700, color: Colors.white, letterSpacing: -.4),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

/// A quiet, non-tappable version line: the monochrome mark, the name and the
/// build's version, all on the drawer's shared left margin.
class _Colophon extends StatelessWidget {
  const _Colophon();

  @override
  Widget build(BuildContext context) {
    const ink = Color(0x59FFFFFF);
    return Row(
      children: [
        const LogMark(size: 12, ink: ink, accent: ink),
        const SizedBox(width: 7),
        Text('DoneLog', style: logText(size: 11, color: SideMenu._white38, letterSpacing: .1)),
        const Spacer(),
        Text('v$doneLogVersion', style: logText(size: 10.5, mono: true, color: SideMenu._white38)),
      ],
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

/// The pane's explicit way into the Calendar: the mini-grid above keeps its
/// existing Today-filter behaviour.
class _OpenCalendarRow extends StatelessWidget {
  const _OpenCalendarRow({required this.onTap, required this.tokens});

  final VoidCallback onTap;
  final LogTokens tokens;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      label: 'Open Calendar',
      child: GestureDetector(
        key: const Key('open-calendar'),
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
          decoration: BoxDecoration(
            border: Border.all(color: Colors.white.withValues(alpha: .24)),
            borderRadius: BorderRadius.circular(10),
          ),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              AppIcon(AppIconName.calendar, size: 15, color: Colors.white, strokeWidth: 1.8),
              const SizedBox(width: 7),
              Text('Open Calendar', style: logText(size: 12.5, weight: 600, color: Colors.white)),
            ],
          ),
        ),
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
    required this.selectedDay,
    required this.onSelectDay,
    required this.tokens,
  });

  final String monthLabel;
  final int today;
  final int daysInMonth;
  final int firstWeekday;
  final Set<int> markedDays;
  final int? selectedDay;
  final ValueChanged<int> onSelectDay;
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
                  selected: cells[r * 7 + c] != null && cells[r * 7 + c] == selectedDay,
                  marked: markedDays.contains(cells[r * 7 + c]),
                  onTap: cells[r * 7 + c] == null ? null : () => onSelectDay(cells[r * 7 + c]!),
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
    required this.selected,
    required this.tokens,
    this.onTap,
  });

  final int? day;
  final bool isToday;
  final bool marked;
  final bool selected;
  final VoidCallback? onTap;
  final LogTokens tokens;

  @override
  Widget build(BuildContext context) {
    if (day == null) return const SizedBox(height: 26);
    return Padding(
      padding: const EdgeInsets.all(1),
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: Container(
          height: 26,
          alignment: Alignment.center,
          decoration: BoxDecoration(
            color: selected ? tokens.accent : (isToday ? tokens.accentWash : Colors.transparent),
            borderRadius: BorderRadius.circular(10),
          ),
          child: Stack(
            alignment: Alignment.center,
            children: [
              Text(
                '$day',
                style: logText(
                  size: 11,
                  weight: isToday || selected ? 700 : 400,
                  color: selected ? tokens.accentInk : (isToday ? tokens.accent : SideMenu._white60),
                ),
              ),
              if (marked && !selected)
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
    this.pinned = false,
    this.onTogglePin,
    this.color,
  });

  final String label;
  final int count;
  final bool selected;
  final VoidCallback onTap;
  final bool pinned;
  final VoidCallback? onTogglePin;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final tokens = LogTokens.of(context);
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
              if (onTogglePin != null)
                Semantics(
                  button: true,
                  selected: pinned,
                  label: pinned ? 'Unpin $label from quick add' : 'Pin $label to quick add',
                  child: GestureDetector(
                    behavior: HitTestBehavior.opaque,
                    onTap: onTogglePin,
                    child: SizedBox(
                      width: 28,
                      height: 28,
                      child: Center(
                        child: AppIcon(
                          AppIconName.pin,
                          size: 14,
                          color: pinned ? tokens.accent : SideMenu._white38,
                          strokeWidth: 1.8,
                        ),
                      ),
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
