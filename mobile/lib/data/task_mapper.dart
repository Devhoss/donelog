import 'package:material_ui/material_ui.dart';

import 'models.dart';

/// One server task row → the app's [Task]. Shared by the ledger snapshot and
/// the Calendar range payload so both read the same fields, including the
/// recurrence-series columns (`instance_of_id`, `instance_date`).
Task taskFromRow(Map<String, dynamic> row) {
  final status = _status(row['status']);
  return Task(
    id: mapInt(row['id']) ?? 0,
    title: (row['title'] as String?) ?? '',
    status: status,
    cat: mapInt(row['category_id']),
    flag: row['priority'] == 'flag',
    due: mapDay(row['due_at']),
    time: (row['due_time'] as String?) ?? '',
    remind: row['reminder_enabled'] == true,
    reminderOffsetDays: mapInt(row['reminder_offset_days']) ?? 0,
    remindAt: mapStamp(row['remind_at']),
    rec: Recurrence.fromLabel((row['recurrence'] as String?) ?? 'none'),
    recurrenceAnchor: row['recurrence_anchor'] == 'completion' ? 'completion' : 'fixed',
    recurrenceEnd: mapDay(row['recurrence_end_date']),
    seriesStopped: (row['series_stopped_at'] as String?)?.isNotEmpty == true,
    deferred: mapDay(row['deferred_until']),
    instanceOfId: mapInt(row['instance_of_id']),
    instanceDate: mapDay(row['instance_date']),
    created: mapStamp(row['created_at']) ?? DateTime.now(),
    notes: _text(row['notes']),
    location: _text(row['location']),
  );
}

int? mapInt(Object? value) => value is num ? value.toInt() : int.tryParse('${value ?? ''}');

/// `due_at` / `deferred_until` / `instance_date` are bare `YYYY-MM-DD`.
DateTime? mapDay(Object? raw) {
  if (raw is! String || raw.isEmpty) return null;
  return DateTime.tryParse(raw);
}

/// Server timestamps are RFC3339 UTC; the phone shows them in local time.
DateTime? mapStamp(Object? raw) {
  if (raw is! String || raw.isEmpty) return null;
  return DateTime.tryParse(raw)?.toLocal();
}

Color colorFromHex(String? hex) {
  final value = int.tryParse((hex ?? '').replaceFirst('#', ''), radix: 16);
  if (value == null) return const Color(0xFF8E68A8);
  return Color(0xFF000000 | (value & 0xFFFFFF));
}

TaskStatus _status(Object? raw) => switch (raw) {
      'done' => TaskStatus.done,
      'abandoned' => TaskStatus.abandoned,
      'skipped' => TaskStatus.skipped,
      'deferred' => TaskStatus.deferred,
      _ => TaskStatus.open,
    };

String? _text(Object? raw) {
  final value = (raw as String?)?.trim();
  return value == null || value.isEmpty ? null : value;
}
