import 'package:material_ui/material_ui.dart';

import '../theme/tokens.dart';
import '../util/dates.dart';
import 'models.dart';

enum CaptureTokenKind { cat, date, time, rec, flag, remind }

class CaptureToken {
  const CaptureToken(this.kind, this.value);

  final CaptureTokenKind kind;
  final String value;
}

class CaptureParse {
  const CaptureParse({
    required this.tokens,
    required this.title,
    required this.categoryName,
    required this.time,
    required this.dateText,
    required this.rec,
    required this.flag,
    required this.remind,
  });

  final List<CaptureToken> tokens;
  final String title;
  final String? categoryName;
  final String time;
  final String dateText;
  final String rec;
  final bool flag;
  final bool remind;

  bool get isEmpty => title.trim().isEmpty;
}

final RegExp catRx = RegExp(r'#\w+');
final RegExp timeRx = RegExp(r'\b\d{1,2}:\d{2}\b');
final RegExp dateRx = RegExp(
  r'\b(today|tomorrow|next week|monday|tuesday|wednesday|thursday|friday|saturday|sunday|in \d+ days?|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* \d{1,2})\b',
  caseSensitive: false,
);
final RegExp recRx = RegExp(r'\b(daily|weekly|monthly|yearly)\b', caseSensitive: false);
final RegExp flagRx = RegExp(r'(^|\s)!(\s|$)');
final RegExp remindRx = RegExp(r'\bremind\b', caseSensitive: false);

/// Port of the prototype's `parse`: pull syntax out of a sentence, keep the
/// words as the title.
CaptureParse parseCapture(String input) {
  final tokens = <CaptureToken>[];
  var title = input;

  void take(RegExp rx, CaptureTokenKind kind) {
    for (final match in rx.allMatches(title).toList()) {
      tokens.add(CaptureToken(kind, match.group(0)!.trim()));
    }
    title = title.replaceAll(rx, ' ');
  }

  take(catRx, CaptureTokenKind.cat);
  take(timeRx, CaptureTokenKind.time);
  take(dateRx, CaptureTokenKind.date);
  take(recRx, CaptureTokenKind.rec);
  take(flagRx, CaptureTokenKind.flag);
  take(remindRx, CaptureTokenKind.remind);

  CaptureToken? firstOf(CaptureTokenKind kind) {
    for (final token in tokens) {
      if (token.kind == kind) return token;
    }
    return null;
  }

  final category = firstOf(CaptureTokenKind.cat);

  return CaptureParse(
    tokens: tokens,
    title: title.replaceAll(RegExp(r'\s{2,}'), ' ').trim(),
    categoryName: category?.value.substring(1),
    time: firstOf(CaptureTokenKind.time)?.value ?? '',
    dateText: firstOf(CaptureTokenKind.date)?.value ?? '',
    rec: (firstOf(CaptureTokenKind.rec)?.value ?? '').toLowerCase(),
    flag: tokens.any((t) => t.kind == CaptureTokenKind.flag),
    remind: tokens.any((t) => t.kind == CaptureTokenKind.remind),
  );
}

Category? categoryFor(List<Category> categories, String? name) {
  if (name == null) return null;
  final lower = name.toLowerCase();
  for (final c in categories) {
    if (c.name.toLowerCase() == lower) return c;
  }
  return null;
}

/// Resolve the parsed date phrase against today, the way `logComp` does.
DateTime? resolveDate(String phrase, DateTime today) {
  if (phrase.isEmpty) return null;
  final lower = phrase.toLowerCase();
  if (lower == 'today') return today;
  if (lower == 'tomorrow') return addDays(today, 1);
  if (lower == 'next week') return addDays(today, 7);
  final inDays = RegExp(r'^in (\d+) days?$').firstMatch(lower);
  if (inDays != null) return addDays(today, int.parse(inDays.group(1)!));
  final weekdayIndex = weekdayLong.indexWhere((d) => d.toLowerCase() == lower);
  if (weekdayIndex >= 0) {
    var delta = ((weekdayIndex + 1) - today.weekday) % 7;
    if (delta == 0) delta = 7;
    return addDays(today, delta);
  }
  final monthDay = RegExp(r'([a-z]+) (\d{1,2})').firstMatch(lower);
  if (monthDay != null) {
    final month = monthShort.indexWhere(
      (m) => m.toLowerCase() == monthDay.group(1)!.substring(0, 3).toLowerCase(),
    );
    if (month >= 0) return DateTime(today.year, month + 1, int.parse(monthDay.group(2)!));
  }
  return null;
}

/// The colour each syntax kind gets in the composer, from `markColor`.
Color captureTokenColor(CaptureTokenKind kind, Category? cat, LogTokens tokens) =>
    switch (kind) {
      CaptureTokenKind.cat => cat?.color ?? tokens.info,
      CaptureTokenKind.date => tokens.warn,
      CaptureTokenKind.time => tokens.info,
      CaptureTokenKind.rec => tokens.plum,
      CaptureTokenKind.flag => tokens.danger,
      CaptureTokenKind.remind => tokens.ok,
    };

/// Spans for the composer's highlighted text: every recognised token keeps its
/// own colour while the plain words stay in `--text`.
List<TextSpan> captureSpans(String text, List<Category> cats, LogTokens tokens) {
  if (text.isEmpty) return const [];
  final matches = <(int, int, CaptureTokenKind, String)>[];
  void scan(RegExp rx, CaptureTokenKind kind) {
    for (final m in rx.allMatches(text)) {
      matches.add((m.start, m.end, kind, m.group(0)!));
    }
  }

  scan(catRx, CaptureTokenKind.cat);
  scan(timeRx, CaptureTokenKind.time);
  scan(dateRx, CaptureTokenKind.date);
  scan(recRx, CaptureTokenKind.rec);
  scan(flagRx, CaptureTokenKind.flag);
  scan(remindRx, CaptureTokenKind.remind);
  matches.sort((a, b) => a.$1.compareTo(b.$1));

  final spans = <TextSpan>[];
  var cursor = 0;
  for (final (start, end, kind, value) in matches) {
    if (start < cursor) continue;
    if (start > cursor) spans.add(TextSpan(text: text.substring(cursor, start)));
    final color = captureTokenColor(
      kind,
      kind == CaptureTokenKind.cat ? categoryFor(cats, value.substring(1)) : null,
      tokens,
    );
    spans.add(TextSpan(text: text.substring(start, end), style: TextStyle(color: color)));
    cursor = end;
  }
  if (cursor < text.length) spans.add(TextSpan(text: text.substring(cursor)));
  return spans;
}

/// A controller that paints the parsed syntax in place, which is what the
/// prototype's `.comp-hl` mirror layer does behind its transparent textarea.
class HighlightingController extends TextEditingController {
  HighlightingController({required this.cats, required this.tokens});

  final List<Category> cats;
  final LogTokens tokens;

  @override
  TextSpan buildTextSpan({required BuildContext context, TextStyle? style, required bool withComposing}) {
    return TextSpan(style: style, children: captureSpans(text, cats, tokens));
  }
}
