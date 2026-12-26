import 'dart:convert';
import 'dart:io';

import 'package:donelog/data/api_client.dart';
import 'package:donelog/data/calendar_items.dart';
import 'package:donelog/data/calendar_repository.dart';
import 'package:donelog/data/models.dart';
import 'package:donelog/data/remote_ledger.dart';
import 'package:flutter_test/flutter_test.dart';

class _Recorded {
  _Recorded(this.method, this.uri, this.authorization, this.body);
  final String method;
  final Uri uri;
  final String? authorization;
  final String body;
}

typedef _Handler = Future<void> Function(HttpRequest request, String body);

/// A real loopback HTTP server so the tests drive the production [ApiClient]
/// code path (headers, query encoding, status handling, JSON decoding).
class _TestServer {
  late HttpServer _server;
  late _Handler handler;
  final List<_Recorded> requests = [];

  String get baseUrl => 'http://127.0.0.1:${_server.port}';

  Future<void> start() async {
    _server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    _server.listen((request) async {
      final body = await utf8.decoder.bind(request).join();
      requests.add(_Recorded(
        request.method,
        request.uri,
        request.headers.value(HttpHeaders.authorizationHeader),
        body,
      ));
      try {
        await handler(request, body);
      } catch (_) {
        try {
          request.response.statusCode = 500;
          await request.response.close();
        } catch (_) {}
      }
    });
  }

  Future<void> stop() => _server.close(force: true);

  static Future<void> json(HttpRequest request, int status, Object body) async {
    request.response.statusCode = status;
    request.response.headers.contentType = ContentType.json;
    request.response.write(jsonEncode(body));
    await request.response.close();
  }
}

Map<String, dynamic> _taskRow({
  required int id,
  String title = 'Task',
  String status = 'open',
  String? due,
  String? deferred,
  String? time,
  String recurrence = 'none',
  String anchor = 'fixed',
  String? end,
  String? stoppedAt,
  int? instanceOf,
  String? instanceDate,
}) =>
    {
      'id': id,
      'title': title,
      'status': status,
      'category_id': 7,
      'priority': 'none',
      'due_at': due,
      'due_time': time ?? '',
      'recurrence': recurrence,
      'recurrence_anchor': anchor,
      'recurrence_end_date': end,
      'series_stopped_at': stoppedAt,
      'deferred_until': deferred,
      'instance_of_id': instanceOf,
      'instance_date': instanceDate,
      'created_at': '2027-01-01T00:00:00Z',
    };

Map<String, dynamic> _rangePayload({String from = '2027-01-01', String to = '2027-01-31'}) => {
      'from': from,
      'to': to,
      'timezone': 'Africa/Cairo',
      'tasks': [
        _taskRow(id: 1, title: 'Pay rent', due: '2027-01-05', time: '09:30'),
        _taskRow(id: 2, title: 'Deferred', status: 'deferred', due: '2027-01-03', deferred: '2027-01-07'),
      ],
      'series': [
        {
          'root_id': 10,
          'recurrence': 'daily',
          'recurrence_anchor': 'fixed',
          'recurrence_end_date': null,
          'series_stopped_at': null,
          'root_task': _taskRow(
            id: 10,
            title: 'Water plants',
            recurrence: 'daily',
            instanceDate: '2027-01-09',
            time: '07:00',
          ),
          'latest': _taskRow(
            id: 10,
            title: 'Water plants',
            recurrence: 'daily',
            instanceDate: '2027-01-09',
            time: '07:00',
          ),
          'occurrences': [
            {'id': 10, 'instance_date': '2027-01-09', 'status': 'open'},
            {'id': 11, 'instance_date': '2027-01-11', 'status': 'done'},
          ],
        },
      ],
      'activity': [
        {
          'id': 50,
          'task_id': 1,
          'event': 'completed',
          'note': '',
          'created_at': '2027-01-01T22:30:00Z',
          'task': _taskRow(id: 1, title: 'Pay rent', due: '2027-01-05'),
        },
      ],
    };

void main() {
  late _TestServer server;

  setUp(() async {
    server = _TestServer();
    await server.start();
  });

  tearDown(() async {
    await server.stop();
  });

  test('loadCalendar authenticates, sends the range and parses the payload', () async {
    server.handler = (req, body) => _TestServer.json(req, 200, _rangePayload());
    final api = ApiClient(baseUrl: server.baseUrl, token: 't0ken');
    final remote = RemoteLedger(api);

    final range = await remote.loadCalendar('2027-01-01', '2027-01-31');

    expect(server.requests, hasLength(1));
    final request = server.requests.single;
    expect(request.method, 'GET');
    expect(request.uri.path, '/api/calendar');
    expect(request.uri.queryParameters, {'from': '2027-01-01', 'to': '2027-01-31'});
    expect(request.authorization, 'Bearer t0ken');

    expect(range.from, '2027-01-01');
    expect(range.to, '2027-01-31');
    expect(range.timezone, 'Africa/Cairo');
    expect(range.tasks.map((t) => t.id), [1, 2]);
    final deferred = range.tasks[1];
    expect(deferred.status, TaskStatus.deferred);
    expect(deferred.due, DateTime(2027, 1, 3));
    expect(deferred.deferred, DateTime(2027, 1, 7));

    final series = range.series.single;
    expect(series.rootId, 10);
    expect(series.recurrence, Recurrence.daily);
    expect(series.isCompletionAnchor, isFalse);
    expect(series.isStopped, isFalse);
    expect(series.latest?.instanceDate, DateTime(2027, 1, 9));
    expect(series.occurrences.map((o) => o.instanceDate), ['2027-01-09', '2027-01-11']);

    final activity = range.activity.single;
    expect(activity.id, 50);
    expect(activity.event, 'completed');
    expect(activity.createdAtUtc, DateTime.utc(2027, 1, 1, 22, 30));
    expect(activity.task.title, 'Pay rent');
  });

  test('fetched payload feeds placement, account-timezone history and forecasts', () async {
    server.handler = (req, body) => _TestServer.json(req, 200, _rangePayload());
    final api = ApiClient(baseUrl: server.baseUrl, token: 't0ken');
    final range = await RemoteLedger(api).loadCalendar('2027-01-01', '2027-01-31');

    final items = buildCalendarItems(range, timezone: range.timezone, today: '2027-01-01');

    final schedule = items.where((i) => i.layer == CalendarLayer.schedule).toList();
    expect(schedule.map((i) => i.date), ['2027-01-05', '2027-01-07']);
    expect(deferredFromDate(schedule[1].task), '2027-01-03');

    final history = items.singleWhere((i) => i.layer == CalendarLayer.history);
    expect(history.date, '2027-01-02');
    expect(history.time, '00:30');
    expect(history.status, CalendarItemStatus.done);

    final forecast = items.where((i) => i.layer == CalendarLayer.forecast).toList();
    expect(forecast.map((i) => i.date), [
      for (var d = 10; d <= 31; d++)
        if (d != 11) '2027-01-${d.toString().padLeft(2, '0')}',
    ]);
    expect(forecast.first.provisional, isFalse);
    expect(forecast.first.time, '07:00');
    expect(forecast.every((i) => i.key.startsWith('proj:10:')), isTrue);
  });

  test('repository serves cache hits, refetches after a clear and leaves failures uncached', () async {
    var calls = 0;
    var fail = false;
    server.handler = (req, body) async {
      if (req.uri.path != '/api/calendar') return _TestServer.json(req, 404, {'error': 'not found'});
      calls++;
      if (fail) return _TestServer.json(req, 500, {'error': 'calendar unavailable'});
      return _TestServer.json(req, 200, _rangePayload());
    };
    final repository = CalendarRepository(RemoteLedger(ApiClient(baseUrl: server.baseUrl, token: 't0ken')));

    final first = await repository.load('2027-01-01', '2027-01-31');
    final second = await repository.load('2027-01-01', '2027-01-31');
    expect(identical(first, second), isTrue);
    expect(calls, 1);

    fail = true;
    repository.cache.clear();
    await expectLater(
      repository.load('2027-01-01', '2027-01-31'),
      throwsA(isA<ApiException>().having((e) => e.message, 'message', 'calendar unavailable')),
    );
    expect(calls, 2);
    expect(repository.cache.contains('2027-01-01', '2027-01-31'), isFalse);

    fail = false;
    final third = await repository.load('2027-01-01', '2027-01-31');
    expect(third.from, '2027-01-01');
    expect(calls, 3);
    expect(repository.cache.contains('2027-01-01', '2027-01-31'), isTrue);
  });

  test('cache is keyed per window and evicts the oldest window', () async {
    server.handler = (req, body) => _TestServer.json(
          req,
          200,
          _rangePayload(
            from: req.uri.queryParameters['from'] ?? '2027-01-01',
            to: req.uri.queryParameters['to'] ?? '2027-01-31',
          ),
        );
    final repository = CalendarRepository(
      RemoteLedger(ApiClient(baseUrl: server.baseUrl, token: 't0ken')),
      cache: CalendarRangeCache(maxEntries: 2),
    );

    await repository.load('2027-01-01', '2027-01-31');
    await repository.load('2027-02-01', '2027-02-28');
    await repository.load('2027-01-01', '2027-01-31');
    expect(server.requests, hasLength(2));
    await repository.load('2027-03-01', '2027-03-31');
    expect(repository.cache.contains('2027-02-01', '2027-02-28'), isFalse);
    expect(repository.cache.contains('2027-01-01', '2027-01-31'), isTrue);
    expect(repository.cache.contains('2027-03-01', '2027-03-31'), isTrue);
  });

  test('rejects an invalid range before any request, accepts the 731-day boundary', () async {
    server.handler = (req, body) => _TestServer.json(req, 200, _rangePayload(from: '2024-01-01', to: '2026-01-01'));
    final repository = CalendarRepository(RemoteLedger(ApiClient(baseUrl: server.baseUrl, token: 't0ken')));

    await expectLater(repository.load('2024-01-01', '2026-01-02'), throwsArgumentError);
    await expectLater(repository.load('2027-02-01', '2027-01-01'), throwsArgumentError);
    await expectLater(repository.load('2027-02-30', '2027-03-01'), throwsArgumentError);
    expect(server.requests, isEmpty);

    final accepted = await repository.load('2024-01-01', '2026-01-01');
    expect(accepted.to, '2026-01-01');
    expect(server.requests, hasLength(1));
    expect(server.requests.single.uri.queryParameters['to'], '2026-01-01');
  });

  test('server errors surface as ApiException with the server message', () async {
    server.handler = (req, body) => _TestServer.json(req, 400, {'error': 'range too wide'});
    final api = ApiClient(baseUrl: server.baseUrl, token: 't0ken');
    await expectLater(
      api.calendar('2024-01-01', '2026-01-02'),
      throwsA(isA<ApiException>()
          .having((e) => e.message, 'message', 'range too wide')
          .having((e) => e.status, 'status', 400)),
    );
  });

  test('a missing token sends no Authorization header', () async {
    server.handler = (req, body) => _TestServer.json(req, 401, {'error': 'not signed in'});
    final api = ApiClient(baseUrl: server.baseUrl);
    await expectLater(api.calendar('2027-01-01', '2027-01-31'), throwsA(isA<ApiException>()));
    expect(server.requests.single.authorization, isNull);
  });

  test('task creation sends recurrence_anchor and recurrence_end_date on the wire', () async {
    server.handler = (req, body) async {
      if (req.uri.path == '/api/tasks' && req.method == 'POST') {
        final decoded = jsonDecode(body) as Map<String, dynamic>;
        return _TestServer.json(req, 201, {
          'task': {
            'id': 99,
            'title': decoded['title'],
            'status': 'open',
            'created_at': '2027-01-01T00:00:00Z',
          },
        });
      }
      return _TestServer.json(req, 404, {'error': 'not found'});
    };
    final remote = RemoteLedger(ApiClient(baseUrl: server.baseUrl, token: 't0ken'));

    await remote.create(
      title: 'Water plants',
      due: DateTime(2027, 1, 10),
      rec: Recurrence.weekly,
      recurrenceAnchor: 'completion',
      recurrenceEnd: DateTime(2027, 3, 1),
    );
    await remote.create(title: 'One-off');
    await remote.create(title: 'Fixed monthly', rec: Recurrence.monthly, recurrenceAnchor: 'fixed');

    expect(server.requests, hasLength(3));
    for (final r in server.requests) {
      expect(r.method, 'POST');
      expect(r.uri.path, '/api/tasks');
      expect(r.authorization, 'Bearer t0ken');
    }

    final recurring = jsonDecode(server.requests[0].body) as Map<String, dynamic>;
    expect(recurring['title'], 'Water plants');
    expect(recurring['due_at'], '2027-01-10');
    expect(recurring['recurrence'], 'weekly');
    expect(recurring['recurrence_anchor'], 'completion');
    expect(recurring['recurrence_end_date'], '2027-03-01');

    final oneOff = jsonDecode(server.requests[1].body) as Map<String, dynamic>;
    expect(oneOff['recurrence'], 'none');
    expect(oneOff.containsKey('recurrence_anchor'), isFalse);
    expect(oneOff.containsKey('recurrence_end_date'), isFalse);

    final fixed = jsonDecode(server.requests[2].body) as Map<String, dynamic>;
    expect(fixed['recurrence'], 'monthly');
    expect(fixed['recurrence_anchor'], 'fixed');
    expect(fixed.containsKey('recurrence_end_date'), isFalse);
  });
}
