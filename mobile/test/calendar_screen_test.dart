import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'package:donelog/data/api_client.dart';
import 'package:donelog/data/app_store.dart';
import 'package:donelog/data/calendar_models.dart';
import 'package:donelog/data/models.dart';
import 'package:donelog/data/remote_ledger.dart';
import 'package:donelog/data/session.dart';
import 'package:donelog/main.dart';
import 'package:donelog/screens/calendar_screen.dart';
import 'package:donelog/util/dates.dart';
import 'package:donelog/widgets/common.dart';
import 'package:donelog/widgets/floating_tab_bar.dart';
import 'package:donelog/widgets/side_menu.dart';

Widget _app() => DoneLogApp(
      store: AppStore(today: DateTime(2026, 11, 28)),
      session: SessionController.preview(),
    );

int _visibleTab(WidgetTester tester) =>
    tester.widget<IndexedStack>(find.byType(IndexedStack)).index!;

Future<void> _openDrawerCalendarPane(WidgetTester tester) async {
  await tester.tap(find.byKey(const Key('menu-button')));
  await tester.pumpAndSettle();
  await tester.tap(find.descendant(of: find.byType(SideMenu), matching: find.text('Calendar')));
  await tester.pumpAndSettle();
}

Future<void> _openCalendar(WidgetTester tester) async {
  await tester.tap(find.descendant(
    of: find.byKey(const Key('open-calendar')),
    matching: find.text('Open Calendar'),
  ));
  await tester.pumpAndSettle();
}

Future<void> _disposeApp(WidgetTester tester) async {
  await tester.pumpWidget(const SizedBox());
  await tester.pump(const Duration(seconds: 8));
}

class _FailingCalendarRemote extends RemoteLedger {
  _FailingCalendarRemote() : super(ApiClient(baseUrl: 'http://127.0.0.1:1'));

  final StreamController<void> _events = StreamController<void>();

  @override
  Stream<void> events() => _events.stream;

  @override
  Future<RemoteSnapshot> load() async {
    final due = addDays(dateOnly(DateTime.now()), 1);
    return RemoteSnapshot(
      categories: const [],
      tasks: [
        Task(id: 1, title: 'Fallback rent', status: TaskStatus.open, due: due, created: DateTime.now()),
      ],
      ledger: const [],
      settings: const RemoteSettings(),
      user: const ApiUser(id: 1, email: 'qa@example.com', username: 'qa', timezone: 'Africa/Cairo'),
    );
  }

  @override
  Future<CalendarRange> loadCalendar(String from, String to) async {
    throw ApiException('calendar unavailable');
  }
}

void main() {
  testWidgets('the drawer opens the Calendar tab at today', (tester) async {
    await tester.pumpWidget(_app());
    await tester.pumpAndSettle();
    expect(_visibleTab(tester), AppTab.today.index);

    await _openDrawerCalendarPane(tester);
    expect(find.text('NOVEMBER 2026'), findsOneWidget);
    await _openCalendar(tester);

    expect(_visibleTab(tester), AppTab.calendar.index);
    expect(find.byType(CalendarScreen), findsOneWidget);
    expect(find.text('Nov 28, 2026'), findsOneWidget);
    expect(find.text('Add · Nov 28'), findsOneWidget);

    await _disposeApp(tester);
  });

  testWidgets('the mini-calendar day tap still filters Today', (tester) async {
    await tester.pumpWidget(_app());
    await tester.pumpAndSettle();
    await _openDrawerCalendarPane(tester);

    await tester.tap(find.text('15').first);
    await tester.pumpAndSettle();
    expect(_visibleTab(tester), AppTab.today.index);

    await _disposeApp(tester);
  });

  testWidgets('all four views render from the demo store', (tester) async {
    await tester.pumpWidget(_app());
    await tester.pumpAndSettle();
    await _openDrawerCalendarPane(tester);
    await _openCalendar(tester);

    expect(find.text('Agenda'), findsOneWidget);
    expect(
      tester.getRect(find.byKey(const Key('calendar-add'))).bottom,
      lessThanOrEqualTo(tester.getRect(find.byType(FloatingTabBar)).top),
    );
    await tester.tap(find.text('Day'));
    await tester.pumpAndSettle();
    expect(find.text('SAT · NOV 28'), findsOneWidget);
    expect(find.byKey(const Key('calendar-add')), findsOneWidget);

    await tester.tap(find.text('Week'));
    await tester.pumpAndSettle();
    expect(find.text('SAT · NOV 28'), findsNothing);

    await tester.tap(find.text('Month'));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('cal-day-2026-11-28')), findsOneWidget);

    // Moving to another day shows the return-to-today pill.
    await tester.tap(find.byKey(const Key('cal-day-2026-11-20')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('calendar-today')), findsOneWidget);
    await tester.tap(find.byKey(const Key('calendar-today')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('calendar-today')), findsNothing);

    await _disposeApp(tester);
  });

  testWidgets('floating controls clear the tab bar and gesture inset', (tester) async {
    tester.view.devicePixelRatio = 1.0;
    tester.view.physicalSize = const Size(390, 844);
    tester.view.padding = const FakeViewPadding(bottom: 30);
    addTearDown(tester.view.reset);

    await tester.pumpWidget(_app());
    await tester.pumpAndSettle();
    await _openDrawerCalendarPane(tester);
    await _openCalendar(tester);

    final add = tester.getRect(find.byKey(const Key('calendar-add')));
    final bar = tester.getRect(find.byType(FloatingTabBar));
    expect(add.bottom, lessThanOrEqualTo(bar.top));
    expect(add.bottom, lessThanOrEqualTo(844 - 30));
    expect(add.left, greaterThanOrEqualTo(0));
    expect(add.right, lessThanOrEqualTo(390));

    await _disposeApp(tester);
  });

  testWidgets('a calendar endpoint failure keeps the in-memory schedule visible', (tester) async {
    final store = AppStore();
    await tester.runAsync(() => store.attachRemote(_FailingCalendarRemote()));
    await tester.pumpWidget(DoneLogApp(store: store, session: SessionController.preview()));
    await tester.pumpAndSettle();

    await _openDrawerCalendarPane(tester);
    await _openCalendar(tester);

    expect(find.byType(ErrorCard), findsOneWidget);
    expect(find.text('Fallback rent'), findsOneWidget);

    await _disposeApp(tester);
  });

  testWidgets('filter sheet keeps Reset beside Done only while filters changed', (tester) async {
    await tester.pumpWidget(_app());
    await tester.pumpAndSettle();
    await _openDrawerCalendarPane(tester);
    await _openCalendar(tester);

    await tester.tap(find.byKey(const Key('calendar-filters')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('filters-reset')), findsNothing);
    expect(find.byKey(const Key('filters-done')), findsOneWidget);

    await tester.tap(find.byType(LogSwitch).first);
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('filters-reset')), findsOneWidget);
    final reset = tester.getRect(find.byKey(const Key('filters-reset')));
    final done = tester.getRect(find.byKey(const Key('filters-done')));
    expect(reset.bottom, lessThanOrEqualTo(done.top));
    expect(reset.left, done.left);
    expect(reset.right, done.right);
    expect(done.bottom, lessThanOrEqualTo(MediaQuery.sizeOf(tester.element(find.byKey(const Key('filters-done')))).height));

    await tester.tap(find.byKey(const Key('filters-reset')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('filters-reset')), findsNothing);
    expect(find.byKey(const Key('filters-done')), findsOneWidget);

    await tester.tap(find.byKey(const Key('filters-done')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('filters-done')), findsNothing);

    await _disposeApp(tester);
  });

  testWidgets('leaving a week clears its expanded day', (tester) async {
    await tester.pumpWidget(_app());
    await tester.pumpAndSettle();
    await _openDrawerCalendarPane(tester);
    await _openCalendar(tester);

    await tester.tap(find.text('Week'));
    await tester.pumpAndSettle();

    // The demo's today (Sat 28 Nov) has more than three items, so its row
    // starts collapsed with a "+N more" hint.
    expect(find.textContaining('more'), findsOneWidget);
    await tester.tap(find.descendant(of: find.byType(CalendarScreen), matching: find.text('28')));
    await tester.pumpAndSettle();
    expect(find.textContaining('more'), findsNothing);

    await tester.tap(find.byKey(const Key('calendar-next')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('calendar-prev')));
    await tester.pumpAndSettle();
    expect(find.textContaining('more'), findsOneWidget);

    await _disposeApp(tester);
  });

  testWidgets('a layer can be switched off and is reported under the header', (tester) async {
    await tester.pumpWidget(_app());
    await tester.pumpAndSettle();
    await _openDrawerCalendarPane(tester);
    await _openCalendar(tester);

    await tester.tap(find.byKey(const Key('calendar-filters')));
    await tester.pumpAndSettle();
    await tester.tap(find.byType(LogSwitch).first);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Done'));
    await tester.pumpAndSettle();

    expect(find.text('Schedule off'), findsOneWidget);
    await tester.tap(find.text('Schedule off'));
    await tester.pumpAndSettle();
    expect(find.text('Schedule off'), findsNothing);

    await _disposeApp(tester);
  });
}
