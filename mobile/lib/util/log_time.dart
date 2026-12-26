/// Account-timezone calendar math. The phone's own timezone is never used for
/// DoneLog dates: the account's IANA timezone (from `/api/me`) decides what
/// "today" is, which day an activity timestamp belongs to and when the
/// account-local midnight passes.
library;

import 'package:timezone/data/latest.dart' as tzdata;
import 'package:timezone/timezone.dart' as tz;

bool _zonesReady = false;

/// Loads the bundled IANA database once. Safe to call from every entry point.
void initLogTimezones() {
  if (_zonesReady) return;
  tzdata.initializeTimeZones();
  _zonesReady = true;
}

/// The account's zone; an empty or unknown name resolves to UTC, never the
/// device's zone.
tz.Location logLocation(String timezone) {
  initLogTimezones();
  final name = timezone.trim();
  if (name.isNotEmpty) {
    try {
      return tz.getLocation(name);
    } catch (_) {
      // Unknown IANA name: fall through to UTC.
    }
  }
  return tz.UTC;
}

/// The calendar date (year, month, day) of [instantUtc] in the account zone.
DateTime accountDate(DateTime instantUtc, String timezone) {
  final local = tz.TZDateTime.from(instantUtc.toUtc(), logLocation(timezone));
  return DateTime(local.year, local.month, local.day);
}

/// The account-local today as a civil date.
DateTime accountToday(String timezone, {DateTime? nowUtc}) =>
    accountDate(nowUtc ?? DateTime.now().toUtc(), timezone);

/// The wall-clock date and time of a UTC instant in the account zone, carried
/// in a plain DateTime (year, month, day, hour, minute). Never the phone's.
DateTime accountWallClock(DateTime instantUtc, String timezone) {
  final local = tz.TZDateTime.from(instantUtc.toUtc(), logLocation(timezone));
  return DateTime(local.year, local.month, local.day, local.hour, local.minute, local.second);
}

/// The UTC instant of the first account-local midnight strictly after
/// [afterUtc]. Handles zones whose day is 23 or 25 hours long.
DateTime nextAccountMidnight(DateTime afterUtc, String timezone) {
  final zone = logLocation(timezone);
  final after = afterUtc.toUtc();
  final local = tz.TZDateTime.from(after, zone);
  var next = tz.TZDateTime(zone, local.year, local.month, local.day + 1);
  var guard = 0;
  while (!next.toUtc().isAfter(after) && guard < 30) {
    next = next.add(const Duration(hours: 1));
    guard++;
  }
  return next.toUtc();
}

/// The RFC3339 UTC string the API sends, kept in UTC so callers can convert it
/// with [accountWallClock] rather than through the device timezone.
DateTime? parseUtcStamp(String? raw) {
  if (raw == null || raw.isEmpty) return null;
  return DateTime.tryParse(raw)?.toUtc();
}
