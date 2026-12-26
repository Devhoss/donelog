import 'dart:async';

import 'package:flutter/foundation.dart' show ValueListenable;

import 'package:material_ui/material_ui.dart';

import '../data/app_store.dart';
import '../data/calendar_items.dart';
import '../data/calendar_models.dart';
import '../theme/app_theme.dart';
import '../theme/tokens.dart';
import '../util/dates.dart';
import '../widgets/app_icons.dart';
import '../widgets/common.dart';
import '../widgets/sheets.dart';
import '../widgets/task_row.dart';

enum CalendarView { agenda, day, week, month }

CalendarView _viewFromPref(String? value) => switch (value) {
      'day' => CalendarView.day,
      'week' => CalendarView.week,
      'month' => CalendarView.month,
      _ => CalendarView.agenda,
    };

String _weekdayLetter(DateTime day) => const ['S', 'M', 'T', 'W', 'T', 'F', 'S'][day.weekday % 7];

String _layerKey(CalendarLayer layer) => switch (layer) {
      CalendarLayer.schedule => 'schedule',
      CalendarLayer.history => 'history',
      CalendarLayer.forecast => 'forecast',
    };

String _layerLabel(CalendarLayer layer) => switch (layer) {
      CalendarLayer.schedule => 'Schedule',
      CalendarLayer.history => 'History',
      CalendarLayer.forecast => 'Forecasts',
    };

const _historyEvents = ['completed', 'abandoned', 'deferred', 'skipped', 'reopened'];

/// The Calendar: Schedule, History and Forecast layers over a range the server
/// resolves for the account timezone. One read per visible window; nothing is
/// written from here except through the existing task sheets and composer.
class CalendarScreen extends StatefulWidget {
  const CalendarScreen({
    super.key,
    required this.onOpenMenu,
    required this.onSearch,
    this.navBarHeight,
  });

  final VoidCallback onOpenMenu;
  final VoidCallback onSearch;

  /// Rendered height of the shell's floating tab bar, including its bottom
  /// inset. The Add/Today controls are lifted by the actual bar height so
  /// large-text or gesture-inset layouts never collide with it.
  final ValueListenable<double>? navBarHeight;

  @override
  State<CalendarScreen> createState() => _CalendarScreenState();
}

class _CalendarScreenState extends State<CalendarScreen> {
  CalendarView _view = CalendarView.agenda;
  late DateTime _date;
  bool _initialised = false;

  final Set<String> _layersOff = {};
  int? _catFilter;
  String _statusFilter = 'all';
  final Set<String> _eventsOff = {};

  CalendarRange? _range;
  String? _rangeKey;
  bool _loading = false;
  bool _error = false;
  String? _errorText;
  int _lastRevision = -1;
  String? _expandedDay;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final store = AppScope.of(context);
    if (!_initialised) {
      _initialised = true;
      _view = _viewFromPref(store.calendarView);
      _layersOff
        ..clear()
        ..addAll(store.calendarLayersOff);
      _date = dateOnly(store.calendarFocus ?? store.today);
      store.calendarFocus = null;
      _lastRevision = store.dataRevision;
      unawaited(_load(store));
      return;
    }
    final focus = store.calendarFocus;
    if (focus != null) {
      store.calendarFocus = null;
      _date = dateOnly(focus);
      unawaited(_load(store));
      return;
    }
    if (store.dataRevision != _lastRevision) {
      _lastRevision = store.dataRevision;
      unawaited(_load(store));
      return;
    }
    if (_windowKey(store) != _rangeKey && !_loading) {
      unawaited(_load(store));
    }
  }

  int _weekStartOffset(DateTime d, String weekStart) {
    final firstWeekday = switch (weekStart) {
      'Sunday' => DateTime.sunday,
      'Monday' => DateTime.monday,
      'Tuesday' => DateTime.tuesday,
      'Wednesday' => DateTime.wednesday,
      'Thursday' => DateTime.thursday,
      'Friday' => DateTime.friday,
      'Saturday' => DateTime.saturday,
      _ => DateTime.monday,
    };
    return (d.weekday - firstWeekday + 7) % 7;
  }

  DateTime _weekStart(DateTime d, String weekStart) =>
      addDays(d, -_weekStartOffset(d, weekStart));

  (DateTime, DateTime) _window(AppStore store) {
    switch (_view) {
      case CalendarView.day:
        return (_date, _date);
      case CalendarView.week:
        final start = _weekStart(_date, store.weekStart);
        return (start, addDays(start, 6));
      case CalendarView.month:
        final first = DateTime(_date.year, _date.month, 1);
        final last = DateTime(_date.year, _date.month + 1, 0);
        return (_weekStart(first, store.weekStart), addDays(_weekStart(last, store.weekStart), 6));
      case CalendarView.agenda:
        return (addDays(_date, -10), addDays(_date, 35));
    }
  }

  String _windowKey(AppStore store) {
    final (from, to) = _window(store);
    return '${isoDay(from)}|${isoDay(to)}';
  }

  Future<void> _load(AppStore store) async {
    final (from, to) = _window(store);
    final key = '${isoDay(from)}|${isoDay(to)}';
    setState(() {
      _loading = true;
      _error = false;
      _rangeKey = key;
    });
    try {
      final fetched = await store.loadCalendarRange(isoDay(from), isoDay(to));
      if (!mounted) return;
      final range = fetched ?? CalendarRange(from: isoDay(from), to: isoDay(to), timezone: store.timezone);
      setState(() {
        _range = range;
        _loading = false;
        _error = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = true;
        _errorText = e is Exception ? e.toString().replaceFirst('Exception: ', '') : 'Could not load the calendar.';
      });
    }
  }

  void _reload() {
    unawaited(_load(AppScope.of(context)));
  }

  void _setView(CalendarView view, AppStore store) {
    if (_view == view) return;
    setState(() => _view = view);
    store.setCalendarView(view.name);
    _reload();
  }

  void _setDate(DateTime date, AppStore store) {
    final next = dateOnly(date);
    if (next == _date) return;
    setState(() {
      _date = next;
      final expanded = _expandedDay;
      if (expanded != null && _view == CalendarView.week) {
        final weekStart = _weekStart(next, store.weekStart);
        final weekEnd = addDays(weekStart, 6);
        final expandedDate = DateTime.tryParse(expanded);
        if (expandedDate == null || expandedDate.isBefore(weekStart) || expandedDate.isAfter(weekEnd)) {
          _expandedDay = null;
        }
      }
    });
    _reload();
  }

  void _shiftPeriod(int direction, AppStore store) {
    final next = switch (_view) {
      CalendarView.day => addDays(_date, direction),
      CalendarView.week => addDays(_date, 7 * direction),
      CalendarView.month => DateTime(_date.year, _date.month + direction, 1),
      CalendarView.agenda => addDays(_date, 30 * direction),
    };
    _setDate(next, store);
  }

  void _toggleLayer(String layer, bool off, AppStore store) {
    setState(() {
      if (off) {
        _layersOff.add(layer);
      } else {
        _layersOff.remove(layer);
      }
    });
    store.setCalendarLayerOff(layer, off);
  }

  int get _changedFilterCount {
    var count = 0;
    if (_layersOff.isNotEmpty) count++;
    if (_catFilter != null) count++;
    if (_statusFilter != 'all') count++;
    if (_eventsOff.isNotEmpty) count++;
    return count;
  }

  List<CalendarItem> _items(AppStore store) {
    final range = _visibleRange(store);
    final all = buildCalendarItems(
      range,
      fallbackTasks: store.tasks,
      timezone: store.timezone,
      today: isoDay(store.today),
    );
    return [
      for (final item in all)
        if (_visible(item)) item,
    ];
  }

  /// The server range when it matches the visible window; otherwise a local
  /// shell over the window so Schedule can still be drawn from the in-memory
  /// task list while the calendar endpoint is loading or failing.
  CalendarRange _visibleRange(AppStore store) {
    final (from, to) = _window(store);
    final key = '${isoDay(from)}|${isoDay(to)}';
    final range = _range;
    if (range != null && range.from == isoDay(from) && range.to == isoDay(to) && _rangeKey == key) {
      return range;
    }
    return CalendarRange(from: isoDay(from), to: isoDay(to), timezone: store.timezone);
  }

  bool _visible(CalendarItem item) {
    if (_layersOff.contains(_layerKey(item.layer))) return false;
    if (_catFilter != null && item.categoryId != _catFilter) return false;
    if (item.kind == CalendarItemKind.task) {
      if (_statusFilter == 'open' && item.status != CalendarItemStatus.open) return false;
      if (_statusFilter == 'deferred' && item.status != CalendarItemStatus.deferred) return false;
    }
    if (item.kind == CalendarItemKind.history && _eventsOff.contains(item.activity?.event)) return false;
    return true;
  }

  Map<String, List<CalendarItem>> _byDay(List<CalendarItem> items) {
    final map = <String, List<CalendarItem>>{};
    for (final item in items) {
      map.putIfAbsent(item.date, () => []).add(item);
    }
    return map;
  }

  String _title(AppStore store) {
    switch (_view) {
      case CalendarView.month:
        return '${_monthsFull[_date.month - 1]} ${_date.year}';
      case CalendarView.week:
        final start = _weekStart(_date, store.weekStart);
        final end = addDays(start, 6);
        return start.month == end.month
            ? '${monthShort[start.month - 1]} ${start.day} – ${end.day}'
            : '${monthShort[start.month - 1]} ${start.day} – ${monthShort[end.month - 1]} ${end.day}';
      case CalendarView.day:
      case CalendarView.agenda:
        return '${monthShort[_date.month - 1]} ${_date.day}, ${_date.year}';
    }
  }

  Future<void> _pickDate(AppStore store) async {
    final picked = await showDatePicker(
      context: context,
      initialDate: _date,
      firstDate: DateTime(2000),
      lastDate: DateTime(2100),
    );
    if (picked != null && mounted) _setDate(picked, store);
  }

  Future<void> _refresh(AppStore store) async {
    await store.refresh();
    if (store.loadError) return;
    _lastRevision = store.dataRevision;
    await _load(store);
    if (!mounted) return;
    store.showToast(store.offline ? 'Queued 3 · will sync' : 'Synced just now', warn: store.offline);
  }

  @override
  Widget build(BuildContext context) {
    final store = AppScope.of(context);
    final t = LogTokens.of(context);
    final topInset = MediaQuery.paddingOf(context).top;
    final bottomInset = MediaQuery.paddingOf(context).bottom;
    final items = _items(store);
    final byDay = _byDay(items);
    final todayKey = isoDay(store.today);
    final offLabels = [
      for (final layer in CalendarLayer.values)
        if (_layersOff.contains(_layerKey(layer))) _layerLabel(layer),
    ];

    return Stack(
      children: [
        RefreshIndicator(
          color: t.accent,
          backgroundColor: t.bg2,
          onRefresh: () => _refresh(store),
          child: ListView(
            key: const Key('calendar-scroll'),
            padding: EdgeInsets.only(top: topInset + 16, bottom: 190),
            physics: const AlwaysScrollableScrollPhysics(parent: ClampingScrollPhysics()),
            children: [
              _header(context, store, t),
              if (offLabels.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.fromLTRB(18, 8, 18, 0),
                  child: Wrap(
                    spacing: 6,
                    runSpacing: 6,
                    children: [
                      for (final layer in CalendarLayer.values)
                        if (_layersOff.contains(_layerKey(layer)))
                          LogChip(
                            label: '${_layerLabel(layer)} off',
                            warn: true,
                            onTap: () => _toggleLayer(_layerKey(layer), false, store),
                          ),
                    ],
                  ),
                ),
              if (_error)
                ErrorCard(
                  body: _errorText ?? 'The calendar could not load. Check your connection and try again.',
                  onRetry: _reload,
                  onKeepWorking: () {
                    setState(() => _error = false);
                    store.showToast('Showing what is on this phone', warn: true);
                  },
                ),
              if (_loading && _range == null && !_error)
                const Padding(
                  padding: EdgeInsets.fromLTRB(16, 48, 16, 0),
                  child: Center(child: CircularProgressIndicator(strokeWidth: 2)),
                )
              else
                ..._body(context, store, t, items, byDay, todayKey),
            ],
          ),
        ),
        ..._floatingControls(context, store, bottomInset, navBar: widget.navBarHeight),
      ],
    );
  }

  /// The Today and Add pills, positioned above the measured navigation bar
  /// when the shell provides one (falling back to the safe inset + default bar).
  List<Widget> _floatingControls(
    BuildContext context,
    AppStore store,
    double bottomInset, {
    ValueListenable<double>? navBar,
  }) {
    Widget todayPill() => _date == store.today
        ? const SizedBox.shrink()
        : ConstrainedBox(
            constraints: BoxConstraints(maxWidth: MediaQuery.sizeOf(context).width - 32),
            child: _FloatingPill(
              key: const Key('calendar-today'),
              icon: AppIconName.clock,
              label: 'Today',
              onTap: () => _setDate(store.today, store),
            ),
          );
    Widget addPill() => ConstrainedBox(
          constraints: BoxConstraints(maxWidth: MediaQuery.sizeOf(context).width - 32),
          child: _FloatingPill(
            key: const Key('calendar-add'),
            icon: AppIconName.plus,
            label: 'Add · ${fmtDay(_date)}',
            accent: true,
            onTap: () => showComposer(context, date: _date),
          ),
        );

    Widget positioned(double bottom, {required bool left, required Widget child}) => left
        ? Positioned(left: 16, bottom: bottom, child: child)
        : Positioned(right: 16, bottom: bottom, child: child);

    if (navBar == null) {
      final bottom = _floatingControlsClearance + bottomInset;
      return [
        positioned(bottom, left: true, child: todayPill()),
        positioned(bottom, left: false, child: addPill()),
      ];
    }
    return [
      ValueListenableBuilder<double>(
        valueListenable: navBar,
        builder: (_, barHeight, _) => positioned(barHeight + 10, left: true, child: todayPill()),
      ),
      ValueListenableBuilder<double>(
        valueListenable: navBar,
        builder: (_, barHeight, _) => positioned(barHeight + 10, left: false, child: addPill()),
      ),
    ];
  }

  Widget _header(BuildContext context, AppStore store, LogTokens t) {
    final changed = _changedFilterCount;
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 16),
      child: Column(
        children: [
          Row(
            children: [
              Semantics(
                button: true,
                label: 'Open menu',
                child: GestureDetector(
                  key: const Key('calendar-menu'),
                  behavior: HitTestBehavior.opaque,
                  onTap: widget.onOpenMenu,
                  child: SizedBox(
                    width: 38,
                    height: 38,
                    child: Center(child: AppIcon(AppIconName.menu, size: 17, color: t.dim, strokeWidth: 2)),
                  ),
                ),
              ),
              const SizedBox(width: 4),
              Expanded(
                child: GestureDetector(
                  key: const Key('calendar-title'),
                  behavior: HitTestBehavior.opaque,
                  onTap: () => _pickDate(store),
                  child: Row(
                    children: [
                      Flexible(
                        child: Text(
                          _title(store),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: logText(size: 20, weight: 600, color: t.text, letterSpacing: -.2),
                        ),
                      ),
                      const SizedBox(width: 4),
                      AppIcon(AppIconName.chevronDown, size: 15, color: t.faint, strokeWidth: 2),
                    ],
                  ),
                ),
              ),
              Semantics(
                button: true,
                label: 'Search',
                child: GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onTap: widget.onSearch,
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 8),
                    child: AppIcon(AppIconName.search, size: 19, color: t.dim, strokeWidth: 1.8),
                  ),
                ),
              ),
              Semantics(
                button: true,
                label: changed == 0 ? 'Filters' : 'Filters, $changed changed',
                child: GestureDetector(
                  key: const Key('calendar-filters'),
                  behavior: HitTestBehavior.opaque,
                  onTap: () => _openFilters(store),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 8),
                    child: Row(
                      children: [
                        AppIcon(AppIconName.layers, size: 19, color: changed > 0 ? t.accent : t.dim, strokeWidth: 1.8),
                        if (changed > 0) ...[
                          const SizedBox(width: 3),
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
                            decoration: BoxDecoration(color: t.accent, borderRadius: BorderRadius.circular(8)),
                            child: Text('$changed', style: logText(size: 10, weight: 700, color: t.accentInk)),
                          ),
                        ],
                      ],
                    ),
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              _ArrowButton(
                key: const Key('calendar-prev'),
                icon: AppIconName.chevronRight,
                flipped: true,
                label: 'Previous',
                onTap: () => _shiftPeriod(-1, store),
              ),
              Expanded(
                child: MiniSeg<CalendarView>(
                  options: const [
                    (CalendarView.agenda, 'Agenda'),
                    (CalendarView.day, 'Day'),
                    (CalendarView.week, 'Week'),
                    (CalendarView.month, 'Month'),
                  ],
                  value: _view,
                  scroll: false,
                  onChanged: (view) => _setView(view, store),
                ),
              ),
              _ArrowButton(
                key: const Key('calendar-next'),
                icon: AppIconName.chevronRight,
                label: 'Next',
                onTap: () => _shiftPeriod(1, store),
              ),
            ],
          ),
        ],
      ),
    );
  }

  List<Widget> _body(
    BuildContext context,
    AppStore store,
    LogTokens t,
    List<CalendarItem> items,
    Map<String, List<CalendarItem>> byDay,
    String todayKey,
  ) {
    switch (_view) {
      case CalendarView.agenda:
        return _agenda(context, store, t, byDay, todayKey);
      case CalendarView.day:
        return _day(context, store, t, byDay[isoDay(_date)] ?? const []);
      case CalendarView.week:
        return _week(context, store, t, byDay, todayKey);
      case CalendarView.month:
        final range = _window(store);
        return _month(context, store, t, range.$1, range.$2, byDay, todayKey);
    }
  }

  Widget _emptyDay(DateTime day, String title, String body) => Padding(
        padding: const EdgeInsets.fromLTRB(16, 26, 16, 0),
        child: EmptyState(title: title, body: body, icon: AppIconName.calendar, compact: true),
      );

  List<Widget> _agenda(
    BuildContext context,
    AppStore store,
    LogTokens t,
    Map<String, List<CalendarItem>> byDay,
    String todayKey,
  ) {
    final days = byDay.keys.toList()..sort();
    final out = <Widget>[];
    if (days.isEmpty) {
      out.add(_emptyDay(store.today, 'Nothing on the calendar', 'Forecasts, history and scheduled tasks for this window will appear here.'));
    }
    for (final day in days) {
      final d = DateTime.tryParse(day);
      if (d == null) continue;
      out.add(_dayHeader(context, d, todayKey));
      for (final item in byDay[day]!) {
        out.add(_itemBlock(context, store, item));
      }
    }
    out.add(Padding(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
      child: Row(
        children: [
          Expanded(
            child: TextButton(
              onPressed: () => _setDate(addDays(_date, -30), store),
              child: Text('Load earlier', style: logText(size: 12.5, color: t.dim)),
            ),
          ),
          Expanded(
            child: TextButton(
              onPressed: () => _setDate(addDays(_date, 30), store),
              child: Text('Load later', style: logText(size: 12.5, color: t.dim)),
            ),
          ),
        ],
      ),
    ));
    return out;
  }

  Widget _dayHeader(BuildContext context, DateTime day, String todayKey) {
    final t = LogTokens.of(context);
    final isToday = isoDay(day) == todayKey;
    return Padding(
      padding: const EdgeInsets.fromLTRB(18, 18, 18, 6),
      child: Row(
        children: [
          Flexible(
            child: Text(
              '${dowName(day).substring(0, 3).toUpperCase()} · ${fmtDay(day).toUpperCase()}',
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: logText(size: 10.5, mono: true, letterSpacing: 1.1, color: isToday ? t.accent : t.faint),
            ),
          ),
          if (isToday) ...[
            const SizedBox(width: 6),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
              decoration: BoxDecoration(color: t.accentWash, borderRadius: BorderRadius.circular(8)),
              child: Text('TODAY', style: logText(size: 9, mono: true, color: t.accent, letterSpacing: .8)),
            ),
          ],
        ],
      ),
    );
  }

  Widget _itemBlock(BuildContext context, AppStore store, CalendarItem item) {
    switch (item.kind) {
      case CalendarItemKind.task:
        final deferredFrom = deferredFromDate(item.task);
        return Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (item.status == CalendarItemStatus.deferred && deferredFrom != null && deferredFrom != item.date)
                Padding(
                  padding: const EdgeInsets.only(left: 4, bottom: 4),
                  child: Text(
                    'deferred from ${fmtDay(DateTime.parse(deferredFrom))}',
                    style: logText(size: 11, color: LogTokens.of(context).faint),
                  ),
                ),
              TaskRow(
                key: ValueKey(item.key),
                task: item.task,
                today: store.today,
                style: store.style,
                categories: store.cats,
                onRecord: () => store.complete(item.task.id),
                onDefer: () => showDeferSheet(context, item.task),
                onOpen: () => showTaskSheet(context, task: item.task),
                onMenu: () => showRowActions(context, item.task),
              ),
            ],
          ),
        );
      case CalendarItemKind.history:
        return Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
          child: _HistoryRow(
            item: item,
            timeFormat: store.timeFormat,
            onTap: () => showTaskSheet(context, task: item.task),
          ),
        );
      case CalendarItemKind.projection:
        return Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
          child: _ForecastRow(
            item: item,
            timeFormat: store.timeFormat,
            onTap: () => _showForecast(context, store, item),
          ),
        );
    }
  }

  List<Widget> _day(BuildContext context, AppStore store, LogTokens t, List<CalendarItem> items) {
    if (items.isEmpty) {
      return [
        _emptyDay(_date, 'Nothing on ${fmtDay(_date)}', 'Add a task for this day, or move to another date.'),
      ];
    }
    final anyTime = items.where((i) => i.time == null).toList();
    final timed = items.where((i) => i.time != null).toList()
      ..sort((a, b) => (a.time ?? '').compareTo(b.time ?? ''));
    return [
      _dayHeader(context, _date, isoDay(store.today)),
      if (anyTime.isNotEmpty) ...[
        _sectionLabel(t, 'Any time'),
        for (final item in anyTime) _itemBlock(context, store, item),
      ],
      if (timed.isNotEmpty) ...[
        _sectionLabel(t, 'Timeline'),
        for (final item in timed) _itemBlock(context, store, item),
      ],
    ];
  }

  Widget _sectionLabel(LogTokens t, String text) => Padding(
        padding: const EdgeInsets.fromLTRB(20, 6, 20, 6),
        child: Text(text.toUpperCase(), style: logText(size: 10.5, mono: true, letterSpacing: 1.1, color: t.faint)),
      );

  List<Widget> _week(
    BuildContext context,
    AppStore store,
    LogTokens t,
    Map<String, List<CalendarItem>> byDay,
    String todayKey,
  ) {
    final start = _weekStart(_date, store.weekStart);
    final out = <Widget>[];
    out.add(GestureDetector(
      behavior: HitTestBehavior.opaque,
      onHorizontalDragEnd: (d) {
        final v = d.primaryVelocity ?? 0;
        if (v < -200) _shiftPeriod(1, store);
        if (v > 200) _shiftPeriod(-1, store);
      },
      child: Column(
        children: [
          for (var i = 0; i < 7; i++)
            _weekDayRow(context, store, addDays(start, i), byDay[isoDay(addDays(start, i))] ?? const [], todayKey),
        ],
      ),
    ));
    return out;
  }

  Widget _weekDayRow(
    BuildContext context,
    AppStore store,
    DateTime day,
    List<CalendarItem> dayItems,
    String todayKey,
  ) {
    final t = LogTokens.of(context);
    final key = isoDay(day);
    final expanded = _expandedDay == key;
    final selected = dateOnly(day) == _date;
    final shown = expanded ? dayItems : dayItems.take(3).toList();
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 6, 16, 0),
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: () {
          setState(() => _expandedDay = expanded ? null : key);
        },
        child: Container(
          padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(LogRadius.m),
            border: Border.all(color: selected ? t.accent : t.line, width: selected ? 1.4 : 1),
            color: selected ? t.accentWash.withValues(alpha: .35) : Colors.transparent,
          ),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              SizedBox(
                width: 40,
                child: Column(
                  children: [
                    Text(
                      dowName(day).substring(0, 3).toUpperCase(),
                      style: logText(size: 9.5, mono: true, letterSpacing: .8, color: key == todayKey ? t.accent : t.faint),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      '${day.day}',
                      style: logText(
                        size: 17,
                        weight: 600,
                        color: key == todayKey ? t.accent : t.text,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: dayItems.isEmpty
                    ? Padding(
                        padding: const EdgeInsets.only(top: 4),
                        child: Text('—', style: logText(size: 12, color: t.faint)),
                      )
                    : Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          for (final item in shown)
                            Padding(
                              padding: const EdgeInsets.only(bottom: 3),
                              child: Row(
                                children: [
                                  Container(
                                    width: 6,
                                    height: 6,
                                    decoration: BoxDecoration(
                                      shape: BoxShape.circle,
                                      color: item.kind == CalendarItemKind.history
                                          ? t.dim
                                          : item.kind == CalendarItemKind.projection
                                              ? t.faint
                                              : (store.catOf(item.categoryId)?.color ?? t.accent),
                                    ),
                                  ),
                                  const SizedBox(width: 6),
                                  if (item.time != null)
                                    Padding(
                                      padding: const EdgeInsets.only(right: 5),
                                      child: Text(
                                        _fmtTime(item.time!, store.timeFormat),
                                        style: logText(size: 11, mono: true, color: t.faint),
                                      ),
                                    ),
                                  Expanded(
                                    child: Text(
                                      item.title,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: logText(
                                        size: 13,
                                        color: item.kind == CalendarItemKind.projection ? t.dim : t.text,
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          if (!expanded && dayItems.length > 3)
                            Text('+${dayItems.length - 3} more', style: logText(size: 11.5, color: t.accent)),
                        ],
                      ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  List<Widget> _month(
    BuildContext context,
    AppStore store,
    LogTokens t,
    DateTime start,
    DateTime end,
    Map<String, List<CalendarItem>> byDay,
    String todayKey,
  ) {
    final cells = <DateTime>[];
    for (var d = start; !d.isAfter(end); d = addDays(d, 1)) {
      cells.add(d);
    }
    final labels = [for (var i = 0; i < 7; i++) _weekdayLetter(addDays(start, i))];
    final selectedKey = isoDay(_date);
    final selectedItems = byDay[selectedKey] ?? const <CalendarItem>[];

    final grid = GestureDetector(
      behavior: HitTestBehavior.opaque,
      onHorizontalDragEnd: (d) {
        final v = d.primaryVelocity ?? 0;
        if (v < -200) _shiftPeriod(1, store);
        if (v > 200) _shiftPeriod(-1, store);
      },
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 12),
        child: Column(
          children: [
            Row(
              children: [
                for (var i = 0; i < labels.length; i++)
                  Expanded(
                    child: Center(
                      child: Text(
                        labels[i],
                        key: Key('cal-dow-$i'),
                        style: logText(size: 10.5, mono: true, color: t.faint),
                      ),
                    ),
                  ),
              ],
            ),
            const SizedBox(height: 6),
            for (var r = 0; r < cells.length ~/ 7; r++)
              Row(
                children: [
                  for (var c = 0; c < 7; c++)
                    Expanded(
                      child: _monthCell(
                        context,
                        store,
                        cells[r * 7 + c],
                        byDay[isoDay(cells[r * 7 + c])] ?? const [],
                        todayKey,
                        selectedKey,
                      ),
                    ),
                ],
              ),
          ],
        ),
      ),
    );

    return [
      grid,
      const SizedBox(height: 8),
      _dayHeader(context, _date, todayKey),
      if (selectedItems.isEmpty)
        Padding(
          padding: const EdgeInsets.fromLTRB(20, 8, 20, 0),
          child: Text('Nothing on this day.', style: logText(size: 13, color: t.dim)),
        )
      else
        for (final item in selectedItems) _itemBlock(context, store, item),
    ];
  }

  Widget _monthCell(
    BuildContext context,
    AppStore store,
    DateTime day,
    List<CalendarItem> items,
    String todayKey,
    String selectedKey,
  ) {
    final t = LogTokens.of(context);
    final key = isoDay(day);
    final inMonth = day.month == _date.month;
    final isToday = key == todayKey;
    final selected = key == selectedKey;
    final schedule = items.where((i) => i.layer == CalendarLayer.schedule).length;
    final history = items.any((i) => i.layer == CalendarLayer.history);
    final forecast = items.any((i) => i.layer == CalendarLayer.forecast && !_isDailyForecast(i));
    return Semantics(
      button: true,
      selected: selected,
      label: '${dowName(day)}, ${monthShort[day.month - 1]} ${day.day}: '
          '$schedule scheduled, ${history ? 'history' : 'no history'}, ${forecast ? 'forecast' : 'no forecast'}',
      child: GestureDetector(
        key: Key('cal-day-$key'),
        behavior: HitTestBehavior.opaque,
        onTap: () => _setDate(day, store),
        child: Container(
          constraints: const BoxConstraints(minHeight: 46),
          margin: const EdgeInsets.all(1.5),
          decoration: BoxDecoration(
            color: selected ? t.accentWash : Colors.transparent,
            borderRadius: BorderRadius.circular(10),
            border: selected ? Border.all(color: t.accent, width: 1.2) : null,
          ),
          padding: const EdgeInsets.symmetric(vertical: 3),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Text(
                '${day.day}',
                style: logText(
                  size: 13,
                  weight: selected || isToday ? 700 : 400,
                  color: !inMonth ? t.faint.withValues(alpha: .5) : (isToday ? t.accent : t.text),
                ),
              ),
              const SizedBox(height: 2),
              Row(
                mainAxisSize: MainAxisSize.min,
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                    if (schedule > 0)
                      Text(
                        '$schedule',
                        style: logText(size: 8.5, mono: true, color: t.dim, height: 1),
                      ),
                    if (history)
                      Container(
                        margin: const EdgeInsets.only(left: 2),
                        width: 8,
                        height: 2,
                        decoration: BoxDecoration(color: t.dim, borderRadius: BorderRadius.circular(1)),
                      ),
                    if (forecast)
                      Container(
                        margin: const EdgeInsets.only(left: 2),
                        width: 6,
                        height: 6,
                        decoration: BoxDecoration(
                          shape: BoxShape.circle,
                          border: Border.all(color: t.dim, width: 1.1),
                        ),
                      ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }

  bool _isDailyForecast(CalendarItem item) => item.series?.recurrence.label == 'daily';

  Future<void> _showForecast(BuildContext context, AppStore store, CalendarItem item) async {
    await showLogSheet(context, (ctx) => _ForecastSheet(item: item, store: store, timeFormat: store.timeFormat));
  }

  Future<void> _openFilters(AppStore store) async {
    await showLogSheet(context, (ctx) => _FilterSheet(
          layersOff: {..._layersOff},
          catFilter: _catFilter,
          statusFilter: _statusFilter,
          eventsOff: {..._eventsOff},
          store: store,
          onChanged: (layersOff, cat, status, eventsOff) {
            setState(() {
              _layersOff
                ..clear()
                ..addAll(layersOff);
              _catFilter = cat;
              _statusFilter = status;
              _eventsOff
                ..clear()
                ..addAll(eventsOff);
            });
            final total = _layersOff.length + (_catFilter != null ? 1 : 0) + (_statusFilter != 'all' ? 1 : 0) + (_eventsOff.isNotEmpty ? 1 : 0);
            if (total == 0) {
              for (final layer in const ['schedule', 'history', 'forecast']) {
                store.setCalendarLayerOff(layer, false);
              }
            } else {
              for (final layer in const ['schedule', 'history', 'forecast']) {
                store.setCalendarLayerOff(layer, _layersOff.contains(layer));
              }
            }
          },
        ));
  }
}

String _fmtTime(String time, String format) {
  if (format != '12-hour') return time;
  final parts = time.split(':');
  if (parts.length != 2) return time;
  var h = int.tryParse(parts[0]) ?? 0;
  final suffix = h >= 12 ? 'PM' : 'AM';
  h = h % 12;
  if (h == 0) h = 12;
  return '$h:${parts[1]} $suffix';
}

/// Distance from the screen bottom (before the safe-area inset) to the floating
/// controls: clears the tab bar's own padding, pill height and edge gap.
const double _floatingControlsClearance = 106;

const _monthsFull = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

class _ArrowButton extends StatelessWidget {
  const _ArrowButton({super.key, required this.icon, required this.onTap, required this.label, this.flipped = false});

  final AppIconName icon;
  final VoidCallback onTap;
  final String label;
  final bool flipped;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    return Semantics(
      button: true,
      label: label,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: SizedBox(
          width: 38,
          height: 38,
          child: Center(
            child: Transform.flip(
              flipX: flipped,
              child: AppIcon(icon, size: 16, color: t.dim, strokeWidth: 2),
            ),
          ),
        ),
      ),
    );
  }
}

class _FloatingPill extends StatelessWidget {
  const _FloatingPill({
    super.key,
    required this.icon,
    required this.label,
    required this.onTap,
    this.accent = false,
  });

  final AppIconName icon;
  final String label;
  final VoidCallback onTap;
  final bool accent;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    return Semantics(
      button: true,
      label: label,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
          decoration: BoxDecoration(
            color: accent ? t.accent : t.bg2,
            borderRadius: BorderRadius.circular(22),
            border: Border.all(color: accent ? t.accent : t.line),
            boxShadow: t.shadow,
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              AppIcon(icon, size: 15, color: accent ? t.accentInk : t.text, strokeWidth: 2),
              const SizedBox(width: 6),
              Flexible(
                child: Text(
                  label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: logText(size: 12.5, weight: 600, color: accent ? t.accentInk : t.text),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _HistoryRow extends StatelessWidget {
  const _HistoryRow({required this.item, required this.timeFormat, required this.onTap});

  final CalendarItem item;
  final String timeFormat;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    final event = item.activity?.event ?? '';
    final (label, color) = switch (event) {
      'completed' => ('Completed', t.ok),
      'abandoned' => ('Abandoned', t.danger),
      'deferred' => ('Deferred', t.warn),
      'skipped' => ('Skipped', t.faint),
      'reopened' => ('Reopened', t.info),
      _ => (event, t.dim),
    };
    return Semantics(
      button: true,
      label: '$label: ${item.title}',
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          decoration: BoxDecoration(
            border: Border(left: BorderSide(color: color, width: 2.5)),
            color: t.bg2.withValues(alpha: .55),
            borderRadius: BorderRadius.circular(LogRadius.s),
          ),
          child: Row(
            children: [
              Container(
                width: 7,
                height: 7,
                decoration: BoxDecoration(color: color, shape: BoxShape.circle),
              ),
              const SizedBox(width: 9),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(item.title, maxLines: 1, overflow: TextOverflow.ellipsis, style: logText(size: 13.5, color: t.text)),
                    Text(
                      item.time == null ? label : '$label · ${_fmtTime(item.time!, timeFormat)}',
                      style: logText(size: 11, color: t.dim),
                    ),
                  ],
                ),
              ),
              AppIcon(AppIconName.chevronRight, size: 14, color: t.faint, strokeWidth: 1.8),
            ],
          ),
        ),
      ),
    );
  }
}

class _ForecastRow extends StatelessWidget {
  const _ForecastRow({required this.item, required this.timeFormat, required this.onTap});

  final CalendarItem item;
  final String timeFormat;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    final caption = item.provisional ? 'Forecast · estimate' : 'Forecast';
    return Semantics(
      button: true,
      label: 'Forecast: ${item.title}',
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: CustomPaint(
          painter: _DashedRRectPainter(color: t.line2, radius: LogRadius.m),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
            child: Row(
              children: [
                AppIcon(AppIconName.repeat, size: 15, color: t.faint, strokeWidth: 1.8),
                const SizedBox(width: 9),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(item.title, maxLines: 1, overflow: TextOverflow.ellipsis, style: logText(size: 13.5, color: t.dim)),
                      Text(
                        item.time == null ? caption : '$caption · ${_fmtTime(item.time!, timeFormat)}',
                        style: logText(size: 11, color: t.faint),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _DashedRRectPainter extends CustomPainter {
  _DashedRRectPainter({required this.color, required this.radius});

  final Color color;
  final double radius;

  @override
  void paint(Canvas canvas, Size size) {
    final path = Path()
      ..addRRect(RRect.fromRectAndRadius(Offset.zero & size, Radius.circular(radius)));
    final paint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.1
      ..color = color;
    for (final metric in path.computeMetrics()) {
      var distance = 0.0;
      while (distance < metric.length) {
        canvas.drawPath(metric.extractPath(distance, distance + 4), paint);
        distance += 8;
      }
    }
  }

  @override
  bool shouldRepaint(_DashedRRectPainter old) => old.color != color;
}

class _ForecastSheet extends StatelessWidget {
  const _ForecastSheet({required this.item, required this.store, required this.timeFormat});

  final CalendarItem item;
  final AppStore store;
  final String timeFormat;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    final day = DateTime.tryParse(item.date);
    final when = day == null
        ? item.date
        : '${dowName(day)}, ${fmtDay(day)}${item.time == null ? '' : ' · ${_fmtTime(item.time!, timeFormat)}'}';
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        const Gripper(),
        SheetHead(label: 'Forecast', onClose: () => Navigator.of(context).pop()),
        Padding(
          padding: const EdgeInsets.fromLTRB(18, 0, 18, 18),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(item.title, style: logText(size: 19, weight: 600, color: t.text, letterSpacing: -.2)),
              const SizedBox(height: 6),
              Text(when, style: logText(size: 12.5, mono: true, color: t.dim)),
              const SizedBox(height: 14),
              Text(
                item.provisional
                    ? 'Not a task yet. This date is an estimate: a completion-anchored repeat starts again from the day you record this one.'
                    : 'Not a task yet. This is the next date this repeat will land on.',
                style: logText(size: 13, color: t.dim, height: 1.45),
              ),
              const SizedBox(height: 18),
              LogButton(
                'Open current task',
                kind: LogButtonKind.secondary,
                expand: true,
                onTap: () {
                  Navigator.of(context).pop();
                  showTaskSheet(context, task: item.task);
                },
              ),
            ],
          ),
        ),
      ],
    );
  }
}

class _FilterSheet extends StatefulWidget {
  const _FilterSheet({
    required this.layersOff,
    required this.catFilter,
    required this.statusFilter,
    required this.eventsOff,
    required this.store,
    required this.onChanged,
  });

  final Set<String> layersOff;
  final int? catFilter;
  final String statusFilter;
  final Set<String> eventsOff;
  final AppStore store;
  final void Function(Set<String> layersOff, int? cat, String status, Set<String> eventsOff) onChanged;

  @override
  State<_FilterSheet> createState() => _FilterSheetState();
}

class _FilterSheetState extends State<_FilterSheet> {
  late final Set<String> _layersOff = {...widget.layersOff};
  late int? _cat = widget.catFilter;
  late String _status = widget.statusFilter;
  late final Set<String> _eventsOff = {...widget.eventsOff};

  void _emit() => widget.onChanged({..._layersOff}, _cat, _status, {..._eventsOff});

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    final cats = widget.store.cats.where((c) => !c.archived).toList();
    final changed = _layersOff.isNotEmpty || _cat != null || _status != 'all' || _eventsOff.isNotEmpty;
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        const Gripper(),
        SheetHead(label: 'Calendar layers', onClose: () => Navigator.of(context).pop()),
        Flexible(
          child: SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(18, 0, 18, 16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                _filterLabel(t, 'Layers'),
                for (final layer in CalendarLayer.values)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: Row(
                      children: [
                        Expanded(child: Text(_layerLabel(layer), style: logText(size: 14, color: t.text))),
                        LogSwitch(
                          value: !_layersOff.contains(_layerKey(layer)),
                          onChanged: (on) {
                            setState(() {
                              if (on) {
                                _layersOff.remove(_layerKey(layer));
                              } else {
                                _layersOff.add(_layerKey(layer));
                              }
                            });
                            _emit();
                          },
                        ),
                      ],
                    ),
                  ),
                const SizedBox(height: 8),
                _filterLabel(t, 'Schedule'),
                MiniSeg<String>(
                  options: const [('all', 'All'), ('open', 'Open'), ('deferred', 'Deferred')],
                  value: _status,
                  scroll: false,
                  onChanged: (value) {
                    setState(() => _status = value);
                    _emit();
                  },
                ),
                const SizedBox(height: 14),
                _filterLabel(t, 'History'),
                Wrap(
                  spacing: 6,
                  runSpacing: 6,
                  children: [
                    for (final event in _historyEvents)
                      LogChip(
                        label: event[0].toUpperCase() + event.substring(1),
                        selected: !_eventsOff.contains(event),
                        onTap: () {
                          setState(() {
                            if (!_eventsOff.remove(event)) _eventsOff.add(event);
                          });
                          _emit();
                        },
                      ),
                  ],
                ),
                const SizedBox(height: 14),
                _filterLabel(t, 'Category'),
                Wrap(
                  spacing: 6,
                  runSpacing: 6,
                  children: [
                    LogChip(
                      label: 'All',
                      selected: _cat == null,
                      onTap: () {
                        setState(() => _cat = null);
                        _emit();
                      },
                    ),
                    for (final cat in cats)
                      LogChip(
                        label: cat.name,
                        dot: cat.color,
                        selected: _cat == cat.id,
                        onTap: () {
                          setState(() => _cat = _cat == cat.id ? null : cat.id);
                          _emit();
                        },
                      ),
                  ],
                ),
              ],
            ),
          ),
        ),
        Container(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
          decoration: BoxDecoration(
            color: t.bg2,
            border: Border(top: BorderSide(color: t.line)),
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (changed) ...[
                LogButton(
                  'Reset filters',
                  key: const Key('filters-reset'),
                  kind: LogButtonKind.secondary,
                  expand: true,
                  onTap: () {
                    setState(() {
                      _layersOff.clear();
                      _cat = null;
                      _status = 'all';
                      _eventsOff.clear();
                    });
                    _emit();
                  },
                ),
                const SizedBox(height: 8),
              ],
              LogButton(
                'Done',
                key: const Key('filters-done'),
                kind: LogButtonKind.primary,
                expand: true,
                onTap: () => Navigator.of(context).pop(),
              ),
            ],
          ),
        ),
      ],
    );
  }

  Widget _filterLabel(LogTokens t, String text) => Padding(
        padding: const EdgeInsets.only(bottom: 6, top: 4),
        child: Text(text.toUpperCase(), style: logText(size: 10.5, mono: true, letterSpacing: 1.1, color: t.faint)),
      );
}
