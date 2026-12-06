import 'dart:typed_data';

import 'package:material_ui/material_ui.dart';

import '../theme/tokens.dart';
import '../util/dates.dart';
import 'api_client.dart';
import 'models.dart';

/// Everything the phone needs from the server in one read: the ledger, the
/// category list and this user's settings.
class RemoteSnapshot {
  const RemoteSnapshot({
    required this.categories,
    required this.tasks,
    required this.ledger,
    required this.settings,
    required this.user,
  });

  final List<Category> categories;
  final List<Task> tasks;
  final List<LedgerEntry> ledger;
  final RemoteSettings settings;
  final ApiUser user;
}

/// Settings as the server stores them, already translated into the app's own
/// enums so the store can apply them directly.
class RemoteSettings {
  const RemoteSettings({
    this.theme,
    this.accent,
    this.style,
    this.digest = true,
    this.digestTime = '08:30',
    this.reminders = true,
    this.phoneReminders = true,
    this.timeFormat = '24-hour',
    this.weekStart = 'Monday',
    this.defaultCat,
    this.tgConnected = false,
    this.tgBot = '',
    this.tgChat = '',
  });

  final LogThemeName? theme;
  final LogAccent? accent;
  final TaskStyle? style;
  final bool digest;
  final String digestTime;
  final bool reminders;
  final bool phoneReminders;
  final String timeFormat;
  final String weekStart;
  final int? defaultCat;
  final bool tgConnected;
  final String tgBot;
  final String tgChat;
}

/// Maps the server's task/category rows onto the app's models. The mobile app
/// had its own demo engine; this is the one place that knows both shapes.
class RemoteLedger {
  RemoteLedger(this.api);

  final ApiClient api;

  Future<RemoteSnapshot> load() async {
    final results = await Future.wait([
      api.listTasks(),
      api.listCategories(),
      api.settings(),
      api.me(),
    ]);
    final rows = results[0] as List<Map<String, dynamic>>;
    final cats = results[1] as List<Map<String, dynamic>>;
    final settings = results[2] as Map<String, dynamic>;
    final user = results[3] as ApiUser;
    return _map(rows, cats, settings, user);
  }

  /// The server's live change feed, so a web tab and this phone stay in step.
  Stream<void> events() => api.events();

  Future<void> complete(int id) => api.completeTask(id);

  Future<void> reopen(int id) => api.reopenTask(id);

  Future<void> defer(int id, DateTime until) => api.deferTask(id, isoDay(until));

  Future<void> abandon(int id, String reason) => api.abandonTask(id, reason);

  Future<void> flag(int id, bool value) =>
      api.patchTask(id, {'priority': value ? 'flag' : 'none'});

  Future<void> rename(int id, String title) => api.patchTask(id, {'title': title});

  Future<void> skip(int id) => api.skipTask(id);

  Future<void> stopSeries(int id) => api.stopSeries(id);

  Future<void> resumeSeries(int id) => api.resumeSeries(id);

  /// Persist the detail sheet's edits. Empty strings clear date, time, notes and
  /// location; the server keeps the category when it is absent.
  Future<void> patchTask(Task task) => api.patchTask(task.id, {
        'category_id': ?task.cat,
        'due_at': task.due == null ? '' : isoDay(task.due!),
        'due_time': task.time,
        'recurrence': task.rec.label,
        'recurrence_anchor': task.recurrenceAnchor,
        'recurrence_end_date': task.recurrenceEnd == null ? '' : isoDay(task.recurrenceEnd!),
        'priority': task.flag ? 'flag' : 'none',
        'reminder_enabled': task.remind,
        // The server recomputes remind_at from the due day and this offset
        // unless the user pinned an exact instant.
        'reminder_offset_days': task.reminderOffsetDays,
        'remind_at': task.remindAt == null ? '' : task.remindAt!.toUtc().toIso8601String(),
        'location': task.location ?? '',
        'notes': task.notes ?? '',
      });

  Future<void> renameCategory(int id, String name) =>
      api.patchCategory(id, {'name': name});

  Future<void> recolorCategory(int id, Color color) =>
      api.patchCategory(id, {'color': hexOf(color)});

  Future<void> create({
    required String title,
    int? cat,
    DateTime? due,
    String time = '',
    bool flag = false,
    bool remind = false,
    Recurrence rec = Recurrence.none,
  }) async {
    await api.createTask({
      'title': title,
      'category_id': ?cat,
      if (due != null) 'due_at': isoDay(due),
      if (time.isNotEmpty) 'due_time': time,
      'priority': flag ? 'flag' : 'none',
      'recurrence': rec.label,
      'reminder_enabled': remind,
    });
  }

  /// The files kept with a task.
  Future<List<Attachment>> attachments(int taskId) async {
    final rows = await api.listAttachments(taskId);
    return [
      for (final row in rows)
        Attachment(
          id: _int(row['id']) ?? 0,
          name: (row['filename'] as String?)?.isNotEmpty == true
              ? row['filename'] as String
              : 'attachment',
          size: _int(row['size']) ?? _int(row['size_bytes']) ?? 0,
          mime: (row['content_type'] as String?) ?? '',
        ),
    ];
  }

  Future<void> uploadAttachment({
    required int taskId,
    required String filename,
    required String mime,
    required List<int> bytes,
  }) async {
    await api.uploadAttachment(taskId: taskId, filename: filename, mime: mime, bytes: bytes);
  }

  Future<Uint8List> downloadAttachment(int id) => api.attachmentBytes(id);

  Future<void> removeAttachment(int id) => api.detachAttachment(id);

  Future<void> saveSettings(Map<String, Object?> patch) => api.saveSettings(patch);

  Future<void> setTimezone(String timezone) => api.putTimezone(timezone);

  Future<String> exportMarkdown(String month) => api.exportMarkdown(month);

  Future<void> telegramConnect(String token, String chatId) =>
      api.telegramConnect(token, chatId);

  Future<void> telegramDisconnect() => api.telegramDisconnect();

  Future<void> addCategory(String name, Color color) =>
      api.createCategory(name, hexOf(color));

  Future<void> archiveCategory(int id) => api.archiveCategory(id);

  Future<void> restoreCategory(int id) => api.restoreCategory(id);

  // --------------------------------------------------------------- mapping

  RemoteSnapshot _map(
    List<Map<String, dynamic>> rows,
    List<Map<String, dynamic>> catRows,
    Map<String, dynamic> settings,
    ApiUser user,
  ) {
    final categories = [
      for (final row in catRows)
        Category(
          id: _int(row['id']) ?? 0,
          name: (row['name'] as String?) ?? '',
          color: _color(row['color'] as String?),
          archived: row['archived'] == true,
        ),
    ];

    final tasks = <Task>[];
    final ledger = <LedgerEntry>[];
    for (final row in rows) {
      final id = _int(row['id']);
      if (id == null) continue;
      final status = _status(row['status']);
      final title = (row['title'] as String?) ?? '';
      final cat = _int(row['category_id']);
      final rec = Recurrence.fromLabel((row['recurrence'] as String?) ?? 'none');
      if (status == TaskStatus.done || status == TaskStatus.abandoned || status == TaskStatus.skipped) {
        final at = switch (status) {
          TaskStatus.done => _stamp(row['completed_at']),
          TaskStatus.abandoned => _stamp(row['abandoned_at']),
          _ => _stamp(row['updated_at']),
        };
        ledger.add(LedgerEntry(
          id: id,
          title: title,
          status: switch (status) {
            TaskStatus.abandoned => RecordStatus.abandoned,
            TaskStatus.skipped => RecordStatus.skipped,
            _ => RecordStatus.done,
          },
          at: at ?? _stamp(row['created_at']) ?? DateTime.now(),
          cat: cat,
          rec: rec,
          reason: (row['abandoned_reason'] as String?)?.trim().isEmpty ?? true
              ? null
              : row['abandoned_reason'] as String,
        ));
        continue;
      }
      final notes = (row['notes'] as String?)?.trim();
      tasks.add(Task(
        id: id,
        title: title,
        status: status,
        cat: cat,
        flag: row['priority'] == 'flag',
        due: _day(row['due_at']),
        time: (row['due_time'] as String?) ?? '',
        remind: row['reminder_enabled'] == true,
        reminderOffsetDays: _int(row['reminder_offset_days']) ?? 0,
        remindAt: _stamp(row['remind_at']),
        rec: rec,
        recurrenceAnchor: row['recurrence_anchor'] == 'completion' ? 'completion' : 'fixed',
        recurrenceEnd: _day(row['recurrence_end_date']),
        seriesStopped: (row['series_stopped_at'] as String?)?.isNotEmpty == true,
        deferred: _day(row['deferred_until']),
        created: _stamp(row['created_at']) ?? DateTime.now(),
        notes: notes == null || notes.isEmpty ? null : notes,
        location: (row['location'] as String?)?.trim().isEmpty ?? true
            ? null
            : row['location'] as String,
      ));
    }
    return RemoteSnapshot(
      categories: categories,
      tasks: tasks,
      ledger: ledger,
      settings: _settings(settings),
      user: user,
    );
  }

  RemoteSettings _settings(Map<String, dynamic> json) => RemoteSettings(
        theme: switch (json['theme']) {
          'paper' => LogThemeName.paper,
          'charcoal' => LogThemeName.charcoal,
          'near-black' => LogThemeName.ink,
          _ => null,
        },
        accent: LogAccent.values.where((a) => a.name == json['accent']).firstOrNull,
        style: json['row_style'] == 'ring' ? TaskStyle.ring : TaskStyle.wash,
        digest: json['digest_on'] != false,
        digestTime: (json['digest_time'] as String?)?.isNotEmpty == true
            ? json['digest_time'] as String
            : '08:30',
        reminders: json['remind_default'] != false,
        phoneReminders: json['phone_reminders'] != false,
        timeFormat: json['time_format'] == '12h' ? '12-hour' : '24-hour',
        weekStart: _weekName(_int(json['week_start'])),
        defaultCat: _int(json['default_category_id']),
        tgConnected: json['tg_connected'] == true,
        tgBot: (json['tg_bot'] as String?) ?? '',
        tgChat: (json['tg_chat'] as String?) ?? '',
      );

  static const _weekdays = [
    'Sunday',
    'Monday',
    'Tuesday',
    'Wednesday',
    'Thursday',
    'Friday',
    'Saturday',
  ];

  String _weekName(int? index) =>
      index != null && index >= 0 && index < _weekdays.length ? _weekdays[index] : 'Monday';

  int? _int(Object? value) => value is num ? value.toInt() : int.tryParse('${value ?? ''}');

  TaskStatus _status(Object? raw) => switch (raw) {
        'done' => TaskStatus.done,
        'abandoned' => TaskStatus.abandoned,
        'skipped' => TaskStatus.skipped,
        'deferred' => TaskStatus.deferred,
        _ => TaskStatus.open,
      };

  /// `due_at` / `deferred_until` are bare `YYYY-MM-DD`.
  DateTime? _day(Object? raw) {
    if (raw is! String || raw.isEmpty) return null;
    return DateTime.tryParse(raw);
  }

  /// Server timestamps are RFC3339 UTC; the phone shows them in local time.
  DateTime? _stamp(Object? raw) {
    if (raw is! String || raw.isEmpty) return null;
    return DateTime.tryParse(raw)?.toLocal();
  }

  Color _color(String? hex) {
    final value = int.tryParse((hex ?? '').replaceFirst('#', ''), radix: 16);
    if (value == null) return const Color(0xFF8E68A8);
    return Color(0xFF000000 | (value & 0xFFFFFF));
  }
}

/// `#RRGGBB` for the server's category colour field.
String hexOf(Color color) {
  final value = color.toARGB32() & 0xFFFFFF;
  return '#${value.toRadixString(16).padLeft(6, '0').toUpperCase()}';
}
