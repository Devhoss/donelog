import 'dart:typed_data';

import 'package:material_ui/material_ui.dart';

import '../theme/app_theme.dart';
import '../theme/tokens.dart';

/// The account's picture in a thin neutral ring. Without a picture it draws
/// the account's initial on the accent gradient — never the checkmark icon,
/// so it cannot be mistaken for the DoneLog mark.
class LogAvatar extends StatelessWidget {
  const LogAvatar({
    super.key,
    this.bytes,
    required this.initial,
    this.size = 44,
    this.ring = true,
  });

  final Uint8List? bytes;
  final String initial;
  final double size;
  final bool ring;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    final ringColor = Colors.white.withValues(alpha: .18);
    final trimmed = initial.trim();
    final label = trimmed.isEmpty ? '?' : String.fromCharCode(trimmed.runes.first).toUpperCase();
    return Semantics(
      label: 'Profile picture',
      child: SizedBox(
        width: size,
        height: size,
        child: Container(
          width: size,
          height: size,
          padding: EdgeInsets.zero,
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            border: ring ? Border.all(color: ringColor, width: 1.2) : null,
          ),
          child: ClipOval(
            child: bytes == null
                ? _Initial(letter: label, size: size, tokens: t)
                : Image.memory(
                    bytes!,
                    width: size,
                    height: size,
                    fit: BoxFit.cover,
                    gaplessPlayback: true,
                    filterQuality: FilterQuality.medium,
                    errorBuilder: (_, _, _) => _Initial(letter: label, size: size, tokens: t),
                  ),
          ),
        ),
      ),
    );
  }
}

class _Initial extends StatelessWidget {
  const _Initial({required this.letter, required this.size, required this.tokens});

  final String letter;
  final double size;
  final LogTokens tokens;

  @override
  Widget build(BuildContext context) {
    return DecoratedBox(
      decoration: BoxDecoration(shape: BoxShape.circle, gradient: tokens.avatarGradient),
      child: Center(
        child: Text(
          letter,
          style: logText(
            size: size * .4,
            weight: 600,
            color: tokens.accentInk,
            letterSpacing: -.02 * size,
          ),
        ),
      ),
    );
  }
}
