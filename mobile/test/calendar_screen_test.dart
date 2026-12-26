import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'package:donelog/data/app_store.dart';
import 'package:donelog/data/app_tab.dart';
import 'package:donelog/data/session.dart';
import 'package:donelog/main.dart';
import 'package:donelog/screens/calendar_screen.dart';
import 'package:donelog/widgets/common.dart';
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
