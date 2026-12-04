import 'package:material_ui/material_ui.dart';

import '../data/app_store.dart';
import '../data/models.dart';
import '../data/session.dart';
import '../theme/app_theme.dart';
import '../theme/tokens.dart';
import '../widgets/common.dart';

class SettingsScreen extends StatelessWidget {
  const SettingsScreen({super.key, required this.session});

  final SessionController session;

  @override
  Widget build(BuildContext context) {
    final store = AppScope.of(context);
    final t = LogTokens.of(context);
    final topInset = MediaQuery.paddingOf(context).top;

    return ListView(
      padding: EdgeInsets.only(top: topInset + 12, bottom: 130),
      physics: const ClampingScrollPhysics(),
      children: [
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 22),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text('MAKE IT YOURS',
                  style: logText(size: 11, mono: true, letterSpacing: 1.8, color: t.faint)),
              const SizedBox(height: 10),
              Text('Settings',
                  style: logText(size: 31, weight: 700, height: 1.08, letterSpacing: -.78, color: t.text)),
            ],
          ),
        ),
        Container(
          margin: const EdgeInsets.fromLTRB(16, 16, 16, 0),
          padding: const EdgeInsets.all(15),
          decoration: BoxDecoration(
            color: t.bg2,
            border: Border.all(color: t.line),
            borderRadius: BorderRadius.circular(LogRadius.m),
          ),
          child: Row(
            children: [
              Container(
                width: 44,
                height: 44,
                decoration: BoxDecoration(color: t.okWash, borderRadius: BorderRadius.circular(14)),
                child: Center(
                  child: Text(
                    (session.user?.username ?? '?').substring(0, 1).toUpperCase(),
                    style: logText(size: 21, weight: 600, color: t.ok),
                  ),
                ),
              ),
              const SizedBox(width: 13),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(session.user?.username ?? 'you',
                        style: logText(size: 15.5, weight: 600, color: t.text)),
                    const SizedBox(height: 2),
                    Text(
                      '${session.user?.email ?? ''} · ${session.serverLabel}',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: logText(size: 11, mono: true, color: t.faint),
                    ),
                  ],
                ),
              ),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3),
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(999),
                  border: Border.all(color: t.line),
                ),
                child: Text(store.offline ? 'queued' : 'synced',
                    style: logText(size: 11, mono: true, color: t.faint)),
              ),
            ],
          ),
        ),
        _Section(
          title: 'Appearance',
          padding: const EdgeInsets.symmetric(horizontal: 15),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Row(
                  children: [
                    for (final theme in LogThemeName.values) ...[
                      if (theme != LogThemeName.values.first) const SizedBox(width: 9),
                      Expanded(child: _ThemeCard(store: store, theme: theme)),
                    ],
                  ],
                ),
              ),
              Padding(
                padding: const EdgeInsets.only(top: 8, bottom: 10),
                child: Text('TASK STYLE',
                    style: logText(size: 11, mono: true, letterSpacing: 1.7, color: t.faint)),
              ),
              Row(
                children: [
                  Expanded(child: _StyleCard(store: store, style: TaskStyle.ring)),
                  const SizedBox(width: 8),
                  Expanded(child: _StyleCard(store: store, style: TaskStyle.wash)),
                ],
              ),
              Padding(
                padding: const EdgeInsets.only(top: 18, bottom: 10),
                child: Text('ACCENT',
                    style: logText(size: 11, mono: true, letterSpacing: 1.7, color: t.faint)),
              ),
              Wrap(
                spacing: 9,
                runSpacing: 9,
                children: [
                  for (final accent in accentOrder) _Swatch(store: store, accent: accent),
                ],
              ),
              Padding(
                padding: const EdgeInsets.only(top: 12, bottom: 14),
                child: Text(
                  'The accent drives only action colour: primary buttons, selected states, active tabs. Category dots keep their own hues.',
                  style: logText(size: 12, height: 1.55, color: t.faint),
                ),
              ),
            ],
          ),
        ),
        _Section(
          title: 'Reminders',
          child: Column(
            children: [
              SettingRow(
                title: 'Phone reminders',
                subtitle: 'Alarm-accurate notifications on this device, even offline.',
                trailing: LogSwitch(
                  value: store.reminders,
                  onChanged: store.setReminders,
                  label: 'Phone reminders',
                ),
              ),
              SettingRow(title: 'Remind me by default', subtitle: 'Applied to anything without an explicit remind.', value: 'same day', onTap: () {}),
              SettingRow(title: 'Exact alarms', subtitle: 'Allowed · Alarms & reminders', onTap: () {}),
              const SettingRow(title: 'Time zone', subtitle: '“Today” and every reminder follow this.', value: 'Africa/Cairo'),
              SettingRow(
                title: 'Telegram channel',
                subtitle: store.telegramConnected
                    ? 'The evening digest has somewhere to go.'
                    : 'Not connected — connect a bot for the daily digest.',
                trailing: LogSwitch(
                  value: store.telegramConnected,
                  onChanged: (v) => _toggleTelegram(context, store, v),
                  label: 'Telegram channel',
                ),
              ),
            ],
          ),
        ),
        _Section(
          title: 'Daily digest',
          child: Column(
            children: [
              SettingRow(
                title: 'Evening digest',
                subtitle: 'A Telegram summary of what the ledger recorded.',
                trailing: LogSwitch(value: store.digest, onChanged: store.setDigest, label: 'Evening digest'),
              ),
              const SettingRow(title: 'Delivered at', value: '20:30'),
            ],
          ),
        ),
        _Section(
          title: 'Locale & defaults',
          child: Column(
            children: [
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 12, horizontal: 2),
                child: Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text('Time format', style: logText(size: 14.5, weight: 500, color: t.text)),
                          const SizedBox(height: 2),
                          Text('Applies to every time DoneLog shows.',
                              style: logText(size: 11.5, color: t.faint, height: 1.45)),
                        ],
                      ),
                    ),
                    SizedBox(
                      width: 168,
                      child: MiniSeg<String>(
                        options: const [('24-hour', '24-hour'), ('12-hour', '12-hour')],
                        value: store.timeFormat,
                        scroll: false,
                        onChanged: store.setTimeFormat,
                      ),
                    ),
                  ],
                ),
              ),
              SettingRow(
                title: 'Week starts on',
                subtitle: 'Drives “this week” in Review and the weekday parser.',
                value: store.weekStart,
                onTap: () => _pickOption(
                  context,
                  title: 'Week starts on',
                  options: const [
                    ('Monday', 'Monday'),
                    ('Sunday', 'Sunday'),
                    ('Saturday', 'Saturday'),
                  ],
                  current: store.weekStart,
                  onPick: store.setWeekStart,
                ),
              ),
              SettingRow(
                title: 'Default category',
                subtitle: 'Used when a capture has no #category token.',
                value: store.catOf(store.defaultCat)?.name ?? 'None',
                onTap: () => _pickOption(
                  context,
                  title: 'Default category',
                  options: [
                    ('None', 'None'),
                    for (final cat in store.cats) (cat.name, cat.name),
                  ],
                  current: store.catOf(store.defaultCat)?.name ?? 'None',
                  onPick: (name) => store.setDefaultCategory(
                    store.cats.where((c) => c.name == name).firstOrNull?.id,
                  ),
                ),
              ),
            ],
          ),
        ),
        _Section(
          title: 'Categories',
          child: Column(
            children: [
              for (final cat in store.cats)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 9),
                  child: Row(
                    children: [
                      GestureDetector(
                        onTap: () => _pickCategoryColor(context, store, cat.id, cat.color),
                        child: Container(
                          width: 26,
                          height: 26,
                          decoration: BoxDecoration(
                            color: cat.color.withValues(alpha: .22),
                            borderRadius: BorderRadius.circular(9),
                            border: Border.all(color: t.line),
                          ),
                          child: Center(
                            child: Container(
                              width: 12,
                              height: 12,
                              decoration: BoxDecoration(color: cat.color, shape: BoxShape.circle),
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextFormField(
                          initialValue: cat.name,
                          style: logText(size: 14, color: t.text),
                          decoration: const InputDecoration(border: InputBorder.none, isDense: true),
                          onChanged: (value) => store.renameCategory(cat.id, value),
                        ),
                      ),
                      Text(
                        '${store.openTasks.where((task) => task.cat == cat.id).length} open',
                        style: logText(size: 11, mono: true, color: t.faint),
                      ),
                    ],
                  ),
                ),
            ],
          ),
        ),
        _Section(
          title: 'Account & server',
          child: Column(
            children: [
              SettingRow(
                title: 'Server',
                subtitle: 'Self-hosted · your data never leaves your machines.',
                value: session.serverLabel,
              ),
              SettingRow(
                title: 'Export & backup',
                subtitle: 'Markdown · JSON · CSV',
                onTap: () => store.showToast('Export · Markdown · JSON · CSV'),
              ),
              SettingRow(
                title: 'Sign out',
                subtitle: 'Cues are cleared on this device; the ledger keeps everything.',
                danger: true,
                onTap: () => _confirm(
                  context,
                  title: 'Sign out?',
                  body: 'Sign out of DoneLog on this phone? The ledger on the server stays as it is.',
                  action: 'Yes, sign out',
                  onConfirm: session.signOut,
                ),
              ),
            ],
          ),
        ),
        _Section(
          title: 'This device',
          child: Column(
            children: [
              SettingRow(
                title: 'Reset local data',
                subtitle:
                    'Clears this phone’s copy and anything still queued. The server keeps everything.',
                danger: true,
                onTap: () => _confirm(
                  context,
                  title: 'Reset this device?',
                  body:
                      'Anything not synced yet is lost. This cannot be undone here; tasks and the record on the server are untouched.',
                  action: 'Yes, reset',
                  onConfirm: () async {
                    store.resetLocalData();
                    store.showToast('Local data reset');
                  },
                ),
              ),
              Padding(
                padding: const EdgeInsets.fromLTRB(2, 12, 2, 10),
                child: Text('self-hosted · a personal changelog · v1.1.0',
                    style: logText(size: 11, mono: true, color: t.faint)),
              ),
            ],
          ),
        ),
      ],
    );
  }

  void _toggleTelegram(BuildContext context, AppStore store, bool on) {
    if (!on) {
      store.showToast('Telegram channel disconnected');
      return;
    }
    store.showToast('Pair the bot in Settings · the digest sends a test message');
    _confirm(
      context,
      title: 'Connect the channel',
      body:
          'DoneLog sends the evening digest and password reset codes through the paired Telegram chat.',
      action: 'Connect',
      onConfirm: () async {
        store.telegramConnected = true;
        store.showToast('Telegram channel connected');
        store.touch();
      },
    );
  }

  void _confirm(
    BuildContext context, {
    required String title,
    required String body,
    required String action,
    required Future<void> Function() onConfirm,
  }) {
    showDialog<void>(
      context: context,
      builder: (ctx) {
        final t = LogTokens.of(ctx);
        return AlertDialog(
          backgroundColor: t.bg2,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(LogRadius.l)),
          title: Text(title, style: logText(size: 18, weight: 600, color: t.text)),
          content: Text(body, style: logText(size: 13, height: 1.55, color: t.dim)),
          actions: [
            LogButton('Cancel', onTap: () => Navigator.of(ctx).pop()),
            LogButton(action, kind: LogButtonKind.danger, onTap: () async {
              Navigator.of(ctx).pop();
              await onConfirm();
            }),
          ],
        );
      },
    );
  }

  void _pickOption(
    BuildContext context, {
    required String title,
    required List<(String, String)> options,
    required String current,
    required ValueChanged<String> onPick,
  }) {
    showLogSheet<void>(
      context,
      (ctx) {
        final t = LogTokens.of(ctx);
        return SafeArea(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Gripper(),
              SheetHead(label: title, onClose: () => Navigator.of(ctx).pop()),
              for (final (value, label) in options)
                FieldRow(
                  label: label,
                  value: value == current ? 'selected' : null,
                  valueColor: t.ok,
                  onTap: () {
                    Navigator.of(ctx).pop();
                    onPick(value);
                  },
                ),
              const SizedBox(height: 12),
            ],
          ),
        );
      },
    );
  }

  void _pickCategoryColor(BuildContext context, AppStore store, int id, Color current) {
    const swatches = [
      Color(0xFF4E9E6F),
      Color(0xFFC08A2D),
      Color(0xFF5B7EA6),
      Color(0xFFC25E4A),
      Color(0xFF8E68A8),
      Color(0xFFB489CC),
      Color(0xFF6FA8CC),
      Color(0xFFE4604A),
    ];
    showDialog<void>(
      context: context,
      builder: (ctx) {
        final t = LogTokens.of(ctx);
        return AlertDialog(
          backgroundColor: t.bg2,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(LogRadius.l)),
          title: Text('Category colour', style: logText(size: 18, weight: 600, color: t.text)),
          content: Wrap(
            spacing: 10,
            runSpacing: 10,
            children: [
              for (final color in swatches)
                GestureDetector(
                  onTap: () {
                    store.recolorCategory(id, color);
                    Navigator.of(ctx).pop();
                  },
                  child: Container(
                    width: 34,
                    height: 34,
                    decoration: BoxDecoration(
                      color: color,
                      borderRadius: BorderRadius.circular(11),
                      border: Border.all(
                        color: color == current ? t.text : Colors.transparent,
                        width: 2,
                      ),
                    ),
                  ),
                ),
            ],
          ),
        );
      },
    );
  }
}

class _Section extends StatelessWidget {
  const _Section({required this.title, required this.child, this.padding = const EdgeInsets.symmetric(horizontal: 15)});

  final String title;
  final Widget child;
  final EdgeInsets padding;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    return Container(
      margin: const EdgeInsets.fromLTRB(16, 14, 16, 0),
      padding: padding.copyWith(top: 4, bottom: 4),
      decoration: BoxDecoration(
        color: t.bg2,
        border: Border.all(color: t.line),
        borderRadius: BorderRadius.circular(LogRadius.m),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(2, 13, 2, 3),
            child: Text(title.toUpperCase(),
                style: logText(size: 11, mono: true, letterSpacing: 2.2, color: t.faint)),
          ),
          child,
        ],
      ),
    );
  }
}

class _ThemeCard extends StatelessWidget {
  const _ThemeCard({required this.store, required this.theme});

  final AppStore store;
  final LogThemeName theme;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    final selected = store.theme == theme;
    final (label, blurb, bg, fg, accent) = switch (theme) {
      LogThemeName.ink => ('Near-black', 'black', const Color(0xFF0B0C0F), const Color(0xFFECEFF4), const Color(0xFF4C93FF)),
      LogThemeName.charcoal => ('Charcoal', 'softer', const Color(0xFF17181C), const Color(0xFFECEFF4), const Color(0xFF838D9C)),
      LogThemeName.paper => ('Paper', 'daylight', const Color(0xFFD9ECEF), const Color(0xFF14283A), const Color(0xFF0B8F6A)),
    };
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: () => store.setTheme(theme),
      child: Container(
        padding: const EdgeInsets.all(8),
        decoration: BoxDecoration(
          color: t.bg,
          borderRadius: BorderRadius.circular(LogRadius.m),
          border: Border.all(color: selected ? t.accent : t.line),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Container(
              height: 44,
              decoration: BoxDecoration(
                color: bg,
                borderRadius: BorderRadius.circular(9),
                border: Border.all(color: t.line),
              ),
              child: Stack(
                children: [
                  Positioned(left: 8, top: 9, child: _bar(24, 5, fg)),
                  Positioned(left: 8, top: 20, child: _bar(36, 5, fg.withValues(alpha: .35))),
                  Positioned(left: 8, bottom: 8, child: Container(
                    width: 15,
                    height: 15,
                    decoration: BoxDecoration(color: accent, shape: BoxShape.circle),
                  )),
                ],
              ),
            ),
            const SizedBox(height: 8),
            Text(label, style: logText(size: 12, weight: 500, color: t.text)),
            Text(blurb.toUpperCase(),
                style: logText(size: 11, mono: true, letterSpacing: .55, color: t.faint)),
          ],
        ),
      ),
    );
  }

  static Widget _bar(double w, double h, Color color) => Container(
        width: w,
        height: h,
        decoration: BoxDecoration(color: color, borderRadius: BorderRadius.circular(3)),
      );
}

class _StyleCard extends StatelessWidget {
  const _StyleCard({required this.store, required this.style});

  final AppStore store;
  final TaskStyle style;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    final selected = store.style == style;
    const preview = Color(0xFFE8A33D);
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: () => store.setStyle(style),
      child: Container(
        padding: const EdgeInsets.all(8),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: selected ? t.accent : t.line),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Container(
              height: 38,
              padding: const EdgeInsets.symmetric(horizontal: 10),
              decoration: BoxDecoration(
                color: style == TaskStyle.wash ? t.mix(preview, .13, t.bg2) : t.bg2,
                borderRadius: BorderRadius.circular(11),
                border: Border.all(
                  color: style == TaskStyle.wash ? t.mix(preview, .26, t.line) : t.line,
                ),
              ),
              child: Row(
                children: [
                  Container(
                    width: 13,
                    height: 13,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      border: Border.all(
                        color: style == TaskStyle.ring ? preview : t.text.withValues(alpha: .3),
                        width: 1.7,
                      ),
                    ),
                  ),
                  const SizedBox(width: 7),
                  Expanded(
                    child: Container(
                      height: 5,
                      decoration: BoxDecoration(
                        color: t.line2,
                        borderRadius: BorderRadius.circular(3),
                      ),
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 8),
            Text(style == TaskStyle.ring ? 'Ring' : 'Wash',
                style: logText(size: 13, weight: 600, color: t.text)),
            Text(style == TaskStyle.ring ? 'Category-colored tick' : 'Soft tinted card',
                style: logText(size: 11, color: t.faint)),
          ],
        ),
      ),
    );
  }
}

class _Swatch extends StatelessWidget {
  const _Swatch({required this.store, required this.accent});

  final AppStore store;
  final LogAccent accent;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    final selected = store.accent == accent;
    final color = accentHex(accent, store.theme);
    return GestureDetector(
      onTap: () => store.setAccent(accent),
      child: Container(
        width: 34,
        height: 34,
        decoration: BoxDecoration(
          color: color,
          borderRadius: BorderRadius.circular(11),
          boxShadow: selected
              ? [
                  BoxShadow(color: t.bg2, spreadRadius: 2),
                  BoxShadow(color: t.text, spreadRadius: 4),
                ]
              : null,
        ),
      ),
    );
  }
}
