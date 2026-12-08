import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

/// Design tokens taken from the redesign prototype
/// (`donelog-redesign/01-prototype.html`, `:root[data-theme=...]` plus the
/// v3/v13 overrides). Every value here is a copy of a declaration in that file,
/// so the Flutter shell and the prototype cannot drift apart.
enum LogThemeName { ink, paper, charcoal }

enum LogAccent { white, blue, green, pink, orange, purple, cyan, yellow, indigo }

/// The three surfaces the prototype defines. `ink` and `paper` are authored in
/// the prototype; `charcoal` reuses ink's ink/line ramp with its own surfaces,
/// matching the web token table.
@immutable
class LogTokens extends ThemeExtension<LogTokens> {
  const LogTokens({
    required this.name,
    required this.bg,
    required this.bg2,
    required this.bg3,
    required this.line,
    required this.line2,
    required this.text,
    required this.dim,
    required this.faint,
    required this.ok,
    required this.okInk,
    required this.okWash,
    required this.danger,
    required this.dangerWash,
    required this.warn,
    required this.info,
    required this.plum,
    required this.accent,
    required this.accentInk,
    required this.accentWash,
    required this.scrim,
    required this.deep,
    required this.shadow,
  });

  final LogThemeName name;
  final Color bg;
  final Color bg2;
  final Color bg3;
  final Color line;
  final Color line2;
  final Color text;
  final Color dim;
  final Color faint;
  /// Recorded ink. Follows the user's accent in every theme, like the web's
  /// `--ok: var(--accent)`.
  final Color ok;
  final Color okInk;
  final Color okWash;
  final Color danger;
  final Color dangerWash;
  final Color warn;
  final Color info;
  final Color plum;
  final Color accent;
  final Color accentInk;
  final Color accentWash;
  final Color scrim;

  /// Base of the side menu / capture bar.
  final Color deep;
  final List<BoxShadow> shadow;

  bool get isLight => name == LogThemeName.paper;

  /// `color-mix(in srgb, <color> <percent>, <base>)` for the drawer's radial
  /// wash and the avatar's gradient.
  Color mix(Color color, double percent, Color base) =>
      Color.lerp(base, color, percent.clamp(0, 1))!;

  /// The drawer's radial background:
  /// `radial-gradient(130% 60% at 0% 0%, color-mix(in srgb,var(--accent) 20%,#07080B), #07080B 72%)`
  /// for ink, and the paper variant built from `--ok`.
  BoxDecoration get drawerBackground {
    final from = isLight ? mix(ok, .28, const Color(0xFF173148)) : mix(accent, .20, deep);
    final to = isLight ? const Color(0xFF10253A) : deep;
    return BoxDecoration(
      gradient: RadialGradient(
        center: Alignment.topLeft,
        radius: 1.3,
        colors: [from, to],
        stops: const [0, .72],
      ),
    );
  }

  /// `linear-gradient(135deg,var(--accent),color-mix(in srgb,var(--accent) 62%,#000))`
  LinearGradient get avatarGradient => LinearGradient(
        begin: Alignment.topLeft,
        end: Alignment.bottomRight,
        colors: [accent, mix(accent, .62, const Color(0xFF000000))],
      );

  static LogTokens of(BuildContext context) =>
      Theme.of(context).extension<LogTokens>() ?? ink(LogAccent.blue);

  static LogTokens ink(LogAccent accent) => _build(LogThemeName.ink, accent);
  static LogTokens paper(LogAccent accent) => _build(LogThemeName.paper, accent);
  static LogTokens charcoal(LogAccent accent) => _build(LogThemeName.charcoal, accent);

  static LogTokens forTheme(LogThemeName theme, LogAccent accent) => switch (theme) {
        LogThemeName.ink => ink(accent),
        LogThemeName.paper => paper(accent),
        LogThemeName.charcoal => charcoal(accent),
      };

  @override
  LogTokens copyWith({LogThemeName? name, LogAccent? accent}) =>
      _build(name ?? this.name, accent ?? LogAccent.blue);

  @override
  LogTokens lerp(covariant LogTokens? other, double t) {
    if (other == null) return this;
    Color c(Color a, Color b) => Color.lerp(a, b, t)!;
    return LogTokens(
      name: t < .5 ? name : other.name,
      bg: c(bg, other.bg),
      bg2: c(bg2, other.bg2),
      bg3: c(bg3, other.bg3),
      line: c(line, other.line),
      line2: c(line2, other.line2),
      text: c(text, other.text),
      dim: c(dim, other.dim),
      faint: c(faint, other.faint),
      ok: c(ok, other.ok),
      okInk: c(okInk, other.okInk),
      okWash: c(okWash, other.okWash),
      danger: c(danger, other.danger),
      dangerWash: c(dangerWash, other.dangerWash),
      warn: c(warn, other.warn),
      info: c(info, other.info),
      plum: c(plum, other.plum),
      accent: c(accent, other.accent),
      accentInk: c(accentInk, other.accentInk),
      accentWash: c(accentWash, other.accentWash),
      scrim: c(scrim, other.scrim),
      deep: c(deep, other.deep),
      shadow: BoxShadow.lerpList(shadow, other.shadow, t)!,
    );
  }

  static LogTokens _build(LogThemeName theme, LogAccent accentName) {
    final accent = accentHex(accentName, theme);
    return switch (theme) {
      LogThemeName.ink => LogTokens(
          name: theme,
          bg: const Color(0xFF0B0C0F),
          bg2: const Color(0xFF15171C),
          bg3: const Color(0xFF1D2027),
          line: const Color(0x17DCE6F5),
          line2: const Color(0x2BDCE6F5),
          text: const Color(0xFFECEFF4),
          dim: const Color(0xFF9AA3B2),
          faint: const Color(0xFF6B7483),
          ok: accent,
          okInk: inkOnAccent(accentName, theme),
          okWash: Color.alphaBlend(accent.withValues(alpha: .13), const Color(0xFF0B0C0F)),
          danger: const Color(0xFFE4604A),
          dangerWash: const Color(0x21E4604A),
          warn: const Color(0xFFF2B84B),
          info: const Color(0xFF6FA8CC),
          plum: const Color(0xFFB489CC),
          accent: accent,
          accentInk: inkOnAccent(accentName, theme),
          accentWash: Color.alphaBlend(accent.withValues(alpha: .18), const Color(0xFF0B0C0F)),
          scrim: const Color(0x9E04060A),
          deep: const Color(0xFF07080B),
          shadow: const [
            BoxShadow(color: Color(0xBF000000), blurRadius: 44, spreadRadius: -18, offset: Offset(0, 18)),
          ],
        ),
      LogThemeName.charcoal => LogTokens(
          name: theme,
          bg: const Color(0xFF17181C),
          bg2: const Color(0xFF1F2127),
          bg3: const Color(0xFF282B33),
          line: const Color(0x17DCE6F5),
          line2: const Color(0x2BDCE6F5),
          text: const Color(0xFFECEFF4),
          dim: const Color(0xFF9AA3B2),
          faint: const Color(0xFF838D9C),
          ok: accent,
          okInk: inkOnAccent(accentName, theme),
          okWash: Color.alphaBlend(accent.withValues(alpha: .13), const Color(0xFF17181C)),
          danger: const Color(0xFFE4604A),
          dangerWash: const Color(0x21E4604A),
          warn: const Color(0xFFF2B84B),
          info: const Color(0xFF6FA8CC),
          plum: const Color(0xFFB489CC),
          accent: accent,
          accentInk: inkOnAccent(accentName, theme),
          accentWash: Color.alphaBlend(accent.withValues(alpha: .18), const Color(0xFF17181C)),
          scrim: const Color(0x9904060A),
          deep: const Color(0xFF101115),
          shadow: const [
            BoxShadow(color: Color(0xB3000000), blurRadius: 44, spreadRadius: -18, offset: Offset(0, 18)),
          ],
        ),
      LogThemeName.paper => LogTokens(
          name: theme,
          bg: const Color(0xFFD9ECEF),
          bg2: const Color(0xFFFFFFFF),
          bg3: const Color(0xFFC6E1E6),
          line: const Color(0x2114283A),
          line2: const Color(0x3814283A),
          text: const Color(0xFF14283A),
          dim: const Color(0xFF456072),
          faint: const Color(0xFF6F8797),
          ok: accent,
          okInk: inkOnAccent(accentName, theme),
          okWash: Color.alphaBlend(accent.withValues(alpha: .13), const Color(0xFFFFFFFF)),
          danger: const Color(0xFFEA580C),
          dangerWash: const Color(0x1AC24329),
          warn: const Color(0xFF8A5A00),
          info: const Color(0xFF3D6E96),
          plum: const Color(0xFF7A5390),
          accent: accent,
          accentInk: inkOnAccent(accentName, theme),
          accentWash: accentName == LogAccent.pink
              ? const Color(0x1AE11D48)
              : Color.alphaBlend(accent.withValues(alpha: .10), const Color(0xFFFFFFFF)),
          scrim: const Color(0x6B0E121C),
          deep: const Color(0xFF1F3547),
          shadow: const [
            BoxShadow(color: Color(0x591E2846), blurRadius: 34, spreadRadius: -20, offset: Offset(0, 16)),
          ],
        ),
    };
  }
}

/// Nine accents with separate dark/light values, from the redesign's
/// "Accent contrast" block. The stored server value for `pink` reads "Red" in
/// the UI copy.
const Map<LogAccent, ({String label, Color dark, Color light})> accentTable = {
  LogAccent.white: (label: 'White', dark: Color(0xFFF4F5F7), light: Color(0xFF1B2430)),
  LogAccent.blue: (label: 'Blue', dark: Color(0xFF3D8BFF), light: Color(0xFF1962CF)),
  LogAccent.green: (label: 'Green', dark: Color(0xFF34D058), light: Color(0xFF107334)),
  LogAccent.pink: (label: 'Red', dark: Color(0xFFFF4D6D), light: Color(0xFFC71940)),
  LogAccent.orange: (label: 'Orange', dark: Color(0xFFFF9F1A), light: Color(0xFF955206)),
  LogAccent.purple: (label: 'Purple', dark: Color(0xFFB45CF5), light: Color(0xFF8B3FD9)),
  LogAccent.cyan: (label: 'Cyan', dark: Color(0xFF5AC8FA), light: Color(0xFF086F90)),
  LogAccent.yellow: (label: 'Yellow', dark: Color(0xFFFFD60A), light: Color(0xFF845F00)),
  LogAccent.indigo: (label: 'Indigo', dark: Color(0xFF7B73F5), light: Color(0xFF4F46E5)),
};

const List<LogAccent> accentOrder = [
  LogAccent.white,
  LogAccent.blue,
  LogAccent.green,
  LogAccent.pink,
  LogAccent.orange,
  LogAccent.purple,
  LogAccent.cyan,
  LogAccent.yellow,
  LogAccent.indigo,
];

Color accentHex(LogAccent accent, LogThemeName theme) {
  final entry = accentTable[accent]!;
  return theme == LogThemeName.paper ? entry.light : entry.dark;
}

/// Ink that clears 4.5:1 on the accent fill.
Color inkOnAccent(LogAccent accent, LogThemeName theme) {
  final fill = accentHex(accent, theme);
  return contrastRatio(fill, const Color(0xFF0B0C0F)) >=
          contrastRatio(fill, const Color(0xFFFFFFFF))
      ? const Color(0xFF0B0C0F)
      : const Color(0xFFFFFFFF);
}

double _channel(double v) {
  final c = v / 255;
  return c <= 0.03928 ? c / 12.92 : math.pow((c + 0.055) / 1.055, 2.4).toDouble();
}

double relativeLuminance(Color color) =>
    0.2126 * _channel(color.r * 255) +
    0.7152 * _channel(color.g * 255) +
    0.0722 * _channel(color.b * 255);

double contrastRatio(Color a, Color b) {
  final l1 = relativeLuminance(a);
  final l2 = relativeLuminance(b);
  return (math.max(l1, l2) + .05) / (math.min(l1, l2) + .05);
}

/// Motion contract from the prototype: `--ease` and `--spring`, with the
/// durations the sheets, rows and drawer use.
class LogMotion {
  static const Curve ease = Cubic(.22, .9, .28, 1);
  static const Curve spring = Cubic(.32, .72, 0, 1);
  static const Duration fast = Duration(milliseconds: 140);
  static const Duration base = Duration(milliseconds: 220);
  static const Duration slow = Duration(milliseconds: 320);
  static const Duration drawer = Duration(milliseconds: 500);
  static const Duration collapse = Duration(milliseconds: 240);
}

/// Radii and the small type ramp the prototype uses everywhere.
class LogRadius {
  static const double s = 8;
  static const double m = 16; // v3 override of --r-m
  static const double l = 22;
  static const double drawerSheet = 34;
  static const double tabbar = 30;
  static const double tabButton = 24;
}
