import 'package:donelog/data/calendar_items.dart';
import 'package:donelog/data/calendar_models.dart';
import 'package:donelog/data/calendar_repository.dart';
import 'package:donelog/data/models.dart';
import 'package:flutter_test/flutter_test.dart';

Map<String, dynamic> _row({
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
  String? createdAt = '2027-01-01T00:00:00Z',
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
      'created_at': createdAt,
    };

void main() {
  group('range contract', () {
    test('731-day difference is accepted, 732 is rejected', () {
      expect(isValidCalendarRange('2024-01-01', '2026-01-01'), isTrue);
      expect(isValidCalendarRange('2024-01-01', '2026-01-02'), isFalse);
      expect(isValidCalendarRange('2027-01-01', '2027-01-01'), isTrue);
    });

    test('reversed, malformed and impossible dates are rejected', () {
      expect(isValidCalendarRange('2027-02-01', '2027-01-01'), isFalse);
      expect(isValidCalendarRange('2027-02-30', '2027-03-01'), isFalse);
      expect(isValidCalendarRange('2027-1-1', '2027-01-31'), isFalse);
      expect(isValidCalendarRange('', '2027-01-31'), isFalse);
    });
  });

  group('payload parsing', () {
    test('CalendarRange.fromJson reads tasks, series, occurrences and activity', () {
      final range = CalendarRange.fromJson({
        'from': '2027-01-01',
        'to': '2027-01-31',
        'timezone': 'Africa/Cairo',
        'tasks': [
          _row(id: 1, title: 'Pay rent', due: '2027-01-05', time: '09:30'),
          _row(id: 2, title: 'Deferred', status: 'deferred', due: '2027-01-03', deferred: '2027-01-07'),
        ],
        'series': [
          {
            'root_id': 10,
            'recurrence': 'weekly',
            'recurrence_anchor': 'fixed',
            'recurrence_end_date': '2027-03-01',
            'series_stopped_at': null,
            'root_task': _row(
              id: 10,
              title: 'Water plants',
              recurrence: 'weekly',
              instanceDate: '2027-01-02',
              time: '07:00',
            ),
            'latest': _row(
              id: 11,
              title: 'Water plants',
              recurrence: 'weekly',
              instanceOf: 10,
              instanceDate: '2027-01-09',
              time: '07:00',
            ),
            'occurrences': [
              {'id': 11, 'instance_date': '2027-01-09', 'status': 'open'},
              {'id': 12, 'instance_date': '2027-01-16', 'status': 'done'},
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
            'task': _row(id: 1, title: 'Pay rent', due: '2027-01-05'),
          },
        ],
      });

      expect(range.timezone, 'Africa/Cairo');
      expect(range.tasks, hasLength(2));
      expect(range.tasks[1].deferred, DateTime(2027, 1, 7));
      final series = range.series.single;
      expect(series.rootId, 10);
      expect(series.recurrence, Recurrence.weekly);
      expect(series.recurrenceEndDate, '2027-03-01');
      expect(series.latest?.instanceOfId, 10);
      expect(series.latest?.instanceDate, DateTime(2027, 1, 9));
      expect(series.occurrences.map((o) => o.instanceDate), ['2027-01-09', '2027-01-16']);
      expect(series.isStopped, isFalse);
      final activity = range.activity.single;
      expect(activity.event, 'completed');
      expect(activity.createdAtUtc, DateTime.utc(2027, 1, 1, 22, 30));
      expect(activity.task.title, 'Pay rent');
      expect(range.seriesForTask(range.tasks.first), isNull);
    });

    test('series anchor falls back to the root task only when missing', () {
      CalendarSeries parse(Object? seriesAnchor, String rootAnchor) => CalendarSeries.fromJson({
            'root_id': 10,
            'recurrence': 'weekly',
            'recurrence_anchor': seriesAnchor,
            'root_task': _row(id: 10, recurrence: 'weekly', anchor: rootAnchor),
            'latest': _row(id: 10, recurrence: 'weekly', anchor: rootAnchor, instanceDate: '2027-01-09'),
            'occurrences': const [],
          });

      expect(parse(null, 'completion').isCompletionAnchor, isTrue);
      expect(parse('fixed', 'completion').isCompletionAnchor, isFalse);
      expect(parse('completion', 'fixed').isCompletionAnchor, isTrue);
      expect(parse(null, 'fixed').isCompletionAnchor, isFalse);
      expect(parse(null, 'nonsense').isCompletionAnchor, isFalse);
    });

    test('a stopped series reports stopped', () {
      final series = CalendarSeries.fromJson({
        'root_id': 10,
        'recurrence': 'daily',
        'recurrence_anchor': 'fixed',
        'series_stopped_at': '2027-01-05T10:00:00Z',
        'root_task': _row(id: 10, recurrence: 'daily'),
        'latest': _row(id: 10, recurrence: 'daily', instanceDate: '2027-01-05'),
        'occurrences': const [],
      });
      expect(series.isStopped, isTrue);
    });
  });

  group('placement', () {
    test('schedulePlacementDate follows deferred_until else due_at', () {
      final open = Task(id: 1, title: 'a', status: TaskStatus.open, due: DateTime(2027, 1, 5), created: DateTime(2027));
      final deferred = Task(
        id: 2,
        title: 'b',
        status: TaskStatus.deferred,
        due: DateTime(2027, 1, 3),
        deferred: DateTime(2027, 1, 7),
        created: DateTime(2027),
      );
      final dateless = Task(id: 3, title: 'c', status: TaskStatus.open, created: DateTime(2027));
      final deferredNoDate = Task(id: 4, title: 'd', status: TaskStatus.deferred, created: DateTime(2027));
      expect(schedulePlacementDate(open), '2027-01-05');
      expect(schedulePlacementDate(deferred), '2027-01-07');
      expect(deferredFromDate(deferred), '2027-01-03');
      expect(schedulePlacementDate(dateless), isNull);
      expect(schedulePlacementDate(deferredNoDate), isNull);
    });

    test('validCalendarTime accepts only 24h HH:MM', () {
      expect(validCalendarTime('09:30'), '09:30');
      expect(validCalendarTime('23:59'), '23:59');
      expect(validCalendarTime('24:00'), isNull);
      expect(validCalendarTime('9:30'), isNull);
      expect(validCalendarTime(''), isNull);
      expect(validCalendarTime(null), isNull);
    });
  });

  group('buildCalendarItems', () {
    CalendarRange payload() => CalendarRange.fromJson({
          'from': '2027-01-01',
          'to': '2027-01-31',
          'timezone': 'Africa/Cairo',
          'tasks': [
            _row(id: 1, title: 'Pay rent', due: '2027-01-05', time: '09:30'),
            _row(id: 2, title: 'Deferred', status: 'deferred', due: '2027-01-03', deferred: '2027-01-07'),
            _row(id: 3, title: 'No date'),
            _row(id: 4, title: 'Deferred without date', status: 'deferred'),
          ],
          'series': [
            {
              'root_id': 10,
              'recurrence': 'daily',
              'recurrence_anchor': 'fixed',
              'recurrence_end_date': null,
              'series_stopped_at': null,
              'root_task': _row(
                id: 10,
                title: 'Water plants',
                recurrence: 'daily',
                instanceDate: '2027-01-10',
                time: '07:00',
              ),
              'latest': _row(
                id: 10,
                title: 'Water plants',
                recurrence: 'daily',
                instanceDate: '2027-01-10',
                time: '07:00',
              ),
              'occurrences': [
                {'id': 10, 'instance_date': '2027-01-12', 'status': 'done'},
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
              'task': _row(id: 1, title: 'Pay rent'),
            },
            {
              'id': 51,
              'task_id': 1,
              'event': 'created',
              'note': '',
              'created_at': '2027-01-02T08:00:00Z',
              'task': _row(id: 1, title: 'Pay rent'),
            },
            {
              'id': 52,
              'task_id': 2,
              'event': 'deferred',
              'note': '',
              'created_at': '2027-01-03T10:00:00Z',
              'task': _row(id: 2, title: 'Deferred'),
            },
          ],
        });

    test('places schedule, account-timezone history and forecasts', () {
      final items = buildCalendarItems(payload(), timezone: 'Africa/Cairo', today: '2027-01-01');

      final schedule = items.where((i) => i.layer == CalendarLayer.schedule).toList();
      expect(schedule.map((i) => i.title), ['Pay rent', 'Deferred']);
      expect(schedule.map((i) => i.date), ['2027-01-05', '2027-01-07']);
      expect(schedule.first.time, '09:30');
      expect(schedule[1].status, CalendarItemStatus.deferred);
      expect(schedule[1].task.status, TaskStatus.deferred);

      final history = items.where((i) => i.layer == CalendarLayer.history).toList();
      expect(history.map((i) => i.activity!.event), ['completed', 'deferred']);
      final completed = history.firstWhere((i) => i.activity!.event == 'completed');
      expect(completed.date, '2027-01-02');
      expect(completed.time, '00:30');
      expect(completed.status, CalendarItemStatus.done);

      final forecasts = items.where((i) => i.layer == CalendarLayer.forecast).toList();
      expect(forecasts.map((i) => i.date), [
        for (var d = 11; d <= 31; d++)
          if (d != 12) '2027-01-${d.toString().padLeft(2, '0')}',
      ]);
      for (final f in forecasts) {
        expect(f.provisional, isFalse);
        expect(f.seriesRootId, 10);
        expect(f.time, '07:00');
      }
      for (var i = 1; i < items.length; i++) {
        expect(items[i - 1].date.compareTo(items[i].date) <= 0, isTrue);
      }
    });

    test('falls back to in-memory tasks for schedule placement', () {
      final range = CalendarRange.fromJson({
        'from': '2027-01-01',
        'to': '2027-01-31',
        'timezone': 'UTC',
        'tasks': const [],
        'series': const [],
        'activity': const [],
      });
      final fallback = Task(
        id: 90,
        title: 'From memory',
        status: TaskStatus.open,
        due: DateTime(2027, 1, 20),
        time: '11:00',
        created: DateTime(2027),
      );
      final items = buildCalendarItems(range, fallbackTasks: [fallback]);
      expect(items, hasLength(1));
      expect(items.single.title, 'From memory');
      expect(items.single.date, '2027-01-20');
    });

    test('malformed or reversed ranges produce no items', () {
      Task fallback() => Task(
            id: 92,
            title: 'First of March',
            status: TaskStatus.open,
            due: DateTime(2027, 3, 1),
            created: DateTime(2027),
          );
      expect(
        buildCalendarItems(
          const CalendarRange(from: '2027-02-30', to: '2027-03-01', timezone: 'UTC'),
          fallbackTasks: [fallback()],
        ),
        isEmpty,
      );
      expect(
        buildCalendarItems(
          const CalendarRange(from: '2027-03-01', to: '2027-02-01', timezone: 'UTC'),
          fallbackTasks: [fallback()],
        ),
        isEmpty,
      );
      expect(
        buildCalendarItems(
          const CalendarRange(from: '2027-03-01', to: '2027-03-01', timezone: 'UTC'),
          fallbackTasks: [fallback()],
        ),
        hasLength(1),
      );
    });

    test('items outside the range are excluded', () {
      final fallback = Task(
        id: 91,
        title: 'Outside',
        status: TaskStatus.open,
        due: DateTime(2027, 2, 1),
        created: DateTime(2027),
      );
      final range = CalendarRange.fromJson({
        'from': '2027-01-01',
        'to': '2027-01-31',
        'timezone': 'UTC',
      });
      expect(buildCalendarItems(range, fallbackTasks: [fallback]), isEmpty);
    });
  });

  group('CalendarRangeCache', () {
    CalendarRange range(String from, String to) =>
        CalendarRange(from: from, to: to, timezone: 'UTC');

    test('evicts the oldest entry beyond its bound and refreshes recency', () {
      final cache = CalendarRangeCache(maxEntries: 2);
      cache.put(range('2027-01-01', '2027-01-31'));
      cache.put(range('2027-02-01', '2027-02-28'));
      expect(cache.get('2027-01-01', '2027-01-31'), isNotNull);
      cache.put(range('2027-03-01', '2027-03-31'));
      expect(cache.length, 2);
      expect(cache.contains('2027-01-01', '2027-01-31'), isTrue);
      expect(cache.contains('2027-02-01', '2027-02-28'), isFalse);
      expect(cache.contains('2027-03-01', '2027-03-31'), isTrue);
      cache.clear();
      expect(cache.length, 0);
    });
  });
}
