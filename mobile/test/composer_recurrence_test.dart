import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'package:donelog/data/api_client.dart';
import 'package:donelog/data/app_store.dart';
import 'package:donelog/data/calendar_models.dart';
import 'package:donelog/data/capture_parse.dart';
import 'package:donelog/data/models.dart';
import 'package:donelog/data/remote_ledger.dart';
import 'package:donelog/data/recurrence_math.dart';
import 'package:donelog/data/session.dart';
import 'package:donelog/main.dart';
import 'package:donelog/util/dates.dart';
import 'package:donelog/widgets/common.dart';
import 'package:donelog/widgets/side_menu.dart';

class _CreatedTask {
  _CreatedTask({
    required this.title,
    required this.due,
    required this.rec,
    required this.anchor,
    required this.end,
  });

  final String title;
  final DateTime? due;
  final Recurrence rec;
  final String anchor;
  final DateTime? end;
}

class _RecordingRemote extends RemoteLedger {
  _RecordingRemote() : super(ApiClient(baseUrl: 'http://127.0.0.1:1'));

  final StreamController<void> _events = StreamController<void>();
  final List<_CreatedTask> created = [];

  @override
  Stream<void> events() => _events.stream;

  @override
  Future<RemoteSnapshot> load() async => RemoteSnapshot(
        categories: [],
        tasks: [],
        ledger: [],
        settings: const RemoteSettings(),
        user: const ApiUser(id: 1, email: 'qa@example.com', username: 'qa', timezone: 'Africa/Cairo'),
      );

  @override
  Future<CalendarRange> loadCalendar(String from, String to) async =>
      CalendarRange(from: from, to: to, timezone: 'Africa/Cairo');

  @override
  Future<void> create({
    required String title,
    int? cat,
    DateTime? due,
    String time = '',
    bool flag = false,
    bool remind = false,
    Recurrence rec = Recurrence.none,
    String recurrenceAnchor = 'fixed',
    DateTime? recurrenceEnd,
  }) async {
    created.add(_CreatedTask(
      title: title,
      due: due,
      rec: rec,
      anchor: recurrenceAnchor,
      end: recurrenceEnd,
    ));
  }
}

Future<_RecordingRemote> _openCalendarComposer(WidgetTester tester) async {
  final remote = _RecordingRemote();
  final store = AppStore();
  await tester.runAsync(() => store.attachRemote(remote));
  await tester.pumpWidget(DoneLogApp(store: store, session: SessionController.preview()));
  await tester.pumpAndSettle();

  await tester.tap(find.byKey(const Key('menu-button')));
  await tester.pumpAndSettle();
  await tester.tap(find.descendant(of: find.byType(SideMenu), matching: find.text('Calendar')));
  await tester.pumpAndSettle();
  await tester.tap(find.descendant(of: find.byKey(const Key('open-calendar')), matching: find.text('Open Calendar')));
  await tester.pumpAndSettle();

  await tester.tap(find.byKey(const Key('calendar-add')));
  await tester.pumpAndSettle();
  return remote;
}

AppStore _store(WidgetTester tester) => tester.widget<AppScope>(find.byType(AppScope)).notifier!;

Future<void> _disposeApp(WidgetTester tester) async {
  await tester.pumpWidget(const SizedBox());
  await tester.pump(const Duration(seconds: 8));
}

Finder get _composerField => find.byType(TextField).first;

void main() {
  testWidgets('calendar date prefills the composer and defaults to a fixed anchor', (tester) async {
    final remote = await _openCalendarComposer(tester);
    final store = _store(tester);
    final phrase = captureDatePhrase(store.today, store.today);

    expect(find.text('NEW RECORD'), findsOneWidget);
    expect(tester.widget<TextField>(_composerField).controller!.text.trim(), phrase);

    await tester.enterText(_composerField, 'Water plants weekly $phrase');
    await tester.pumpAndSettle();
    expect(find.text('NEXT INSTANCE'), findsOneWidget);
    expect(find.text('SERIES ENDS'), findsOneWidget);

    await tester.tap(find.text('Log it'));
    await tester.pumpAndSettle();

    expect(remote.created, hasLength(1));
    final created = remote.created.single;
    expect(created.title, 'Water plants');
    expect(created.rec, Recurrence.weekly);
    expect(created.anchor, 'fixed');
    expect(created.end, isNull);
    expect(created.due, store.today);

    await _disposeApp(tester);
  });

  testWidgets('completion anchor and an end date reach the create request', (tester) async {
    final remote = await _openCalendarComposer(tester);
    final store = _store(tester);
    final phrase = captureDatePhrase(store.today, store.today);

    await tester.enterText(_composerField, 'Water plants weekly $phrase');
    await tester.pumpAndSettle();
    await tester.tap(find.text('from completion'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('In 1 month'));
    await tester.pumpAndSettle();

    final expectedEnd = DateTime.parse(addCivilDate(isoDay(store.today), months: 1));
    expect(find.text('${monthShort[expectedEnd.month - 1]} ${expectedEnd.day}, ${expectedEnd.year}'), findsOneWidget);

    await tester.tap(find.text('Log it'));
    await tester.pumpAndSettle();

    expect(remote.created, hasLength(1));
    final created = remote.created.single;
    expect(created.anchor, 'completion');
    expect(created.end, expectedEnd);
    expect(created.due, store.today);
    expect(created.end!.isBefore(created.due!), isFalse);

    await _disposeApp(tester);
  });

  testWidgets('clearing the end date omits it from the create request', (tester) async {
    final remote = await _openCalendarComposer(tester);
    final store = _store(tester);
    final phrase = captureDatePhrase(store.today, store.today);

    await tester.enterText(_composerField, 'Water plants weekly $phrase');
    await tester.pumpAndSettle();
    await tester.tap(find.text('In 1 week'));
    await tester.pumpAndSettle();
    expect(find.text('No end date'), findsOneWidget);
    await tester.tap(find.text('No end date'));
    await tester.pumpAndSettle();
    expect(find.text('No end date'), findsNothing);
    expect(find.text('optional'), findsOneWidget);

    await tester.tap(find.text('Log it'));
    await tester.pumpAndSettle();

    expect(remote.created, hasLength(1));
    expect(remote.created.single.end, isNull);

    await _disposeApp(tester);
  });

  testWidgets('an end date before the first repeat blocks submission', (tester) async {
    final remote = await _openCalendarComposer(tester);
    final store = _store(tester);
    final phrase = captureDatePhrase(store.today, store.today);

    await tester.enterText(_composerField, 'Water plants weekly $phrase');
    await tester.pumpAndSettle();
    await tester.tap(find.text('In 1 week'));
    await tester.pumpAndSettle();

    final laterPhrase = captureDatePhrase(addDays(store.today, 30), store.today);
    await tester.enterText(_composerField, 'Water plants weekly $laterPhrase');
    await tester.pumpAndSettle();

    expect(find.text('End date is before the first repeat.'), findsOneWidget);
    final logButton = tester.widget<LogButton>(find.widgetWithText(LogButton, 'Log it'));
    expect(logButton.enabled, isFalse);

    await tester.tap(find.text('Log it'));
    await tester.pumpAndSettle();
    expect(remote.created, isEmpty);
    expect(find.text('NEW RECORD'), findsOneWidget);

    await _disposeApp(tester);
  });

  testWidgets('no repeat leaves the anchor and end-date controls hidden', (tester) async {
    final remote = await _openCalendarComposer(tester);
    final store = _store(tester);
    final phrase = captureDatePhrase(store.today, store.today);

    await tester.enterText(_composerField, 'Pay rent $phrase');
    await tester.pumpAndSettle();
    expect(find.text('NEXT INSTANCE'), findsNothing);
    expect(find.text('SERIES ENDS'), findsNothing);

    await tester.tap(find.text('Log it'));
    await tester.pumpAndSettle();

    expect(remote.created, hasLength(1));
    final created = remote.created.single;
    expect(created.rec, Recurrence.none);
    expect(created.anchor, 'fixed');
    expect(created.end, isNull);
    expect(created.due, store.today);

    await _disposeApp(tester);
  });
}
