import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'package:donelog/data/app_store.dart';
import 'package:donelog/data/capture_parse.dart';
import 'package:donelog/data/models.dart';
import 'package:donelog/data/session.dart';
import 'package:donelog/main.dart';
import 'package:donelog/screens/calendar_screen.dart';
import 'package:donelog/screens/ledger_screen.dart';
import 'package:donelog/screens/review_screen.dart';
import 'package:donelog/screens/settings_screen.dart';
import 'package:donelog/screens/today_screen.dart';
import 'package:donelog/theme/tokens.dart';
import 'package:donelog/widgets/avatar.dart';
import 'package:donelog/widgets/floating_tab_bar.dart';
import 'package:donelog/widgets/side_menu.dart';

/// The shell over the demo dataset pinned to Saturday 28 November 2026, with a
/// restored session so the gate opens straight into the app.
Widget _app() => DoneLogApp(
      store: AppStore(today: DateTime(2026, 11, 28)),
      session: SessionController.preview(),
    );

Finder _tabLabel(String label) => find.descendant(
      of: find.byType(FloatingTabBar),
      matching: find.text(label),
    );

AppStore _store(WidgetTester tester) =>
    tester.widget<AppScope>(find.byType(AppScope)).notifier!;

int _visibleTab(WidgetTester tester) =>
    tester.widget<IndexedStack>(find.byType(IndexedStack)).index!;

bool _menuInteractive(WidgetTester tester) {
  final gate = find.ancestor(of: find.byType(SideMenu), matching: find.byType(IgnorePointer)).first;
  return !tester.widget<IgnorePointer>(gate).ignoring;
}

/// Tear the app down so its periodic timers and toasts do not outlive the test.
Future<void> _disposeApp(WidgetTester tester) async {
  await tester.pumpWidget(const SizedBox());
  await tester.pump(const Duration(seconds: 8));
}

void main() {
  group('capture parsing', () {
    test('pulls category, date, time, repeat, flag and remind out of a sentence', () {
      final parsed = parseCapture('Dentist #Health tomorrow 15:00 ! remind weekly');
      expect(parsed.title, 'Dentist');
      expect(parsed.categoryName, 'Health');
      expect(parsed.dateText, 'tomorrow');
      expect(parsed.time, '15:00');
      expect(parsed.flag, isTrue);
      expect(parsed.remind, isTrue);
      expect(parsed.rec, 'weekly');
    });

    test('reads a bare clock with am/pm the way the web app does', () {
      final parsed = parseCapture('Water plants tomorrow 4am');
      expect(parsed.title, 'Water plants');
      expect(parsed.dateText, 'tomorrow');
      expect(parsed.time, '04:00');
      expect(parseCapture('Call dad at 4 pm').time, '16:00');
      expect(parseCapture('Standup 9:30am').time, '09:30');
      expect(parseCapture('Nothing scheduled').time, '');
    });

    test('resolves the date phrases against today', () {
      final today = DateTime(2026, 11, 28); // a Saturday
      expect(resolveDate('tomorrow', today), DateTime(2026, 11, 29));
      expect(resolveDate('in 3 days', today), DateTime(2026, 12, 1));
      expect(resolveDate('friday', today), DateTime(2026, 12, 4));
      expect(resolveDate('Dec 5', today), DateTime(2026, 12, 5));
      expect(resolveDate('whenever', today), isNull);
    });

    test('reads an explicit year and prefills dates outside the current year', () {
      final today = DateTime(2026, 12, 26);
      expect(resolveDate('Jan 5, 2027', today), DateTime(2027, 1, 5));
      expect(resolveDate('Jan 5 2027', today), DateTime(2027, 1, 5));
      expect(resolveDate('Jan 5', today), DateTime(2026, 1, 5));
      expect(parseCapture('Water plants Jan 5, 2027 09:00').dateText, 'Jan 5, 2027');
      expect(parseCapture('Water plants Jan 5, 2027 09:00').title, 'Water plants');
      expect(captureDatePhrase(DateTime(2027, 1, 5), today), 'Jan 5, 2027');
      expect(captureDatePhrase(DateTime(2026, 11, 28), today), 'Nov 28');
      expect(resolveDate(captureDatePhrase(DateTime(2027, 1, 5), today), today), DateTime(2027, 1, 5));
    });
  });

  group('store', () {
    late AppStore store;

    setUp(() => store = AppStore(today: DateTime(2026, 11, 28)));
    tearDown(() => store.dispose());

    test('recording a task writes a ledger line and undo restores it', () {
      store.complete(12);
      expect(store.taskOf(12), isNull);
      expect(store.ledger.first.title, 'Pay car insurance');
      expect(store.ledger.first.status, RecordStatus.done);

      store.runUndo(store.toasts.last);
      expect(store.taskOf(12), isNotNull);
      expect(store.ledger.any((r) => r.title == 'Pay car insurance'), isFalse);
    });

    test('deferring moves the due date and can be undone', () {
      final until = DateTime(2026, 12, 3);
      store.defer(21, until);
      expect(store.taskOf(21)!.status, TaskStatus.deferred);
      expect(store.taskOf(21)!.due, until);

      store.runUndo(store.toasts.last);
      expect(store.taskOf(21)!.status, TaskStatus.open);
      expect(store.taskOf(21)!.due, DateTime(2026, 11, 28));
    });

    test('abandoning keeps the reason in the ledger', () {
      store.abandon(23, 'Not mine to water.');
      expect(store.taskOf(23), isNull);
      final entry = store.ledger.first;
      expect(entry.status, RecordStatus.abandoned);
      expect(entry.reason, 'Not mine to water.');
    });

    test('adding from the composer keeps the parse', () {
      store.logCapture('Pay rent #Money tomorrow 15:00 !');
      final added = store.tasks.last;
      expect(added.title, 'Pay rent');
      expect(added.cat, 2);
      expect(added.flag, isTrue);
      expect(added.time, '15:00');
      expect(added.due, DateTime(2026, 11, 29));
    });

    test('saved views and category filters narrow the list', () {
      store.setView(SavedView.flagged);
      expect(store.scopedTasks().every((t) => t.flag), isTrue);
      store.setView(null);
      store.setCategoryFilter(1);
      expect(store.scopedTasks().every((t) => t.cat == 1), isTrue);
    });

    test('review series and heatmap cover twelve months and twelve weeks', () {
      expect(store.monthlySeries(), hasLength(12));
      expect(store.heatCells(), hasLength(84));
      expect(store.busiestDay, isNotNull);
      expect(store.monthDone, greaterThan(0));
    });
  });

  group('shell', () {
    testWidgets('five destinations switch the visible screen', (tester) async {
      await tester.pumpWidget(_app());
      await tester.pumpAndSettle();

      for (final tab in AppTab.values) {
        expect(_tabLabel(tab.label), findsOneWidget);
      }
      expect(AppTab.values.length, 5);
      expect(AppTab.calendar.index, 1);
      expect(_visibleTab(tester), 0);
      expect(find.byType(TodayScreen), findsOneWidget);

      await tester.tap(_tabLabel('Calendar'));
      await tester.pumpAndSettle();
      expect(_visibleTab(tester), AppTab.calendar.index);
      expect(find.byType(CalendarScreen), findsOneWidget);

      await tester.tap(_tabLabel('Ledger'));
      await tester.pumpAndSettle();
      expect(_visibleTab(tester), AppTab.ledger.index);
      expect(find.byType(LedgerScreen), findsOneWidget);

      await tester.tap(_tabLabel('Review'));
      await tester.pumpAndSettle();
      expect(_visibleTab(tester), AppTab.review.index);
      expect(find.byType(ReviewScreen), findsOneWidget);

      await tester.tap(_tabLabel('Settings'));
      await tester.pumpAndSettle();
      expect(_visibleTab(tester), AppTab.settings.index);
      expect(find.byType(SettingsScreen), findsOneWidget);

      await _disposeApp(tester);
    });

    testWidgets('the drawer opens, filters by saved view and closes', (tester) async {
      await tester.pumpWidget(_app());
      await tester.pumpAndSettle();
      expect(_menuInteractive(tester), isFalse);

      await tester.tap(find.byKey(const Key('menu-button')));
      await tester.pumpAndSettle();
      expect(_menuInteractive(tester), isTrue);
      expect(find.text('Hossa'), findsOneWidget);

      await tester.tap(find.text('Views'));
      await tester.pumpAndSettle();
      expect(find.text('Next 7 days'), findsOneWidget);

      await tester.tap(find.text('Next 7 days'));
      await tester.pumpAndSettle();
      expect(_store(tester).view, SavedView.next7);
      expect(_menuInteractive(tester), isFalse);
      expect(find.text('Next 7 days ✕'), findsOneWidget);

      await _disposeApp(tester);
    });

    testWidgets('the drawer header is one row, the calendar starts closed and the version is quiet', (tester) async {
      await tester.pumpWidget(_app());
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('menu-button')));
      await tester.pumpAndSettle();

      // Avatar + greeting + name share one row; the split logo wordmark is gone.
      expect(find.byType(LogAvatar), findsOneWidget);
      expect(find.textContaining('Good '), findsOneWidget);
      expect(find.text('Done'), findsNothing);

      // Calendar is collapsed on a fresh drawer, so Views/Tags fit on screen.
      expect(find.text('NOVEMBER 2026'), findsNothing);
      await tester.tap(find.descendant(of: find.byType(SideMenu), matching: find.text('Calendar')));
      await tester.pumpAndSettle();
      expect(find.text('NOVEMBER 2026'), findsOneWidget);

      // The colophon is a label, not a control.
      expect(find.text('v1.1.0'), findsOneWidget);

      await _disposeApp(tester);
    });

    testWidgets('a row opens its sheet and records from there', (tester) async {
      await tester.pumpWidget(_app());
      await tester.pumpAndSettle();

      await tester.tap(find.text('Pay car insurance'));
      await tester.pumpAndSettle();
      expect(find.text('TASK · MONEY'), findsOneWidget);

      await tester.tap(find.text('Record it'));
      // The undo strip animates for the toast's whole five seconds, so settle
      // only the entrance: settling the strip would drain the toast itself.
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 400));

      expect(_store(tester).taskOf(12), isNull);
      expect(_store(tester).ledger.first.title, 'Pay car insurance'); // the ledger keeps it
      expect(find.text('Recorded · the ledger keeps it'), findsOneWidget);
      await _disposeApp(tester);
    });

    testWidgets('the composer logs a parsed sentence', (tester) async {
      await tester.pumpWidget(_app());
      await tester.pumpAndSettle();

      await tester.tap(find.text('tap'));
      await tester.pumpAndSettle();
      expect(find.text('NEW RECORD'), findsOneWidget);

      await tester.enterText(find.byType(TextField).first, 'Pay rent #Money tomorrow 15:00 !');
      await tester.pumpAndSettle();
      await tester.tap(find.text('Log it'));
      await tester.pumpAndSettle();

      final added = _store(tester).tasks.last;
      expect(added.title, 'Pay rent');
      expect(added.cat, 2);
      expect(added.flag, isTrue);
      await _disposeApp(tester);
    });

    testWidgets('the ledger lists closed records and can reopen one', (tester) async {
      await tester.pumpWidget(_app());
      await tester.pumpAndSettle();
      await tester.tap(_tabLabel('Ledger'));
      await tester.pumpAndSettle();

      expect(find.text('Submit VAT return'), findsOneWidget);

      await tester.tap(find.text('Submit VAT return'));
      await tester.pumpAndSettle();
      expect(find.text('RECORD · MONEY'), findsOneWidget);

      await tester.tap(find.text('Reopen'));
      await tester.pumpAndSettle();
      expect(_store(tester).tasks.any((t) => t.title == 'Submit VAT return'), isTrue);

      await _disposeApp(tester);
    });

    testWidgets('settings switches theme and keeps the ledger', (tester) async {
      await tester.pumpWidget(_app());
      await tester.pumpAndSettle();
      await tester.tap(_tabLabel('Settings'));
      await tester.pumpAndSettle();

      expect(find.text('APPEARANCE'), findsOneWidget);
      await tester.tap(find.text('Paper'));
      await tester.pumpAndSettle();
      expect(_store(tester).theme, LogThemeName.paper);

      await tester.tap(find.text('Charcoal'));
      await tester.pumpAndSettle();
      expect(_store(tester).theme, LogThemeName.charcoal);
      expect(_store(tester).ledger, isNotEmpty);

      await _disposeApp(tester);
    });
  });

  group('tokens', () {
    test('every accent clears 4.5:1 for its ink on all three surfaces', () {
      for (final accent in accentOrder) {
        for (final theme in LogThemeName.values) {
          expect(
            contrastRatio(accentHex(accent, theme), inkOnAccent(accent, theme)),
            greaterThanOrEqualTo(4.5),
            reason: 'accent=${accent.name} theme=${theme.name}',
          );
        }
      }
    });

    test('ink and paper match the prototype token blocks', () {
      final ink = LogTokens.ink(LogAccent.blue);
      expect(ink.bg, const Color(0xFF0B0C0F));
      expect(ink.bg2, const Color(0xFF15171C));
      // Recorded ink follows the accent, like the web's --ok: var(--accent).
      expect(ink.ok, ink.accent);
      expect(ink.deep, const Color(0xFF07080B));

      final paper = LogTokens.paper(LogAccent.pink);
      expect(paper.bg, const Color(0xFFD9ECEF));
      expect(paper.accent, const Color(0xFFC71940));
      expect(paper.ok, paper.accent);
      expect(paper.deep, const Color(0xFF1F3547));
    });
  });
}
