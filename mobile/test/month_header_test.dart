import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'package:donelog/data/app_store.dart';
import 'package:donelog/screens/calendar_screen.dart';
import 'package:donelog/theme/app_theme.dart';
import 'package:donelog/theme/tokens.dart';
import 'package:donelog/util/dates.dart';

int _startWeekday(String weekStart) => const {
      'Sunday': DateTime.sunday,
      'Monday': DateTime.monday,
      'Tuesday': DateTime.tuesday,
      'Wednesday': DateTime.wednesday,
      'Thursday': DateTime.thursday,
      'Friday': DateTime.friday,
      'Saturday': DateTime.saturday,
    }[weekStart]!;

DateTime _weekStartOf(DateTime day, String weekStart) =>
    addDays(day, -((day.weekday - _startWeekday(weekStart) + 7) % 7));

String _letter(DateTime day) => const ['S', 'M', 'T', 'W', 'T', 'F', 'S'][day.weekday % 7];

Widget _harness(AppStore store) {
  final tokens = LogTokens.forTheme(store.theme, store.accent);
  return AppScope(
    store: store,
    child: MaterialApp(
      debugShowCheckedModeBanner: false,
      theme: buildLogTheme(tokens),
      home: MediaQuery(
        data: const MediaQueryData(size: Size(411, 914), padding: EdgeInsets.only(top: 24)),
        child: Scaffold(
          backgroundColor: tokens.bg,
          body: CalendarScreen(onOpenMenu: () {}, onSearch: () {}),
        ),
      ),
    ),
  );
}

Future<AppStore> _pumpMonth(WidgetTester tester, String weekStart) async {
  tester.view.devicePixelRatio = 1.0;
  tester.view.physicalSize = const Size(411, 914);
  addTearDown(tester.view.reset);
  final store = AppStore(today: DateTime(2026, 11, 28))..weekStart = weekStart;
  await tester.pumpWidget(_harness(store));
  await tester.pumpAndSettle();
  await tester.tap(find.text('Month'));
  await tester.pumpAndSettle();
  return store;
}

void _expectAligned(WidgetTester tester, String weekStart) {
  final first = DateTime(2026, 11, 1);
  final start = _weekStartOf(first, weekStart);
  for (var i = 0; i < 7; i++) {
    final day = addDays(start, i);
    final header = find.byKey(Key('cal-dow-$i'));
    expect(header, findsOneWidget);
    expect(tester.widget<Text>(header).data, _letter(day), reason: '$weekStart header $i');
    final cell = find.byKey(Key('cal-day-${isoDay(day)}'));
    expect(cell, findsOneWidget, reason: '$weekStart column $i should hold ${isoDay(day)}');
    final headerCenter = tester.getCenter(header).dx;
    final cellCenter = tester.getCenter(cell).dx;
    expect((headerCenter - cellCenter).abs(), lessThan(4), reason: '$weekStart column $i alignment');
  }
}

void main() {
  testWidgets('Monday-first month headers line up with the Monday grid', (tester) async {
    await _pumpMonth(tester, 'Monday');
    _expectAligned(tester, 'Monday');
    final letters = [for (var i = 0; i < 7; i++) tester.widget<Text>(find.byKey(Key('cal-dow-$i'))).data];
    expect(letters, ['M', 'T', 'W', 'T', 'F', 'S', 'S']);
  });

  testWidgets('Sunday-first month headers line up with the Sunday grid', (tester) async {
    await _pumpMonth(tester, 'Sunday');
    _expectAligned(tester, 'Sunday');
    final letters = [for (var i = 0; i < 7; i++) tester.widget<Text>(find.byKey(Key('cal-dow-$i'))).data];
    expect(letters, ['S', 'M', 'T', 'W', 'T', 'F', 'S']);
  });

  testWidgets('Saturday-first month headers line up with the Saturday grid', (tester) async {
    await _pumpMonth(tester, 'Saturday');
    _expectAligned(tester, 'Saturday');
    final letters = [for (var i = 0; i < 7; i++) tester.widget<Text>(find.byKey(Key('cal-dow-$i'))).data];
    expect(letters, ['S', 'S', 'M', 'T', 'W', 'T', 'F']);
  });

  testWidgets('changing the week-start preference while Calendar is open re-aligns headers and dates', (tester) async {
    final store = await _pumpMonth(tester, 'Monday');
    _expectAligned(tester, 'Monday');

    store.setWeekStart('Sunday');
    await tester.pumpAndSettle();

    _expectAligned(tester, 'Sunday');
    expect(tester.widget<Text>(find.byKey(const Key('cal-dow-0'))).data, 'S');
    expect(tester.widget<Text>(find.byKey(const Key('cal-dow-1'))).data, 'M');

    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 4));
  });
}
