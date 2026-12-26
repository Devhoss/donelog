import 'dart:async';

import 'package:donelog/data/api_client.dart';
import 'package:donelog/data/app_store.dart';
import 'package:donelog/data/calendar_models.dart';
import 'package:donelog/data/calendar_repository.dart';
import 'package:donelog/data/models.dart';
import 'package:donelog/data/remote_ledger.dart';
import 'package:flutter_test/flutter_test.dart';

class _FakeApi extends ApiClient {
  _FakeApi() : super(baseUrl: 'http://127.0.0.1:1');

  final List<Map<String, Object?>> createBodies = [];
  final List<String> calendarCalls = [];

  @override
  Future<Map<String, dynamic>> createTask(Map<String, Object?> body) async {
    createBodies.add(body);
    return {'id': 1, 'title': body['title'], 'status': 'open'};
  }

  @override
  Future<Map<String, dynamic>> calendar(String from, String to) async {
    calendarCalls.add('$from|$to');
    return {
      'from': from,
      'to': to,
      'timezone': 'Africa/Cairo',
      'tasks': const [],
      'series': const [],
      'activity': const [],
    };
  }
}

class _SnapshotRemote extends RemoteLedger {
  _SnapshotRemote() : super(ApiClient(baseUrl: 'http://127.0.0.1:1'));

  int calendarCalls = 0;
  int loadCalls = 0;

  final StreamController<void> _events = StreamController<void>();

  @override
  Stream<void> events() => _events.stream;

  @override
  Future<RemoteSnapshot> load() async {
    loadCalls++;
    return const RemoteSnapshot(
      categories: [],
      tasks: [],
      ledger: [],
      settings: RemoteSettings(),
      user: ApiUser(id: 1, email: 'qa@example.com', username: 'qa', timezone: 'Africa/Cairo'),
    );
  }

  @override
  Future<CalendarRange> loadCalendar(String from, String to) async {
    calendarCalls++;
    return CalendarRange(from: from, to: to, timezone: 'Africa/Cairo');
  }
}

void main() {
  group('CalendarRepository', () {
    test('rejects a range the server would reject, without calling the API', () async {
      final api = _FakeApi();
      final repository = CalendarRepository(RemoteLedger(api));
      await expectLater(repository.load('2024-01-01', '2026-01-02'), throwsArgumentError);
      expect(api.calendarCalls, isEmpty);

      final max = await repository.load('2024-01-01', '2026-01-01');
      expect(max.from, '2024-01-01');
      expect(max.to, '2026-01-01');
      expect(api.calendarCalls, ['2024-01-01|2026-01-01']);
    });

    test('serves a repeated range from the in-memory cache', () async {
      final api = _FakeApi();
      final repository = CalendarRepository(RemoteLedger(api));
      final first = await repository.load('2027-01-01', '2027-01-31');
      final second = await repository.load('2027-01-01', '2027-01-31');
      expect(identical(first, second), isTrue);
      expect(api.calendarCalls, hasLength(1));
      expect(repository.cache.length, 1);
    });
  });

  group('RemoteLedger calendar writes', () {
    test('create sends recurrence_anchor and recurrence_end_date only for recurring tasks', () async {
      final api = _FakeApi();
      final remote = RemoteLedger(api);
      await remote.create(
        title: 'Water plants',
        due: DateTime(2027, 1, 10),
        rec: Recurrence.weekly,
        recurrenceAnchor: 'completion',
        recurrenceEnd: DateTime(2027, 3, 1),
      );
      await remote.create(title: 'One-off');
      await remote.create(
        title: 'Monthly fixed',
        rec: Recurrence.monthly,
        recurrenceAnchor: 'fixed',
      );

      final first = api.createBodies[0];
      expect(first['recurrence'], 'weekly');
      expect(first['recurrence_anchor'], 'completion');
      expect(first['recurrence_end_date'], '2027-03-01');
      expect(first['due_at'], '2027-01-10');

      final oneOff = api.createBodies[1];
      expect(oneOff['recurrence'], 'none');
      expect(oneOff.containsKey('recurrence_anchor'), isFalse);
      expect(oneOff.containsKey('recurrence_end_date'), isFalse);

      final fixed = api.createBodies[2];
      expect(fixed['recurrence_anchor'], 'fixed');
      expect(fixed.containsKey('recurrence_end_date'), isFalse);
    });
  });

  group('AppStore account-today rollover', () {
    test('today follows the account timezone at midnight, not the device clock', () {
      final store = AppStore(today: DateTime(2026, 1, 1));
      store.timezone = 'Asia/Tokyo';

      store.refreshToday(nowUtc: DateTime.utc(2027, 1, 1, 14, 59));
      expect(store.today, DateTime(2027, 1, 1));

      store.refreshToday(nowUtc: DateTime.utc(2027, 1, 1, 15, 0));
      expect(store.today, DateTime(2027, 1, 2));

      store.timezone = 'America/New_York';
      store.refreshToday(nowUtc: DateTime.utc(2027, 1, 1, 15, 0));
      expect(store.today, DateTime(2027, 1, 1));

      store.dispose();
    });

    test('notifies listeners only when the account day changes', () {
      final store = AppStore(today: DateTime(2027, 1, 1));
      store.timezone = 'UTC';
      var notifications = 0;
      store.addListener(() => notifications++);
      store.refreshToday(nowUtc: DateTime.utc(2027, 1, 1, 23, 59));
      expect(notifications, 0);
      store.refreshToday(nowUtc: DateTime.utc(2027, 1, 2, 0, 0));
      expect(store.today, DateTime(2027, 1, 2));
      expect(notifications, 1);
      store.dispose();
    });

    test('loadCalendarRange returns null without a signed-in remote', () async {
      final store = AppStore(today: DateTime(2027, 1, 1));
      expect(await store.loadCalendarRange('2027-01-01', '2027-01-31'), isNull);
      expect(store.calendar, isNull);
      store.dispose();
    });
  });

  group('AppStore calendar cache', () {
    test('a ledger reload clears cached ranges and bumps the revision', () async {
      final remote = _SnapshotRemote();
      final store = AppStore(today: DateTime(2027, 1, 1));
      await store.attachRemote(remote);
      expect(store.dataRevision, 1);

      final first = await store.loadCalendarRange('2027-01-01', '2027-01-31');
      expect(first, isNotNull);
      expect(remote.calendarCalls, 1);
      await store.loadCalendarRange('2027-01-01', '2027-01-31');
      expect(remote.calendarCalls, 1);

      await store.refresh();
      expect(store.dataRevision, 2);
      expect(store.calendar!.cache.length, 0);

      final afterWrite = await store.loadCalendarRange('2027-01-01', '2027-01-31');
      expect(afterWrite, isNotNull);
      expect(remote.calendarCalls, 2);

      store.detachRemote();
      store.dispose();
    });
  });

  group('max range constant', () {
    test('matches the backend contract', () {
      expect(maxCalendarRangeDays, 731);
      expect(civilDays('2024-01-01', '2026-01-01'), maxCalendarRangeDays);
    });
  });
}

int civilDays(String from, String to) => DateTime.parse(to).difference(DateTime.parse(from)).inDays;
