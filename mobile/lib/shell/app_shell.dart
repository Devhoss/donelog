import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';

import '../data/app_store.dart';
import '../data/avatar_store.dart';
import '../data/models.dart';
import '../data/session.dart';
import '../screens/calendar_screen.dart';
import '../screens/ledger_screen.dart';
import '../screens/review_screen.dart';
import '../screens/search_screen.dart';
import '../screens/settings_screen.dart';
import '../screens/today_screen.dart';
import '../theme/tokens.dart';
import '../util/month_series.dart';
import '../widgets/common.dart';
import '../widgets/floating_tab_bar.dart';
import '../widgets/side_menu.dart';

/// The phone shell: drawer underneath, the screen and floating tab bar sliding
/// right by 74% and scaling to .88 when the menu opens, and the four screens
/// kept alive in an IndexedStack.
class AppShell extends StatefulWidget {
  const AppShell({super.key, required this.session});

  final SessionController session;

  @override
  State<AppShell> createState() => _AppShellState();
}

class _AppShellState extends State<AppShell> with TickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: LogMotion.drawer,
  );

  /// The prototype's `.screen.anim-in`: every tab change fades and lifts the
  /// screen by 6px over 240ms.
  late final AnimationController _tabAnim = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 240),
    value: 1,
  );

  int? _lastIndex;
  late final Animation<double> _curve = CurvedAnimation(
    parent: _controller,
    curve: LogMotion.spring,
    reverseCurve: LogMotion.spring,
  );

  bool _open = false;

  /// The rendered height of the floating tab bar (bar + its own bottom inset),
  /// so screens above it can lift their controls by the real space it takes.
  final GlobalKey _tabBarKey = GlobalKey();
  final ValueNotifier<double> _tabBarHeight = ValueNotifier<double>(106);

  void _syncTabBarHeight() {
    final box = _tabBarKey.currentContext?.findRenderObject() as RenderBox?;
    if (box == null || !box.hasSize) return;
    final h = box.size.height;
    if ((_tabBarHeight.value - h).abs() > .5) _tabBarHeight.value = h;
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final index = AppScope.of(context).tabIndex;
    if (_lastIndex != null && _lastIndex != index) _tabAnim.forward(from: 0);
    _lastIndex = index;
  }

  @override
  void dispose() {
    _controller.dispose();
    _tabAnim.dispose();
    _tabBarHeight.dispose();
    super.dispose();
  }

  void _toggleMenu() {
    setState(() => _open = !_open);
    if (_open) {
      _controller.forward();
      // The picture is already in memory; this only notices a change made on
      // another device (the web sidebar) and swaps it in quietly.
      AvatarScope.maybeOf(context)?.refresh();
    } else {
      _controller.reverse();
    }
  }

  void _closeMenu() {
    if (!_open) return;
    setState(() => _open = false);
    _controller.reverse();
  }

  /// The open section lives in the store so the choice survives a restart;
  /// Calendar starts collapsed, which keeps Views and Tags on screen.
  MenuPane? _pane(AppStore store) => switch (store.openPaneKey) {
        'calendar' => MenuPane.calendar,
        'views' => MenuPane.views,
        'tags' => MenuPane.tags,
        _ => null,
      };

  void _togglePane(AppStore store, MenuPane pane) {
    store.toggleOpenPane(pane.name);
  }

  @override
  Widget build(BuildContext context) {
    final store = AppScope.of(context);
    final tokens = LogTokens.of(context);
    final size = MediaQuery.sizeOf(context);
    final padding = MediaQuery.paddingOf(context);
    final monthName = _months[store.today.month - 1];

    final index = store.tabIndex.clamp(0, AppTab.values.length - 1);
    final tab = AppTab.values[index];

    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _syncTabBarHeight();
    });

    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: tokens.isLight ? SystemUiOverlayStyle.dark : SystemUiOverlayStyle.light,
      child: Scaffold(
        backgroundColor: tokens.bg,
        body: Stack(
          children: [
            Positioned.fill(
              child: IgnorePointer(
                ignoring: !_open,
                child: SideMenu(
                  userName: widget.session.user?.username ?? 'You',
                  greeting: store.greeting,
                  avatarBytes: AvatarScope.maybeOf(context)?.image,
                  initial: widget.session.user?.username ?? 'You',
                  monthLabel: '$monthName ${store.today.year}',
                  today: store.today.day,
                  daysInMonth: DateTime(store.today.year, store.today.month + 1, 0).day,
                  firstWeekday: DateTime(store.today.year, store.today.month, 1).weekday % 7,
                  series: MonthSeries.build(
                    today: store.today,
                    records: [
                      for (final record in store.ledger)
                        if (record.status == RecordStatus.done) record.at,
                    ],
                  ),
                  drawChart: _open,
                  markedDays: {
                    for (final record in store.ledger)
                      if (record.at.year == store.today.year && record.at.month == store.today.month)
                        record.at.day,
                    for (final task in store.tasks)
                      if (task.due != null &&
                          task.due!.year == store.today.year &&
                          task.due!.month == store.today.month)
                        task.due!.day,
                  },
                  views: [
                    for (final view in SavedView.values)
                      MenuViewItem(
                        view.label,
                        store.viewCounts()[view] ?? 0,
                        pinned: store.isPinned(view),
                      ),
                  ],
                  tags: [
                    for (final cat in store.cats.where((c) => !c.archived))
                      MenuTagItem(
                        cat.name,
                        cat.color,
                        store.openTasks.where((task) => task.cat == cat.id).length,
                      ),
                  ],
                  openPane: _pane(store),
                  onTogglePane: (pane) => _togglePane(store, pane),
                  selectedView: store.view == null ? null : SavedView.values.indexOf(store.view!),
                  onSelectView: (i) {
                    final view = SavedView.values[i];
                    store.setView(store.view == view ? null : view);
                    store.selectTab(AppTab.today.index);
                    _closeMenu();
                  },
                  onTogglePin: (i) => store.togglePinnedView(SavedView.values[i]),
                  selectedDay: store.day?.day,
                  onSelectDay: (day) {
                    store.pickDay(DateTime(store.today.year, store.today.month, day));
                    store.selectTab(AppTab.today.index);
                    _closeMenu();
                  },
                  onOpenCalendar: () {
                    store.openCalendar();
                    _closeMenu();
                  },
                  selectedTag: store.catOf(store.catFilter)?.name,
                  onSelectTag: (name) {
                    final cat = store.cats.where((c) => c.name == name).firstOrNull;
                    store.setCategoryFilter(store.catFilter == cat?.id ? null : cat?.id);
                    store.selectTab(AppTab.today.index);
                    _closeMenu();
                  },
                  onSettings: () {
                    store.selectTab(AppTab.settings.index);
                    _closeMenu();
                  },
                  topInset: padding.top,
                ),
              ),
            ),
            AnimatedBuilder(
              animation: _curve,
              builder: (context, _) {
                final v = _curve.value;
                return Transform(
                  alignment: Alignment.centerLeft,
                  transform: Matrix4.identity()
                    ..translateByDouble(size.width * .74 * v, 0, 0, 1)
                    ..scaleByDouble(1 - .12 * v, 1 - .12 * v, 1, 1),
                  child: Stack(
                    children: [
                      Positioned.fill(
                        child: ClipRRect(
                          borderRadius: BorderRadius.circular(LogRadius.drawerSheet * v),
                          child: ColoredBox(
                            color: tokens.bg,
                            child: AnimatedBuilder(
                              animation: _tabAnim,
                              builder: (context, child) {
                                final p = Curves.easeOut.transform(_tabAnim.value);
                                return Opacity(
                                  opacity: p,
                                  child: Transform.translate(
                                    offset: Offset(0, 6 * (1 - p)),
                                    child: child,
                                  ),
                                );
                              },
                              child: IndexedStack(
                                index: index,
                                children: [
                                  TodayScreen(
                                    onOpenMenu: _toggleMenu,
                                    onSearch: () => openSearch(context),
                                  ),
                                  CalendarScreen(
                                    onOpenMenu: _toggleMenu,
                                    onSearch: () => openSearch(context),
                                    navBarHeight: _tabBarHeight,
                                  ),
                                  LedgerScreen(onSearch: () => openSearch(context)),
                                  const ReviewScreen(),
                                  SettingsScreen(session: widget.session),
                                ],
                              ),
                            ),
                          ),
                        ),
                      ),
                      if (_open)
                        Positioned.fill(
                          child: GestureDetector(
                            behavior: HitTestBehavior.opaque,
                            onTap: _closeMenu,
                          ),
                        ),
                      // The bar is fixed to the shell, so content that scrolls
                      // under it fades into the page floor instead of sliding
                      // out from behind a floating pill.
                      Positioned(
                        left: 0,
                        right: 0,
                        bottom: 0,
                        child: IgnorePointer(
                          child: Container(
                            height: 96 + padding.bottom,
                            decoration: BoxDecoration(
                              gradient: LinearGradient(
                                begin: Alignment.topCenter,
                                end: Alignment.bottomCenter,
                                colors: [
                                  tokens.bg.withValues(alpha: 0),
                                  tokens.bg.withValues(alpha: .92),
                                  tokens.bg,
                                ],
                                stops: const [0, .45, 1],
                              ),
                            ),
                          ),
                        ),
                      ),
                      Positioned(
                        left: 0,
                        right: 0,
                        bottom: 0,
                        child: FloatingTabBar(
                          key: _tabBarKey,
                          selected: tab,
                          onSelect: (next) {
                            store.selectTab(next.index);
                            _closeMenu();
                          },
                          bottomInset: padding.bottom,
                        ),
                      ),
                    ],
                  ),
                );
              },
            ),
            Positioned.fill(child: ToastLayer()),
          ],
        ),
      ),
    );
  }

  static const _months = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];
}
