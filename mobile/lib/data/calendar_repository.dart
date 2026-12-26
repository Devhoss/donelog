import 'dart:collection';

import 'calendar_models.dart';
import 'remote_ledger.dart';

/// Bounded, in-memory, per-account range cache. Calendar ranges are never
/// written to disk; the most recent [maxEntries] windows stay in memory so
/// switching views or returning to a month does not refetch.
class CalendarRangeCache {
  CalendarRangeCache({this.maxEntries = 24}) : assert(maxEntries > 0);

  final int maxEntries;
  final LinkedHashMap<String, CalendarRange> _entries = LinkedHashMap<String, CalendarRange>();

  static String keyOf(String from, String to) => '$from|$to';

  int get length => _entries.length;

  CalendarRange? get(String from, String to) {
    final key = keyOf(from, to);
    final value = _entries.remove(key);
    if (value != null) _entries[key] = value;
    return value;
  }

  void put(CalendarRange range) {
    final key = keyOf(range.from, range.to);
    _entries.remove(key);
    _entries[key] = range;
    while (_entries.length > maxEntries) {
      _entries.remove(_entries.keys.first);
    }
  }

  bool contains(String from, String to) => _entries.containsKey(keyOf(from, to));

  void clear() => _entries.clear();
}

/// Fetches Calendar ranges for one signed-in account, validating the 731-day
/// contract before any request and remembering recent windows in memory.
class CalendarRepository {
  CalendarRepository(this.remote, {CalendarRangeCache? cache}) : cache = cache ?? CalendarRangeCache();

  final RemoteLedger remote;
  final CalendarRangeCache cache;

  Future<CalendarRange> load(String from, String to) async {
    if (!isValidCalendarRange(from, to)) {
      throw ArgumentError('Invalid calendar range $from..$to');
    }
    final cached = cache.get(from, to);
    if (cached != null) return cached;
    final range = await remote.loadCalendar(from, to);
    cache.put(range);
    return range;
  }
}
