import 'dart:io';

import 'package:flutter/services.dart';

import '../data/models.dart';
import '../util/dates.dart';

/// What Android says about this app's notification and alarm permissions.
class ReminderStatus {
  const ReminderStatus({
    required this.permission,
    required this.exact,
    required this.scheduled,
    this.nextAt,
  });

  /// `granted`, `denied` (blocked in Android settings) or `prompt` (not asked).
  final String permission;
  final bool exact;
  final int scheduled;
  final DateTime? nextAt;

  bool get granted => permission == 'granted';
  bool get needsPrompt => permission == 'prompt';
}

/// The phone's own alarm clock for reminders: scheduled through the Android
/// side, so an alarm still fires with the server down or the app closed.
class LocalReminders {
  LocalReminders._();

  static const MethodChannel _channel = MethodChannel('com.donelog.app/reminders');

  static bool get supported => Platform.isAndroid;

  static Future<ReminderStatus?> status() async {
    if (!supported) return null;
    try {
      final map = await _channel.invokeMapMethod<String, dynamic>('status');
      if (map == null) return null;
      final next = map['nextAt'];
      return ReminderStatus(
        permission: (map['permission'] as String?) ?? 'prompt',
        exact: map['exact'] == true,
        scheduled: (map['scheduled'] as num?)?.toInt() ?? 0,
        nextAt: next is num ? DateTime.fromMillisecondsSinceEpoch(next.toInt()) : null,
      );
    } catch (_) {
      return null;
    }
  }

  static Future<bool> requestPermission() async {
    if (!supported) return false;
    try {
      return await _channel.invokeMethod<bool>('requestPermission') ?? false;
    } catch (_) {
      return false;
    }
  }

  static Future<void> showTest() async {
    if (!supported) return;
    try {
      await _channel.invokeMethod('testNotification');
    } catch (_) {}
  }

  static Future<void> openExactAlarmSettings() async {
    if (!supported) return;
    try {
      await _channel.invokeMethod('openExactAlarmSettings');
    } catch (_) {}
  }

  static Future<void> openNotificationSettings() async {
    if (!supported) return;
    try {
      await _channel.invokeMethod('openNotificationSettings');
    } catch (_) {}
  }

  /// Replace every alarm with the open tasks that carry a reminder. Returns the
  /// number of alarms Android accepted.
  static Future<int> sync(List<Task> tasks, {required bool enabled}) async {
    if (!supported) return 0;
    try {
      if (!enabled) {
        await _channel.invokeMethod('cancelAll');
        return 0;
      }
      final now = DateTime.now();
      final items = <Map<String, Object>>[];
      for (final task in tasks) {
        if (!task.isOpen || !task.remind) continue;
        final at = _when(task);
        if (at == null || !at.isAfter(now)) continue;
        final title = task.title.length > 80 ? '${task.title.substring(0, 77)}…' : task.title;
        final body = task.due == null
            ? 'A reminder from DoneLog'
            : 'Due ${fmtDay(task.due!)}${task.time.isEmpty ? '' : ' · ${task.time}'}';
        items.add({
          'id': task.id,
          'title': title,
          'body': body,
          'at': at.millisecondsSinceEpoch,
        });
      }
      items.sort((a, b) => (a['at'] as int).compareTo(b['at'] as int));
      final capped = items.take(200).toList();
      final count = await _channel.invokeMethod<int>('schedule', {'items': capped});
      return count ?? capped.length;
    } catch (_) {
      return 0;
    }
  }

  /// Due day at its time of day, or 09:00 when the task has no time.
  static DateTime? _when(Task task) {
    final due = task.due;
    if (due == null) return null;
    final parts = task.time.split(':');
    final hour = parts.length == 2 ? int.tryParse(parts[0]) ?? 9 : 9;
    final minute = parts.length == 2 ? int.tryParse(parts[1]) ?? 0 : 0;
    return DateTime(due.year, due.month, due.day, hour.clamp(0, 23), minute.clamp(0, 59));
  }
}
