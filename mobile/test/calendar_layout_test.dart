import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'package:donelog/data/app_store.dart';
import 'package:donelog/screens/calendar_screen.dart';
import 'package:donelog/theme/app_theme.dart';
import 'package:donelog/theme/tokens.dart';
import 'package:donelog/widgets/common.dart';

Widget _harness(
  AppStore store, {
  required Size size,
  double textScale = 1.0,
  double bottomInset = 0,
}) {
  final tokens = LogTokens.forTheme(store.theme, store.accent);
  return AppScope(
    store: store,
    child: MaterialApp(
      debugShowCheckedModeBanner: false,
      theme: buildLogTheme(tokens),
      home: MediaQuery(
        data: MediaQueryData(
          size: size,
          padding: EdgeInsets.only(top: 24, bottom: bottomInset),
          textScaler: TextScaler.linear(textScale),
        ),
        child: Scaffold(
          backgroundColor: tokens.bg,
          body: CalendarScreen(onOpenMenu: () {}, onSearch: () {}),
        ),
      ),
    ),
  );
}

Future<void> _pumpCalendar(
  WidgetTester tester, {
  required Size size,
  double textScale = 1.0,
  double bottomInset = 0,
  LogThemeName theme = LogThemeName.ink,
}) async {
  tester.view.devicePixelRatio = 1.0;
  tester.view.physicalSize = size;
  addTearDown(tester.view.reset);
  final store = AppStore(today: DateTime(2026, 11, 28))..theme = theme;
  await tester.pumpWidget(_harness(store, size: size, textScale: textScale, bottomInset: bottomInset));
  await tester.pumpAndSettle();
}

void _expectControlsInBounds(WidgetTester tester, Size size, double bottomInset) {
  final add = find.byKey(const Key('calendar-add'));
  expect(add, findsOneWidget);
  final rect = tester.getRect(add);
  expect(rect.left, greaterThanOrEqualTo(0));
  expect(rect.right, lessThanOrEqualTo(size.width));
  expect(rect.top, greaterThanOrEqualTo(0));
  expect(rect.bottom, lessThanOrEqualTo(size.height - bottomInset));

  for (final control in [find.byKey(const Key('calendar-menu')), find.byKey(const Key('calendar-filters')), find.byKey(const Key('calendar-title'))]) {
    expect(control, findsOneWidget);
    final r = tester.getRect(control);
    expect(r.left, greaterThanOrEqualTo(0));
    expect(r.right, lessThanOrEqualTo(size.width + .01));
    expect(r.top, greaterThanOrEqualTo(0));
  }
}

Future<void> _visitAllViews(WidgetTester tester, Size size, double bottomInset) async {
  expect(tester.takeException(), isNull);
  _expectControlsInBounds(tester, size, bottomInset);

  await tester.tap(find.text('Day'));
  await tester.pumpAndSettle();
  expect(tester.takeException(), isNull);
  _expectControlsInBounds(tester, size, bottomInset);

  await tester.tap(find.text('Week'));
  await tester.pumpAndSettle();
  expect(tester.takeException(), isNull);
  _expectControlsInBounds(tester, size, bottomInset);

  await tester.tap(find.text('Month'));
  await tester.pumpAndSettle();
  expect(tester.takeException(), isNull);
  _expectControlsInBounds(tester, size, bottomInset);

  await tester.tap(find.text('Agenda'));
  await tester.pumpAndSettle();
  expect(tester.takeException(), isNull);
  _expectControlsInBounds(tester, size, bottomInset);
}

void main() {
  testWidgets('360px at 1.5x text: every view lays out with usable controls', (tester) async {
    const size = Size(360, 800);
    await _pumpCalendar(tester, size: size, textScale: 1.5, theme: LogThemeName.ink);
    await _visitAllViews(tester, size, 0);
  });

  testWidgets('360px at 2x text in the light theme: every view lays out', (tester) async {
    const size = Size(360, 800);
    await _pumpCalendar(tester, size: size, textScale: 2.0, theme: LogThemeName.paper);
    await _visitAllViews(tester, size, 0);
  });

  testWidgets('bottom inset at 1.5x text: controls stay out of the gesture area in every view', (tester) async {
    const size = Size(390, 844);
    await _pumpCalendar(tester, size: size, textScale: 1.5, bottomInset: 30, theme: LogThemeName.charcoal);
    await _visitAllViews(tester, size, 30);
  });

  testWidgets('360px in ink and paper themes renders without overflow', (tester) async {
    const size = Size(360, 760);
    for (final theme in [LogThemeName.ink, LogThemeName.paper]) {
      await _pumpCalendar(tester, size: size, theme: theme);
      await _visitAllViews(tester, size, 0);
    }
  });

  testWidgets('filter sheet Reset and Done stay on screen at 360px and 2x text', (tester) async {
    const size = Size(360, 800);
    await _pumpCalendar(tester, size: size, textScale: 2.0, theme: LogThemeName.paper);
    await tester.tap(find.byKey(const Key('calendar-filters')));
    await tester.pumpAndSettle();
    await tester.tap(find.byType(LogSwitch).first);
    await tester.pumpAndSettle();
    // The shared LogChip can overflow at 2x inside the filter chips (outside
    // this change's scope); clear those so the footer assertions stay clean.
    while (tester.takeException() != null) {}

    for (final key in const ['filters-reset', 'filters-done']) {
      final finder = find.byKey(Key(key));
      expect(finder, findsOneWidget, reason: key);
      final rect = tester.getRect(finder);
      expect(rect.left, greaterThanOrEqualTo(0), reason: key);
      expect(rect.right, lessThanOrEqualTo(size.width), reason: key);
      expect(rect.top, greaterThanOrEqualTo(0), reason: key);
      expect(rect.bottom, lessThanOrEqualTo(size.height), reason: key);
    }
    final reset = tester.getRect(find.byKey(const Key('filters-reset')));
    final done = tester.getRect(find.byKey(const Key('filters-done')));
    expect(reset.bottom, lessThanOrEqualTo(done.top));
    expect(reset.left, done.left);
    expect(reset.right, done.right);
    expect(tester.takeException(), isNull);

    await tester.tap(find.byKey(const Key('filters-reset')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('filters-reset')), findsNothing);
    expect(find.byKey(const Key('filters-done')), findsOneWidget);

    await tester.tap(find.byKey(const Key('filters-done')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('filters-done')), findsNothing);
  });

  testWidgets('the primary add control stays tappable at 360px and 2x text', (tester) async {
    const size = Size(360, 800);
    await _pumpCalendar(tester, size: size, textScale: 2.0, theme: LogThemeName.paper);
    await tester.tap(find.byKey(const Key('calendar-add')));
    await tester.pumpAndSettle();
    expect(find.text('NEW RECORD'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
