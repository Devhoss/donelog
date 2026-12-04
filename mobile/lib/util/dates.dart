/// Date helpers mirroring the prototype's `fmtDay`, `dowOf`, `addDays` and the
/// `YYYY-MM` month keys the Ledger and Review group by.
library;

const List<String> monthShort = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

const List<String> weekdayLong = [
  'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday',
];

const List<String> weekdayShort = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

DateTime dateOnly(DateTime d) => DateTime(d.year, d.month, d.day);

String fmtDay(DateTime d) => '${monthShort[d.month - 1]} ${d.day}';

String isoDay(DateTime d) =>
    '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

String monthKey(DateTime d) => '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}';

String monthLabel(String key) => '${monthShort[int.parse(key.substring(5)) - 1]} ${key.substring(0, 4)}';

String timeOf(DateTime d) =>
    '${d.hour.toString().padLeft(2, '0')}:${d.minute.toString().padLeft(2, '0')}';

DateTime addDays(DateTime d, int n) => DateTime(d.year, d.month, d.day + n);

int daysBetween(DateTime a, DateTime b) => dateOnly(a).difference(dateOnly(b)).inDays;

String dowName(DateTime d) => weekdayLong[d.weekday - 1];

/// Monday-first weekday index, matching the prototype's week strip.
int weekStartIndex(DateTime d) => d.weekday - 1;
