import 'package:material_ui/material_ui.dart';

import 'tokens.dart';

/// A text style with the variable font's weight axis set explicitly, because a
/// single variable TTF is bundled instead of nine static weights.
TextStyle logText({
  double size = 15,
  double weight = 400,
  Color? color,
  bool mono = false,
  double? height,
  double? letterSpacing,
  TextDecoration? decoration,
  Color? decorationColor,
}) {
  return TextStyle(
    fontFamily: mono ? 'SplineSansMono' : 'InstrumentSans',
    fontSize: size,
    color: color,
    height: height,
    letterSpacing: letterSpacing,
    decoration: decoration,
    decorationColor: decorationColor,
    fontVariations: [FontVariation('wght', weight)],
  );
}

ThemeData buildLogTheme(LogTokens tokens) {
  final brightness = tokens.isLight ? Brightness.light : Brightness.dark;
  return ThemeData(
    useMaterial3: true,
    brightness: brightness,
    fontFamily: 'InstrumentSans',
    scaffoldBackgroundColor: tokens.bg,
    canvasColor: tokens.bg,
    splashFactory: NoSplash.splashFactory,
    highlightColor: Colors.transparent,
    hoverColor: Colors.transparent,
    colorScheme: ColorScheme.fromSeed(seedColor: tokens.accent, brightness: brightness)
        .copyWith(primary: tokens.accent, surface: tokens.bg2, onSurface: tokens.text),
    extensions: [tokens],
  );
}
