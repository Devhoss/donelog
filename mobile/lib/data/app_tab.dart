import '../widgets/app_icons.dart';

/// The five destinations of the floating tab bar, in display order.
enum AppTab {
  today('Today', AppIconName.clock),
  calendar('Calendar', AppIconName.calendar),
  ledger('Ledger', AppIconName.ledger),
  review('Review', AppIconName.bars),
  settings('Settings', AppIconName.gear);

  const AppTab(this.label, this.icon);

  final String label;
  final AppIconName icon;
}
