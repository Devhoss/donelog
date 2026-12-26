/// Pure date-only recurrence arithmetic on UTC civil dates.
///
/// Mirrors Go's `time.AddDate` behaviour used by `Store.nextInstanceDate`:
/// fields are added and then normalised, so Jan 31 + 1 month is Mar 3 and the
/// next step chains from that result. Never touches the device timezone.
library;

import 'models.dart';

final RegExp _civilDateRx = RegExp(r'^(\d{4})-(\d{2})-(\d{2})$');

/// The UTC-midnight DateTime for a real `YYYY-MM-DD` string, or null.
DateTime? parseCivilDate(String? value) {
  if (value == null) return null;
  final m = _civilDateRx.firstMatch(value);
  if (m == null) return null;
  final y = int.parse(m.group(1)!);
  final mo = int.parse(m.group(2)!);
  final d = int.parse(m.group(3)!);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  final dt = DateTime.utc(y, mo, d);
  if (dt.year != y || dt.month != mo || dt.day != d) return null;
  return dt;
}

bool isValidCivilDate(String? value) => parseCivilDate(value) != null;

String formatCivilDate(DateTime date) =>
    '${date.year.toString().padLeft(4, '0')}-${date.month.toString().padLeft(2, '0')}-${date.day.toString().padLeft(2, '0')}';

String civilDateOf(DateTime date) => formatCivilDate(date);

/// Go-style AddDate on a date string; returns the input unchanged when it is
/// not a real date.
String addCivilDate(String date, {int years = 0, int months = 0, int days = 0}) {
  final d = parseCivilDate(date);
  if (d == null) return date;
  return formatCivilDate(DateTime.utc(d.year + years, d.month + months, d.day + days));
}

/// The next occurrence date for [recurrence] after [date].
String? nextRecurrenceDate(Recurrence recurrence, String date) {
  if (!isValidCivilDate(date)) return null;
  switch (recurrence) {
    case Recurrence.daily:
      return addCivilDate(date, days: 1);
    case Recurrence.weekly:
      return addCivilDate(date, days: 7);
    case Recurrence.monthly:
      return addCivilDate(date, months: 1);
    case Recurrence.yearly:
      return addCivilDate(date, years: 1);
    case Recurrence.none:
      return null;
  }
}

/// Whole days from [from] to [to]; null when either is not a real date.
int? civilDayDifference(String from, String to) {
  final a = parseCivilDate(from);
  final b = parseCivilDate(to);
  if (a == null || b == null) return null;
  return b.difference(a).inDays;
}

/// Days after [date]; null on an invalid date.
String? addCivilDays(String date, int days) {
  if (!isValidCivilDate(date)) return null;
  return addCivilDate(date, days: days);
}

/// Whole months from the (year, month) of [from] to [to].
int monthsBetweenDates(String from, String to) {
  final a = parseCivilDate(from);
  final b = parseCivilDate(to);
  if (a == null || b == null) return 0;
  return (b.year - a.year) * 12 + (b.month - a.month);
}
