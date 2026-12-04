import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';

import '../data/app_store.dart';
import '../data/models.dart';
import '../data/session.dart';
import '../screens/ledger_screen.dart';
import '../screens/review_screen.dart';
import '../screens/search_screen.dart';
import '../screens/settings_screen.dart';
import '../screens/today_screen.dart';
import '../theme/tokens.dart';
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
  MenuPane? _pane;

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
    super.dispose();
  }

  void _toggleMenu() {
    setState(() => _open = !_open);
    if (_open) {
      _controller.forward();
    } else {
      _controller.reverse();
    }
  }

  void _closeMenu() {
    if (!_open) return;
    setState(() => _open = false);
    _controller.reverse();
  }

  void _togglePane(MenuPane pane) {
    setState(() => _pane = _pane == pane ? null : pane);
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
                  userName: widget.session.user?.username ?? 'Hossa',
                  greeting: store.greeting,
                  progress: _dayProgress(store),
                  sync: store.loadError
                      ? SyncState.error
                      : store.offline
                          ? SyncState.offline
                          : SyncState.ok,
                  monthLabel: '$monthName ${store.today.year}',
                  today: store.today.day,
                  daysInMonth: DateTime(store.today.year, store.today.month + 1, 0).day,
                  firstWeekday: DateTime(store.today.year, store.today.month, 1).weekday % 7,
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
                      MenuViewItem(view.label, store.viewCounts()[view] ?? 0),
                  ],
                  tags: [
                    for (final cat in store.cats)
                      MenuTagItem(
                        cat.name,
                        cat.color,
                        store.openTasks.where((task) => task.cat == cat.id).length,
                      ),
                  ],
                  openPane: _pane,
                  onTogglePane: _togglePane,
                  selectedView: store.view == null ? null : SavedView.values.indexOf(store.view!),
                  onSelectView: (i) {
                    final view = SavedView.values[i];
                    store.setView(store.view == view ? null : view);
                    store.selectTab(0);
                    _closeMenu();
                  },
                  selectedTag: store.catOf(store.catFilter)?.name,
                  onSelectTag: (name) {
                    final cat = store.cats.where((c) => c.name == name).firstOrNull;
                    store.setCategoryFilter(store.catFilter == cat?.id ? null : cat?.id);
                    store.selectTab(0);
                    _closeMenu();
                  },
                  onSettings: () {
                    store.selectTab(3);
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

  double _dayProgress(AppStore store) {
    final total = store.todayDone + store.todayOwed;
    if (total == 0) return 0;
    return math.min(1, store.todayDone / total);
  }

  static const _months = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];
}
