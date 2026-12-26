import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../theme/tokens.dart';
import '../util/dates.dart';
import '../util/log_time.dart';
import 'api_client.dart';
import 'app_tab.dart';
import 'calendar_models.dart';
import 'calendar_repository.dart';
import 'capture_parse.dart';
import 'demo_data.dart';
import 'models.dart';
import 'remote_ledger.dart';
import 'ui_prefs.dart';
import '../services/local_reminders.dart';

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
  AppStore({DateTime? today}) : _today = dateOnly(today ?? demoToday) {
    cats = demoCategories();
    tasks = demoTasks(this.today);
    ledger = demoLedger(this.today);
    activity = demoActivity(this.today);
    syncedAt = timeOf(DateTime.now());
  }

  DateTime _today;
  DateTime get today => _today;

  Timer? _midnightTimer;

  LogThemeName theme = LogThemeName.ink;
  LogAccent accent = LogAccent.blue;
  TaskStyle style = TaskStyle.wash;

  bool offline = false;

  /// Bumped after every successful ledger reload so screens that cache server
  /// ranges (the Calendar) can tell a write happened even when the clock
  /// string `syncedAt` happens to be in the same minute.
  int dataRevision = 0;
  bool loadError = false;
  String? loadErrorText;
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
  String digestTime = '08:30';
  bool phoneReminders = true;
  String timezone = 'UTC';
  String timeFormat = '24-hour';
  String weekStart = 'Monday';
  int? defaultCat;
  bool telegramConnected = false;
  String telegramBot = '';
  String telegramChat = '';
  int queued = 0;
  late String syncedAt;

  late List<Category> cats;
  late List<Task> tasks;
  late List<LedgerEntry> ledger;
  late Map<int, List<ActivityEvent>> activity;
  int _nextId = 100;
  int _pendingId = 0;

  /// When set, every read and write goes through the server instead of the
  /// demo engine below.
  RemoteLedger? _remote;

  /// Range-scoped Calendar reads for the signed-in account (in-memory cache).
  CalendarRepository? _calendar;
  bool loading = false;
  final Map<int, Timer> _catTimers = {};

  /// Pinned sidebar Views, shown as pills under the quick-add box.
  final UiPrefs _uiPrefs = UiPrefs();
  Set<SavedView> get pinnedViews => _uiPrefs.pinnedViews;

  /// The server's live feed: another device writes, this phone re-reads.
  StreamSubscription<void>? _liveSub;
  Timer? _liveTimer;
  int _liveRetries = 0;
  bool _liveWanted = false;

  bool get isRemote => _remote != null;

  /// The server ledger, for the pieces that talk to it directly (attachments).
  RemoteLedger? get remote => _remote;

  /// Range-scoped Calendar reads (calendar endpoint) with an in-memory cache.
  CalendarRepository? get calendar => _calendar;

  /// Read one Calendar range. Delegates to the signed-in account's repository
  /// when there is one; the demo store has no server range.
  Future<CalendarRange?> loadCalendarRange(String from, String to) async {
    final repository = _calendar;
    if (repository == null) return null;
    return repository.load(from, to);
  }

  final List<ToastMessage> toasts = [];
  int _toastId = 0;
  final Map<int, Timer> _toastTimers = {};

  // ---------------------------------------------------------------- remote

  /// Switch this store from the demo dataset to the signed-in user's server
  /// ledger and read it once.
  Future<void> attachRemote(RemoteLedger remote) async {
    _remote = remote;
    _calendar = CalendarRepository(remote);
    _liveWanted = true;
    await _uiPrefs.load();
    _pendingId = 0;
    cats = [];
    tasks = [];
    ledger = [];
    activity = {};
    queued = 0;
    offline = false;
    emptyToday = false;
    loadError = false;
    loadErrorText = null;
    loading = true;
    catFilter = null;
    view = null;
    day = null;
    notifyListeners();
    await loadRemote();
    _startLive();
  }

  /// Drop the server ledger on sign-out; the next account reads its own.
  void detachRemote() {
    _liveWanted = false;
    _stopLive();
    _stopMidnightTimer();
    _remote = null;
    _calendar = null;
    for (final timer in _catTimers.values) {
      timer.cancel();
    }
    _catTimers.clear();
    unawaited(LocalReminders.sync(const [], enabled: false));
    cats = [];
    tasks = [];
    ledger = [];
    activity = {};
    loading = false;
    loadError = false;
    loadErrorText = null;
    queued = 0;
    notifyListeners();
  }

  /// Repaint after the detail sheet edits a task in place, and save it.
  void saveTask(Task task) {
    notifyListeners();
    final remote = _remote;
    if (remote != null) _runRemote((r) => r.patchTask(task));
  }

  /// Recompute the account-local today and roll the timer to the next
  /// account-local midnight. Called after loading, on resume and by the timer;
  /// never uses the phone's own timezone.
  void refreshToday({DateTime? nowUtc}) {
    final now = nowUtc ?? DateTime.now().toUtc();
    final next = accountToday(timezone, nowUtc: now);
    if (next != _today) {
      _today = next;
      notifyListeners();
    }
    _scheduleMidnightRollover(now);
  }

  void _scheduleMidnightRollover(DateTime nowUtc) {
    _midnightTimer?.cancel();
    _midnightTimer = null;
    if (_remote == null) return;
    final delay = nextAccountMidnight(nowUtc, timezone).difference(nowUtc);
    _midnightTimer = Timer(delay + const Duration(seconds: 1), () {
      refreshToday();
    });
  }

  void _stopMidnightTimer() {
    _midnightTimer?.cancel();
    _midnightTimer = null;
  }

  /// Read the whole ledger again: pull-to-refresh and after every write.
  Future<void> refresh() async {
    if (_remote == null) {
      await Future<void>.delayed(const Duration(milliseconds: 650));
      return;
    }
    await loadRemote();
  }

  Future<void> loadRemote({bool silent = false}) async {
    final remote = _remote;
    if (remote == null) return;
    try {
      final snapshot = await remote.load();
      cats = snapshot.categories;
      tasks = snapshot.tasks;
      ledger = snapshot.ledger;
      activity = {};
      _applySettings(snapshot.settings);
      timezone = snapshot.user.timezone;
      refreshToday();
      unawaited(LocalReminders.sync(tasks, enabled: phoneReminders));
      loadError = false;
      loadErrorText = null;
      offline = false;
      queued = 0;
      _calendar?.cache.clear();
      dataRevision++;
      syncedAt = timeOf(DateTime.now());
    } on ApiException catch (e) {
      loadError = true;
      loadErrorText = e.message;
      if (!silent) showToast(e.message, warn: true);
    } catch (_) {
      loadError = true;
      loadErrorText = 'Could not load your ledger.';
      if (!silent) showToast('Could not load your ledger.', warn: true);
    } finally {
      loading = false;
      notifyListeners();
    }
  }

  // ------------------------------------------------------------ live sync

  void _startLive() {
    _stopLive();
    final remote = _remote;
    if (remote == null || !_liveWanted) return;
    _liveSub = remote.events().listen(
      (_) => _scheduleLiveRefresh(),
      onError: (_) => _retryLive(),
      onDone: _retryLive,
      cancelOnError: true,
    );
  }

  /// Coalesce bursts: one write can arrive with several frames.
  void _scheduleLiveRefresh() {
    _liveRetries = 0;
    _liveTimer?.cancel();
    _liveTimer = Timer(const Duration(milliseconds: 250), () {
      if (_remote == null) return;
      unawaited(loadRemote(silent: true));
    });
  }

  /// The feed drops on sleep, network changes and server restarts; reconnect
  /// with a short backoff instead of giving up.
  void _retryLive() {
    if (!_liveWanted || _remote == null) return;
    _liveRetries = (_liveRetries + 1).clamp(1, 5);
    _liveTimer?.cancel();
    _liveTimer = Timer(Duration(seconds: 1 << _liveRetries), _startLive);
  }

  void _stopLive() {
    _liveSub?.cancel();
    _liveSub = null;
    _liveTimer?.cancel();
    _liveTimer = null;
  }

  bool isPinned(SavedView view) => _uiPrefs.pinnedViews.contains(view);

  /// The Calendar's last view (`agenda`, `day`, `week` or `month`).
  String? get calendarView => _uiPrefs.calendarView;

  void setCalendarView(String view) {
    _uiPrefs.calendarView = view;
    unawaited(_uiPrefs.save());
  }

  /// Calendar layers switched off (`schedule`, `history`, `forecast`).
  Set<String> get calendarLayersOff => _uiPrefs.calendarLayersOff;

  void setCalendarLayerOff(String layer, bool off) {
    if (off) {
      _uiPrefs.calendarLayersOff.add(layer);
    } else {
      _uiPrefs.calendarLayersOff.remove(layer);
    }
    notifyListeners();
    unawaited(_uiPrefs.save());
  }

  /// A date another surface (drawer, search) wants the Calendar to show.
  DateTime? calendarFocus;

  void openCalendar({DateTime? date}) {
    calendarFocus = dateOnly(date ?? today);
    selectTab(AppTab.calendar.index);
    notifyListeners();
  }

  /// The drawer section the user last opened, remembered across launches.
  String? get openPaneKey => _uiPrefs.openPane;

  void toggleOpenPane(String key) {
    _uiPrefs.openPane = _uiPrefs.openPane == key ? null : key;
    notifyListeners();
    unawaited(_uiPrefs.save());
  }

  void togglePinnedView(SavedView view) {
    if (!_uiPrefs.pinnedViews.remove(view)) _uiPrefs.pinnedViews.add(view);
    notifyListeners();
    unawaited(_uiPrefs.save());
  }

  /// The current month's ledger as Markdown, straight from the server.
  Future<String?> exportMarkdown() async {
    final remote = _remote;
    if (remote == null) {
      showToast('Export lives on the server');
      return null;
    }
    try {
      return await remote.exportMarkdown(monthKey(today));
    } on ApiException catch (e) {
      showToast(e.message, warn: true);
      return null;
    } catch (_) {
      showToast('Export failed · the server did not answer', warn: true);
      return null;
    }
  }

  void _applySettings(RemoteSettings s) {
    if (s.theme != null) theme = s.theme!;
    if (s.accent != null) accent = s.accent!;
    if (s.style != null) style = s.style!;
    digest = s.digest;
    digestTime = s.digestTime;
    reminders = s.reminders;
    phoneReminders = s.phoneReminders;
    timeFormat = s.timeFormat;
    weekStart = s.weekStart;
    defaultCat = s.defaultCat;
    telegramConnected = s.tgConnected;
    telegramBot = s.tgBot;
    telegramChat = s.tgChat;
  }

  /// Run a write against the server, then show what the server now holds.
  /// Failures keep the server as the source of truth rather than leaving an
  /// optimistic row that was never saved.
  void _runRemote(Future<void> Function(RemoteLedger remote) action, {String? failure}) {
    final remote = _remote;
    if (remote == null) return;
    unawaited(() async {
      try {
        await action(remote);
      } on ApiException catch (e) {
        showToast(e.message, warn: true);
      } catch (_) {
        showToast(failure ?? 'Not saved · the server did not answer', warn: true);
      }
      await loadRemote();
    }());
  }

  Future<void> _putSettings(Map<String, Object?> patch) async {
    final remote = _remote;
    if (remote == null) return;
    try {
      await remote.saveSettings(patch);
    } on ApiException catch (e) {
      showToast(e.message, warn: true);
    } catch (_) {
      showToast('Settings not saved · the server did not answer', warn: true);
    }
  }

  void _pushSetting(String key, Object? value) {
    if (_remote == null) return;
    unawaited(_putSettings({key: value}));
  }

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
        // The web's Upcoming is the next seven days, today included; a bare
        // "anything after today" made the phone and the browser disagree.
        Scope.upcoming => t.due != null &&
            !dateOnly(t.due!).isBefore(today) &&
            !dateOnly(t.due!).isAfter(addDays(today, 7)),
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
    if (_remote != null) {
      tasks.removeWhere((t) => t.id == id);
      showToast(
        'Recorded · the ledger keeps it',
        undo: () => _runRemote((r) => r.reopen(id)),
      );
      notifyListeners();
      _runRemote((r) => r.complete(id));
      return;
    }
    final snapshot = Task(
      id: task.id,
      title: task.title,
      status: task.status,
      cat: task.cat,
      flag: task.flag,
      due: task.due,
      time: task.time,
      remind: task.remind,
      reminderOffsetDays: task.reminderOffsetDays,
      remindAt: task.remindAt,
      rec: task.rec,
      recurrenceAnchor: task.recurrenceAnchor,
      recurrenceEnd: task.recurrenceEnd,
      seriesStopped: task.seriesStopped,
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
    if (_remote != null) {
      task
        ..status = TaskStatus.deferred
        ..deferred = until
        ..due = until;
      showToast('Deferred → ${fmtDay(until)}');
      notifyListeners();
      _runRemote((r) => r.defer(id, until));
      return;
    }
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
    if (_remote != null) {
      final kept = reason.trim();
      if (kept.isEmpty) {
        showToast('A reason keeps the record honest.', warn: true);
        return;
      }
      tasks.removeWhere((t) => t.id == id);
      showToast('Kept with a reason');
      notifyListeners();
      _runRemote((r) => r.abandon(id, kept));
      return;
    }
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
    if (_remote != null) {
      ledger.removeWhere((r) => r.id == entryId);
      showToast('Reopened · back on today');
      notifyListeners();
      _runRemote((r) => r.reopen(entryId));
      return;
    }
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
    tabIndex = index.clamp(0, AppTab.values.length - 1);
    notifyListeners();
  }

  void renameTask(Task task, String title) {
    final next = title.trim();
    if (next.isEmpty) return;
    task.title = next;
    notifyListeners();
    final remote = _remote;
    if (remote != null) _runRemote((r) => r.rename(task.id, next));
  }

  void flag(int id) {
    final task = taskOf(id);
    if (task == null) return;
    task.flag = !task.flag;
    _logActivity(id, ActivityEvent(task.flag ? 'flagged' : 'unflagged', 'just now'));
    showToast(task.flag ? 'Flagged' : 'Flag removed');
    notifyListeners();
    final remote = _remote;
    if (remote != null) _runRemote((r) => r.flag(id, task.flag));
  }

  /// Skip this occurrence of a repeating task; the series continues.
  void skip(int id) {
    final task = taskOf(id);
    if (task == null) return;
    if (_remote == null) {
      tasks.removeWhere((t) => t.id == id);
      showToast('Skipped · series continues');
      notifyListeners();
      return;
    }
    tasks.removeWhere((t) => t.id == id);
    showToast('Skipped · series continues');
    notifyListeners();
    _runRemote((r) => r.skip(id));
  }

  /// Stop the series: recording or skipping this instance spawns nothing more.
  void stopSeries(int id) {
    final task = taskOf(id);
    if (task == null) return;
    task.seriesStopped = true;
    showToast('Series stopped');
    notifyListeners();
    _runRemote((r) => r.stopSeries(id));
  }

  void resumeSeries(int id) {
    final task = taskOf(id);
    if (task == null) return;
    task.seriesStopped = false;
    showToast('Series resumed');
    notifyListeners();
    _runRemote((r) => r.resumeSeries(id));
  }

  void addTask({
    required String title,
    int? cat,
    DateTime? due,
    String time = '',
    bool flag = false,
    bool remind = false,
    Recurrence rec = Recurrence.none,
    String recurrenceAnchor = 'fixed',
    DateTime? recurrenceEnd,
  }) {
    // "Remind me by default" is the account's own default for new tasks.
    final reminder = remind || reminders;
    final remote = _remote;
    if (remote != null) {
      tasks.add(Task(
        id: --_pendingId,
        title: title,
        status: TaskStatus.open,
        cat: cat,
        due: due,
        time: time,
        flag: flag,
        remind: reminder,
        rec: rec,
        recurrenceAnchor: recurrenceAnchor,
        recurrenceEnd: recurrenceEnd,
        created: today,
      ));
      showToast('Saving…');
      notifyListeners();
      _runRemote((r) => r.create(
            title: title,
            cat: cat,
            due: due,
            time: time,
            flag: flag,
            remind: reminder,
            rec: rec,
            recurrenceAnchor: recurrenceAnchor,
            recurrenceEnd: recurrenceEnd,
          ));
      return;
    }
    tasks.add(Task(
      id: _nextId++,
      title: title,
      status: TaskStatus.open,
      cat: cat,
      due: due,
      time: time,
      flag: flag,
      remind: reminder,
      rec: rec,
      created: today,
    ));
    showToast(offline ? 'Queued · will sync' : 'Recorded', warn: offline);
    if (offline) queued++;
    notifyListeners();
  }

  /// Build a task from the composer's sentence, mirroring `logComp`.
  void logCapture(
    String text, {
    bool forceFlag = false,
    bool forceRemind = false,
    String recurrenceAnchor = 'fixed',
    DateTime? recurrenceEnd,
  }) {
    final parsed = parseCapture(text);
    if (parsed.isEmpty) return;
    final category = categoryFor(
      cats.where((c) => !c.archived).toList(),
      parsed.categoryName,
    );
    final rec = Recurrence.fromLabel(parsed.rec);
    addTask(
      title: parsed.title,
      cat: category?.id,
      due: resolveDate(parsed.dateText, today),
      time: parsed.time,
      flag: parsed.flag || forceFlag,
      remind: parsed.remind || forceRemind,
      rec: rec,
      recurrenceAnchor: rec == Recurrence.none ? 'fixed' : (recurrenceAnchor == 'completion' ? 'completion' : 'fixed'),
      recurrenceEnd: rec == Recurrence.none ? null : recurrenceEnd,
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
    if (_remote != null) {
      unawaited(loadRemote());
      showToast('Reading your ledger again');
      return;
    }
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
    if (!value) loadErrorText = null;
    notifyListeners();
  }

  void retryLoad() {
    loadError = false;
    notifyListeners();
    if (_remote != null) {
      unawaited(loadRemote().then((_) {
        if (!loadError) showToast('Back online');
        if (_liveSub == null) _startLive();
      }));
      return;
    }
    showToast('Back online');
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
    _pushSetting('theme', t == LogThemeName.ink ? 'near-black' : t.name);
  }

  void setAccent(LogAccent a) {
    accent = a;
    showToast('Accent · ${accentTable[a]!.label}');
    notifyListeners();
    _pushSetting('accent', a.name);
  }

  void setStyle(TaskStyle s) {
    style = s;
    showToast('Task style · ${s == TaskStyle.ring ? 'Ring' : 'Wash'}');
    notifyListeners();
    _pushSetting('row_style', s.key);
  }

  void setReminders(bool v) {
    reminders = v;
    notifyListeners();
    _pushSetting('remind_default', v);
  }

  void setDigest(bool v) {
    digest = v;
    notifyListeners();
    _pushSetting('digest_on', v);
  }

  void setDigestTime(String value) {
    digestTime = value;
    notifyListeners();
    _pushSetting('digest_time', value);
  }

  /// Local alarms on this phone, independent of the Telegram digest.
  void setPhoneReminders(bool value) {
    phoneReminders = value;
    notifyListeners();
    _pushSetting('phone_reminders', value);
    unawaited(LocalReminders.sync(tasks, enabled: value));
  }

  void setTimezone(String value) {
    timezone = value;
    notifyListeners();
    _runRemote((r) => r.setTimezone(value));
  }

  Future<bool> addCategory(String name, Color color) async {
    final remote = _remote;
    if (remote == null) {
      if (cats.any((c) => c.name.toLowerCase() == name.trim().toLowerCase())) return false;
      cats = [...cats, Category(id: _nextId++, name: name.trim(), color: color)];
      notifyListeners();
      return true;
    }
    try {
      await remote.addCategory(name.trim(), color);
      await loadRemote();
      showToast('Category · ${name.trim()}');
      return true;
    } on ApiException catch (e) {
      showToast(e.message, warn: true);
      return false;
    } catch (_) {
      showToast('Category not saved', warn: true);
      return false;
    }
  }

  void archiveCategory(int id) {
    _runRemote((r) => r.archiveCategory(id), failure: 'Category not archived');
  }

  void restoreCategory(int id) {
    _runRemote((r) => r.restoreCategory(id), failure: 'Category not restored');
  }

  Future<bool> connectTelegram(String token, String chatId) async {
    final remote = _remote;
    if (remote == null) return false;
    try {
      await remote.telegramConnect(token, chatId);
      await loadRemote();
      showToast('Telegram connected · test sent');
      return true;
    } on ApiException catch (e) {
      showToast(e.message, warn: true);
      return false;
    } catch (_) {
      showToast('Telegram connect failed', warn: true);
      return false;
    }
  }

  Future<void> disconnectTelegram() async {
    final remote = _remote;
    if (remote == null) return;
    try {
      await remote.telegramDisconnect();
      await loadRemote();
      showToast('Telegram disconnected');
    } on ApiException catch (e) {
      showToast(e.message, warn: true);
    } catch (_) {
      showToast('Telegram not disconnected', warn: true);
    }
  }

  void setTimeFormat(String v) {
    timeFormat = v;
    showToast('Time format · $v');
    notifyListeners();
    _pushSetting('time_format', v == '12-hour' ? '12h' : '24h');
  }

  void setWeekStart(String v) {
    weekStart = v;
    showToast('Week starts on $v');
    notifyListeners();
    _pushSetting('week_start', v.toLowerCase());
  }

  void setDefaultCategory(int? id) {
    defaultCat = id;
    showToast('Default category · ${catOf(id)?.name ?? 'none'}');
    notifyListeners();
    _pushSetting('default_category_id', id);
  }

  void renameCategory(int id, String name) {
    final c = catOf(id);
    if (c == null || name.trim().isEmpty) return;
    c.name = name.trim();
    notifyListeners();
    final remote = _remote;
    if (remote == null) return;
    // Renaming happens per keystroke; save once the typing settles.
    _catTimers[id]?.cancel();
    _catTimers[id] = Timer(const Duration(milliseconds: 700), () {
      _runRemote((r) => r.renameCategory(id, c.name));
    });
  }

  void recolorCategory(int id, Color color) {
    final c = catOf(id);
    if (c == null) return;
    c.color = color;
    notifyListeners();
    final remote = _remote;
    if (remote != null) _runRemote((r) => r.recolorCategory(id, color));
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

  /// Search matches what the web palette matches: the title, the category
  /// name and the notes (or the abandon reason once a record is closed).
  List<Task> searchOpen(String query, {int? cat, bool flagged = false}) {
    final q = query.trim().toLowerCase();
    final hits = openTasks.where((t) {
      if (flagged && !t.flag) return false;
      if (cat != null && t.cat != cat) return false;
      if (q.isEmpty) return true;
      return t.title.toLowerCase().contains(q) ||
          (catOf(t.cat)?.name.toLowerCase().contains(q) ?? false) ||
          (t.notes ?? '').toLowerCase().contains(q);
    }).toList();
    hits.sort((a, b) {
      final da = a.due == null ? '9999' : isoDay(a.due!);
      final db = b.due == null ? '9999' : isoDay(b.due!);
      return da.compareTo(db);
    });
    return hits;
  }

  List<LedgerEntry> searchClosed(String query, {int? cat, bool flagged = false}) {
    final q = query.trim().toLowerCase();
    if (flagged) return [];
    return ledger
        .where((r) {
          if (cat != null && r.cat != cat) return false;
          if (q.isEmpty) return true;
          return r.title.toLowerCase().contains(q) ||
              (catOf(r.cat)?.name.toLowerCase().contains(q) ?? false) ||
              (r.reason ?? '').toLowerCase().contains(q);
        })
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
    _stopLive();
    _stopMidnightTimer();
    for (final timer in _toastTimers.values) {
      timer.cancel();
    }
    for (final timer in _catTimers.values) {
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
