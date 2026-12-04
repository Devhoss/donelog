import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../theme/tokens.dart';
import '../util/dates.dart';
import 'capture_parse.dart';
import 'demo_data.dart';
import 'models.dart';

class ToastMessage {
  ToastMessage({required this.id, required this.text, this.warn = false, this.undo});

  final int id;
  final String text;
  final bool warn;
  final VoidCallback? undo;
}

/// One row group on Today: Overdue, Today, Coming up or No date.
class TaskGroup {
  const TaskGroup(this.label, this.items, {this.over = false, this.progress});

  final String label;
  final List<Task> items;
  final bool over;

  /// Done-of-total for the Today group's gradient rule.
  final ({int done, int total})? progress;
}

/// The whole demo engine, ported from the prototype's `STATE` + render
/// functions into one observable store. Screens read it; widgets call it.
class AppStore extends ChangeNotifier {
  AppStore({DateTime? today}) : today = dateOnly(today ?? demoToday) {
    cats = demoCategories();
    tasks = demoTasks(this.today);
    ledger = demoLedger(this.today);
    activity = demoActivity(this.today);
    syncedAt = timeOf(DateTime.now());
  }

  final DateTime today;

  LogThemeName theme = LogThemeName.ink;
  LogAccent accent = LogAccent.blue;
  TaskStyle style = TaskStyle.wash;

  bool offline = false;
  bool loadError = false;
  bool emptyToday = false;

  Scope scope = Scope.due;
  SortMode sort = SortMode.due;
  int? catFilter;
  SavedView? view;
  DateTime? day;

  LedgerKind ledgerKind = LedgerKind.done;
  String? ledgerMonth;

  ReviewRange range = ReviewRange.month;
  String? selMonth;

  /// 0 Today · 1 Ledger · 2 Review · 3 Settings. The shell renders from this so
  /// a sheet can send you to another tab (Review's month → Ledger).
  int tabIndex = 0;

  bool reminders = true;
  bool digest = true;
  String timeFormat = '24-hour';
  String weekStart = 'Monday';
  int? defaultCat;
  bool telegramConnected = false;
  int queued = 0;
  late String syncedAt;

  late List<Category> cats;
  late List<Task> tasks;
  late List<LedgerEntry> ledger;
  late Map<int, List<ActivityEvent>> activity;
  int _nextId = 100;

  final List<ToastMessage> toasts = [];
  int _toastId = 0;
  final Map<int, Timer> _toastTimers = {};

  // ---------------------------------------------------------------- lookup

  Category? catOf(int? id) {
    if (id == null) return null;
    for (final c in cats) {
      if (c.id == id) return c;
    }
    return null;
  }

  Task? taskOf(int id) {
    for (final t in tasks) {
      if (t.id == id) return t;
    }
    return null;
  }

  List<Task> get openTasks => tasks.where((t) => t.isOpen).toList();

  int get todayDone => ledger
      .where((r) => r.status == RecordStatus.done && r.at.year == today.year && r.at.month == today.month && r.at.day == today.day)
      .length;

  int get todayOwed => emptyToday ? 0 : tasks.where((t) => t.status == TaskStatus.open && t.due != null && dateOnly(t.due!).isBefore(today)).length;

  int get openCount => emptyToday ? 0 : openTasks.length;

  List<LedgerEntry> recordedOn(DateTime d) => ledger
      .where((r) =>
          r.status == RecordStatus.done &&
          r.at.year == d.year &&
          r.at.month == d.month &&
          r.at.day == d.day)
      .toList();

  Map<SavedView, int> viewCounts() {
    final open = emptyToday ? <Task>[] : openTasks;
    return {
      for (final v in SavedView.values) v: open.where((t) => _matchesView(t, v)).length,
    };
  }

  Map<Scope, int> scopeCounts() {
    if (emptyToday) return {for (final s in Scope.values) s: 0};
    return {
      for (final s in Scope.values) s: openTasks.where((t) => _matchesScope(t, s)).length,
    };
  }

  bool _matchesScope(Task t, Scope s) => switch (s) {
        Scope.due => t.due != null && !dateOnly(t.due!).isAfter(today),
        Scope.upcoming => t.due != null && dateOnly(t.due!).isAfter(today),
        Scope.someday => t.due == null,
      };

  bool _matchesView(Task t, SavedView v) {
    final due = t.due == null ? null : dateOnly(t.due!);
    return switch (v) {
      SavedView.next7 => due != null && !due.isBefore(today) && due.isBefore(addDays(today, 8)),
      SavedView.allOpen => true,
      SavedView.recurring => t.rec != Recurrence.none,
      SavedView.deferred => t.status == TaskStatus.deferred,
      SavedView.flagged => t.flag,
    };
  }

  /// Today's list after scope / saved view / category / sort.
  List<Task> scopedTasks() {
    if (emptyToday) return [];
    var list = openTasks;
    if (day != null) {
      list = list.where((t) => t.due != null && dateOnly(t.due!) == dateOnly(day!)).toList();
    } else if (view != null) {
      list = list.where((t) => _matchesView(t, view!)).toList();
    } else {
      list = list.where((t) => _matchesScope(t, scope)).toList();
    }
    if (catFilter != null) {
      list = list.where((t) => t.cat == catFilter).toList();
    }
    switch (sort) {
      case SortMode.due:
        list.sort((a, b) {
          final fa = a.flag ? 0 : 1;
          final fb = b.flag ? 0 : 1;
          if (fa != fb) return fa - fb;
          final da = a.due == null ? '9999' : isoDay(a.due!);
          final db = b.due == null ? '9999' : isoDay(b.due!);
          final byDate = da.compareTo(db);
          if (byDate != 0) return byDate;
          return (a.time.isEmpty ? '99:99' : a.time).compareTo(b.time.isEmpty ? '99:99' : b.time);
        });
      case SortMode.newest:
        list.sort((a, b) => b.id.compareTo(a.id));
    }
    return list;
  }

  List<TaskGroup> groupsFor(List<Task> list) {
    if (list.isEmpty) return [];
    final over = <Task>[];
    final due = <Task>[];
    final later = <Task>[];
    final none = <Task>[];
    for (final t in list) {
      if (t.due == null) {
        none.add(t);
      } else if (dateOnly(t.due!).isBefore(today)) {
        over.add(t);
      } else if (dateOnly(t.due!) == today) {
        due.add(t);
      } else {
        later.add(t);
      }
    }
    final groups = <TaskGroup>[];
    if (over.isNotEmpty) groups.add(TaskGroup('Overdue', over, over: true));
    if (due.isNotEmpty) {
      final done = todayDone;
      final total = done + due.length;
      groups.add(TaskGroup(
        'Today',
        due,
        progress: (done: done, total: total),
      ));
    }
    if (later.isNotEmpty) groups.add(TaskGroup('Coming up', later));
    if (none.isNotEmpty) groups.add(TaskGroup('No date', none));
    return groups;
  }

  /// True when the due list is clear but something was recorded today, which is
  /// when the prototype shows its "All recorded" line.
  bool get allRecorded => !emptyToday && view == null && catFilter == null && day == null && scope == Scope.due && todayOwed == 0 && scopedTasks().isEmpty && todayDone > 0;

  // --------------------------------------------------------------- actions

  String _now() => timeOf(DateTime.now());

  DateTime _atNow() {
    final n = DateTime.now();
    return DateTime(today.year, today.month, today.day, n.hour, n.minute);
  }

  void _logActivity(int id, ActivityEvent event) {
    (activity[id] ??= []).add(event);
  }

  void complete(int id) {
    final task = taskOf(id);
    if (task == null) return;
    final snapshot = Task(
      id: task.id,
      title: task.title,
      status: task.status,
      cat: task.cat,
      flag: task.flag,
      due: task.due,
      time: task.time,
      remind: task.remind,
      rec: task.rec,
      deferred: task.deferred,
      created: task.created,
      notes: task.notes,
      location: task.location,
    );
    final entry = LedgerEntry(
      id: _nextId++,
      title: task.title,
      status: RecordStatus.done,
      at: _atNow(),
      cat: task.cat,
      rec: task.rec,
    );
    tasks.removeWhere((t) => t.id == id);
    ledger.insert(0, entry);
    _logActivity(id, ActivityEvent('completed', '${fmtDay(today)} · ${_now()}'));
    showToast(
      offline ? 'Queued · record will sync' : 'Recorded · the ledger keeps it',
      warn: offline,
      undo: () {
        ledger.removeWhere((r) => r.id == entry.id);
        tasks.add(snapshot);
        notifyListeners();
      },
    );
    if (offline) queued++;
    notifyListeners();
  }

  void defer(int id, DateTime until) {
    final task = taskOf(id);
    if (task == null) return;
    final prevStatus = task.status;
    final prevDeferred = task.deferred;
    final prevDue = task.due;
    task
      ..status = TaskStatus.deferred
      ..deferred = until
      ..due = until;
    _logActivity(id, ActivityEvent('deferred', 'just now', note: '→ ${fmtDay(until)}'));
    showToast('Deferred → ${fmtDay(until)}', undo: () {
      task
        ..status = prevStatus
        ..deferred = prevDeferred
        ..due = prevDue;
      activity[id]?.removeLast();
      notifyListeners();
    });
    notifyListeners();
  }

  void abandon(int id, String reason, {bool addToLedger = true}) {
    final task = taskOf(id);
    if (task == null) return;
    tasks.removeWhere((t) => t.id == id);
    if (addToLedger) {
      ledger.insert(
        0,
        LedgerEntry(
          id: _nextId++,
          title: task.title,
          status: RecordStatus.abandoned,
          at: _atNow(),
          cat: task.cat,
          rec: task.rec,
          reason: reason,
        ),
      );
    }
    _logActivity(id, ActivityEvent('abandoned', '${fmtDay(today)} · ${_now()}', note: reason));
    showToast('Kept with a reason');
    notifyListeners();
  }

  void reopen(int entryId) {
    final entry = ledger.where((r) => r.id == entryId).firstOrNull;
    if (entry == null) return;
    ledger.removeWhere((r) => r.id == entryId);
    tasks.add(Task(
      id: _nextId++,
      title: entry.title,
      status: TaskStatus.open,
      cat: entry.cat,
      due: today,
      rec: entry.rec,
      created: today,
    ));
    showToast('Reopened · back on today');
    notifyListeners();
  }

  /// Public repaint hook for editors that mutate a task in place.
  void touch() => notifyListeners();

  void selectTab(int index) {
    tabIndex = index.clamp(0, 3);
    notifyListeners();
  }

  void renameTask(Task task, String title) {
    final next = title.trim();
    if (next.isEmpty) return;
    task.title = next;
    notifyListeners();
  }

  void flag(int id) {
    final task = taskOf(id);
    if (task == null) return;
    task.flag = !task.flag;
    _logActivity(id, ActivityEvent(task.flag ? 'flagged' : 'unflagged', 'just now'));
    showToast(task.flag ? 'Flagged' : 'Flag removed');
    notifyListeners();
  }

  void addTask({
    required String title,
    int? cat,
    DateTime? due,
    String time = '',
    bool flag = false,
    bool remind = false,
    Recurrence rec = Recurrence.none,
  }) {
    tasks.add(Task(
      id: _nextId++,
      title: title,
      status: TaskStatus.open,
      cat: cat,
      due: due,
      time: time,
      flag: flag,
      remind: remind,
      rec: rec,
      created: today,
    ));
    showToast(offline ? 'Queued · will sync' : 'Recorded', warn: offline);
    if (offline) queued++;
    notifyListeners();
  }

  /// Build a task from the composer's sentence, mirroring `logComp`.
  void logCapture(String text, {bool forceFlag = false, bool forceRemind = false}) {
    final parsed = parseCapture(text);
    if (parsed.isEmpty) return;
    final category = categoryFor(cats, parsed.categoryName);
    addTask(
      title: parsed.title,
      cat: category?.id,
      due: resolveDate(parsed.dateText, today),
      time: parsed.time,
      flag: parsed.flag || forceFlag,
      remind: parsed.remind || forceRemind,
      rec: Recurrence.fromLabel(parsed.rec),
    );
  }

  void setScope(Scope s) {
    scope = s;
    view = null;
    notifyListeners();
  }

  void setView(SavedView? v) {
    view = v;
    scope = v == null ? Scope.due : scope;
    catFilter = null;
    notifyListeners();
  }

  void setCategoryFilter(int? id) {
    catFilter = id;
    notifyListeners();
  }

  void setSort(SortMode s) {
    sort = s;
    notifyListeners();
  }

  void pickDay(DateTime? d) {
    day = d == today ? null : d;
    notifyListeners();
  }

  /// Drop this phone's copy and re-read the demo dataset. The ledger on the
  /// server is untouched; anything still queued here is discarded.
  void resetLocalData() {
    cats = demoCategories();
    tasks = demoTasks(today);
    ledger = demoLedger(today);
    activity = demoActivity(today);
    queued = 0;
    offline = false;
    emptyToday = false;
    catFilter = null;
    view = null;
    day = null;
    scope = Scope.due;
    notifyListeners();
  }

  void setEmptyToday(bool value) {
    emptyToday = value;
    notifyListeners();
  }

  void setOffline(bool value) {
    offline = value;
    if (!value) {
      queued = 0;
      syncedAt = timeOf(DateTime.now());
    }
    notifyListeners();
  }

  void setLoadError(bool value) {
    loadError = value;
    notifyListeners();
  }

  void retryLoad() {
    loadError = false;
    showToast('Back online');
    notifyListeners();
  }

  void setLedgerKind(LedgerKind kind) {
    ledgerKind = kind;
    notifyListeners();
  }

  void setLedgerMonth(String? month) {
    ledgerMonth = month;
    notifyListeners();
  }

  void openMonthInLedger(String month) {
    ledgerMonth = month;
    ledgerKind = LedgerKind.all;
    selMonth = null;
    notifyListeners();
  }

  void setRange(ReviewRange r) {
    range = r;
    notifyListeners();
  }

  void toggleSelMonth(String month) {
    selMonth = selMonth == month ? null : month;
    notifyListeners();
  }

  void setTheme(LogThemeName t) {
    theme = t;
    showToast('Theme · ${switch (t) { LogThemeName.ink => 'Ink', LogThemeName.paper => 'Paper', LogThemeName.charcoal => 'Charcoal' }}');
    notifyListeners();
  }

  void setAccent(LogAccent a) {
    accent = a;
    showToast('Accent · ${accentTable[a]!.label}');
    notifyListeners();
  }

  void setStyle(TaskStyle s) {
    style = s;
    showToast('Task style · ${s == TaskStyle.ring ? 'Ring' : 'Wash'}');
    notifyListeners();
  }

  void setReminders(bool v) {
    reminders = v;
    notifyListeners();
  }

  void setDigest(bool v) {
    digest = v;
    notifyListeners();
  }

  void setTimeFormat(String v) {
    timeFormat = v;
    showToast('Time format · $v');
    notifyListeners();
  }

  void setWeekStart(String v) {
    weekStart = v;
    showToast('Week starts on $v');
    notifyListeners();
  }

  void setDefaultCategory(int? id) {
    defaultCat = id;
    showToast('Default category · ${catOf(id)?.name ?? 'none'}');
    notifyListeners();
  }

  void renameCategory(int id, String name) {
    final c = catOf(id);
    if (c == null || name.trim().isEmpty) return;
    c.name = name.trim();
    notifyListeners();
  }

  void recolorCategory(int id, Color color) {
    final c = catOf(id);
    if (c == null) return;
    c.color = color;
    notifyListeners();
  }

  // ----------------------------------------------------------------- ledger

  List<LedgerEntry> ledgerFor() {
    var list = ledger.where((r) => switch (ledgerKind) {
          LedgerKind.done => r.status == RecordStatus.done,
          LedgerKind.abandoned => r.status == RecordStatus.abandoned,
          LedgerKind.all => true,
        });
    if (ledgerMonth != null) {
      list = list.where((r) => monthKey(r.at) == ledgerMonth);
    }
    final out = list.toList()..sort((a, b) => b.at.compareTo(a.at));
    return out;
  }

  List<String> ledgerMonthKeys() {
    final seen = <String>{for (final r in ledger) monthKey(r.at)};
    final keys = seen.toList()..sort((a, b) => b.compareTo(a));
    return keys;
  }

  int ledgerCount(LedgerKind kind) => ledger.where((r) => switch (kind) {
        LedgerKind.done => r.status == RecordStatus.done,
        LedgerKind.abandoned => r.status == RecordStatus.abandoned,
        LedgerKind.all => true,
      }).length;

  int monthCount(String key) => ledger.where((r) => monthKey(r.at) == key).length;

  List<ActivityEvent> activityFor(Task task) =>
      activity[task.id] ??
      [ActivityEvent('created', '${fmtDay(task.created)} · on this device')];

  List<ActivityEvent> activityForEntry(LedgerEntry entry) =>
      activity[entry.id] ?? [ActivityEvent('completed', '${fmtDay(entry.at)} · ${timeOf(entry.at)}')];

  // ------------------------------------------------------------ search + review

  List<Task> searchOpen(String query) {
    final q = query.toLowerCase();
    return openTasks.where((t) => t.title.toLowerCase().contains(q)).toList();
  }

  List<LedgerEntry> searchClosed(String query) {
    final q = query.toLowerCase();
    return ledger
        .where((r) => r.title.toLowerCase().contains(q))
        .toList()
      ..sort((a, b) => b.at.compareTo(a.at));
  }

  ({DateTime from, DateTime to}) get rangeWindow => switch (range) {
        ReviewRange.week => (from: addDays(today, -6), to: today),
        ReviewRange.month => (from: DateTime(today.year, today.month, 1), to: today),
        ReviewRange.year => (from: DateTime(today.year, 1, 1), to: today),
        ReviewRange.all => (from: DateTime(2000), to: today),
      };

  List<LedgerEntry> entriesInRange() {
    final w = rangeWindow;
    return ledger
        .where((r) => !r.at.isBefore(DateTime(w.from.year, w.from.month, w.from.day)) && !r.at.isAfter(DateTime(w.to.year, w.to.month, w.to.day, 23, 59)))
        .toList();
  }

  int countInRange(RecordStatus status) => entriesInRange().where((r) => r.status == status).length;

  int get completionRate {
    final done = countInRange(RecordStatus.done);
    final closed = done + countInRange(RecordStatus.abandoned) + countInRange(RecordStatus.skipped);
    return closed == 0 ? 0 : ((done / closed) * 100).round();
  }

  /// The Review bar chart: the last twelve months, oldest first.
  List<({String key, String label, int count})> monthlySeries() {
    final out = <({String key, String label, int count})>[];
    for (var i = 11; i >= 0; i--) {
      final d = DateTime(today.year, today.month - i, 1);
      final key = monthKey(d);
      out.add((
        key: key,
        label: monthShort[d.month - 1],
        count: ledger.where((r) => r.status == RecordStatus.done && monthKey(r.at) == key).length,
      ));
    }
    return out;
  }

  /// 84 days of recorded-day intensity, ending today (weeks run Monday-first).
  List<({DateTime date, int count, bool future})> heatCells() {
    final cells = <({DateTime date, int count, bool future})>[];
    final end = today;
    // Twelve full weeks ending with this one, weeks running Monday-first.
    final start = addDays(end, -weekStartIndex(end) - 77);
    for (var i = 0; i < 84; i++) {
      final d = addDays(start, i);
      final count = recordedOn(d).length;
      cells.add((date: d, count: count, future: d.isAfter(end)));
    }
    return cells;
  }

  List<({Category? cat, int count})> categoryCounts() {
    final counts = <int, int>{};
    for (final r in recordedOn(today)) {
      if (r.cat != null) counts[r.cat!] = (counts[r.cat!] ?? 0) + 1;
    }
    final monthStart = DateTime(today.year, today.month, 1);
    for (final r in ledger.where((r) => r.status == RecordStatus.done && !r.at.isBefore(monthStart))) {
      if (r.cat != null) counts[r.cat!] = (counts[r.cat!] ?? 0) + 1;
    }
    final list = [
      for (final entry in counts.entries) (cat: catOf(entry.key), count: entry.value),
    ]..sort((a, b) => b.count.compareTo(a.count));
    return list;
  }

  List<Task> longestOpen({int limit = 3}) {
    final list = openTasks.toList()..sort((a, b) => a.created.compareTo(b.created));
    return list.take(limit).toList();
  }

  List<LedgerEntry> abandonedEntries({int limit = 3}) =>
      ledger.where((r) => r.status == RecordStatus.abandoned).take(limit).toList();

  /// The weekday with the most recorded days, or null when nothing is recorded.
  String? get busiestDay {
    final cells = heatCells().where((c) => !c.future).toList();
    if (cells.every((c) => c.count == 0)) return null;
    final sums = List.filled(7, 0);
    for (final c in cells) {
      sums[c.date.weekday - 1] += c.count;
    }
    var busiest = 0;
    for (var i = 1; i < 7; i++) {
      if (sums[i] > sums[busiest]) busiest = i;
    }
    return weekdayLong[busiest];
  }

  /// Consecutive months with at least one record, counting back from this one.
  int get streakMonths {
    var streak = 0;
    for (var i = 0; i < 24; i++) {
      final d = DateTime(today.year, today.month - i, 1);
      final key = monthKey(d);
      final count = ledger.where((r) => r.status == RecordStatus.done && monthKey(r.at) == key).length;
      if (count == 0) {
        if (i == 0) return 0;
        break;
      }
      streak++;
    }
    return streak;
  }

  String get insight {
    final cells = heatCells().where((c) => !c.future).toList();
    if (cells.every((c) => c.count == 0)) {
      return 'Nothing recorded yet. Your first record lights up the first square.';
    }
    final sums = List.filled(7, 0);
    for (final c in cells) {
      sums[c.date.weekday - 1] += c.count;
    }
    var busiest = 0;
    for (var i = 1; i < 7; i++) {
      if (sums[i] > sums[busiest]) busiest = i;
    }
    final top = categoryCounts().firstOrNull;
    final monthDone = ledger.where((r) => r.status == RecordStatus.done && r.at.year == today.year && r.at.month == today.month).length;
    return '${weekdayLong[busiest]} is your busiest day. ${top?.cat?.name ?? 'Work'} leads with ${top?.count ?? 0} of $monthDone items this month.';
  }

  int get monthDone => ledger.where((r) => r.status == RecordStatus.done && r.at.year == today.year && r.at.month == today.month).length;

  double get monthlyAverage {
    final series = monthlySeries();
    if (series.isEmpty) return 0;
    return series.fold<int>(0, (sum, s) => sum + s.count) / series.length;
  }

  // ----------------------------------------------------------------- toasts

  void showToast(String text, {bool warn = false, VoidCallback? undo}) {
    final toast = ToastMessage(id: ++_toastId, text: text, warn: warn, undo: undo);
    toasts.add(toast);
    _toastTimers[toast.id] = Timer(undo == null ? const Duration(milliseconds: 2300) : const Duration(seconds: 5), () {
      dismissToast(toast.id);
    });
    notifyListeners();
  }

  void dismissToast(int id) {
    _toastTimers.remove(id)?.cancel();
    final before = toasts.length;
    toasts.removeWhere((t) => t.id == id);
    if (toasts.length != before) notifyListeners();
  }

  void runUndo(ToastMessage toast) {
    dismissToast(toast.id);
    toast.undo?.call();
    showToast('Restored');
  }

  String get syncLabel => loadError
      ? 'Server unreachable'
      : offline
          ? 'Offline · $queued queued'
          : 'Synced $syncedAt';

  String get greeting {
    final h = DateTime.now().hour;
    if (h < 12) return 'Good morning';
    if (h < 18) return 'Good afternoon';
    return 'Good evening';
  }

  @override
  void dispose() {
    for (final timer in _toastTimers.values) {
      timer.cancel();
    }
    super.dispose();
  }
}

/// `AppScope.of(context)` — the store plus automatic rebuilds.
class AppScope extends InheritedNotifier<AppStore> {
  const AppScope({super.key, required AppStore store, required super.child}) : super(notifier: store);

  static AppStore of(BuildContext context) {
    final scope = context.dependOnInheritedWidgetOfExactType<AppScope>();
    assert(scope != null, 'AppScope is missing above this widget');
    return scope!.notifier!;
  }
}
