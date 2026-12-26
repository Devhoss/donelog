import 'dart:ui' show ImageFilter;

import 'package:material_ui/material_ui.dart';

import '../data/app_tab.dart';
import '../theme/app_theme.dart';
import '../theme/tokens.dart';
import 'app_icons.dart';

export '../data/app_tab.dart';

/// The hovering bar from the prototype:
/// `left:14px; right:14px; bottom:14px; padding:7px; border:1px solid var(--line);
///  border-radius:30px; background:color-mix(var(--bg2) 82%, transparent);
///  box-shadow:var(--shadow)` with a 24px pill on the selected item.
class FloatingTabBar extends StatelessWidget {
  const FloatingTabBar({
    super.key,
    required this.selected,
    required this.onSelect,
    this.bottomInset = 0,
  });

  final AppTab selected;
  final ValueChanged<AppTab> onSelect;
  final double bottomInset;

  @override
  Widget build(BuildContext context) {
    final tokens = LogTokens.of(context);
    const edge = 14.0;
    const radius = Radius.circular(LogRadius.tabbar);

    return Padding(
      padding: EdgeInsets.only(left: edge, right: edge, bottom: edge + bottomInset),
      child: DecoratedBox(
        decoration: BoxDecoration(
          borderRadius: const BorderRadius.all(radius),
          border: Border.all(color: tokens.line),
          boxShadow: tokens.shadow,
        ),
        child: ClipRRect(
          borderRadius: const BorderRadius.all(radius),
          child: BackdropFilter(
            filter: ImageFilter.blur(sigmaX: 16, sigmaY: 16),
            child: ColoredBox(
              color: tokens.bg2.withValues(alpha: .82),
              child: Padding(
                padding: const EdgeInsets.all(7),
                child: Row(
                  children: [
                    for (final tab in AppTab.values)
                      Expanded(
                        child: _TabButton(
                          tab: tab,
                          selected: tab == selected,
                          tokens: tokens,
                          onTap: () => onSelect(tab),
                        ),
                      ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _TabButton extends StatelessWidget {
  const _TabButton({
    required this.tab,
    required this.selected,
    required this.tokens,
    required this.onTap,
  });

  final AppTab tab;
  final bool selected;
  final LogTokens tokens;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final colour = selected ? tokens.text : tokens.faint;
    return Semantics(
      button: true,
      selected: selected,
      label: tab.label,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 160),
          curve: Curves.easeOut,
          padding: const EdgeInsets.symmetric(vertical: 7),
          decoration: BoxDecoration(
            color: selected ? tokens.accentWash : Colors.transparent,
            borderRadius: BorderRadius.circular(LogRadius.tabButton),
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              AppIcon(tab.icon, size: 21, color: selected ? tokens.accent : tokens.faint),
              const SizedBox(height: 3),
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 4),
                child: FittedBox(
                  fit: BoxFit.scaleDown,
                  child: Text(
                    tab.label,
                    textAlign: TextAlign.center,
                    softWrap: false,
                    maxLines: 1,
                    style: logText(size: 11, weight: 500, color: colour, letterSpacing: .11),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
