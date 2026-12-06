import 'dart:typed_data';

import 'package:flutter/services.dart' show Clipboard, ClipboardData;
import 'package:image_picker/image_picker.dart';
import 'package:material_ui/material_ui.dart';

import '../app_version.dart';
import '../data/api_client.dart' show ApiException;
import '../data/app_store.dart';
import '../data/avatar_store.dart';
import '../data/models.dart';
import '../data/session.dart';
import 'avatar_crop_screen.dart';
import '../services/local_reminders.dart';
import '../theme/app_theme.dart';
import '../theme/tokens.dart';
import '../util/dates.dart';
import '../widgets/app_icons.dart';
import '../widgets/avatar.dart';
import '../widgets/common.dart';

class SettingsScreen extends StatefulWidget {
  const SettingsScreen({super.key, required this.session});

  final SessionController session;

  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> {
  ReminderStatus? _reminders;

  SessionController get session => widget.session;

  @override
  void initState() {
    super.initState();
    _refreshReminderStatus();
  }

  Future<void> _refreshReminderStatus() async {
    final status = await LocalReminders.status();
    if (mounted) setState(() => _reminders = status);
  }

  @override
  Widget build(BuildContext context) {
    final store = AppScope.of(context);
    final avatar = AvatarScope.of(context);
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
              // The picture itself is the control: tap it to pick a new one.
              Semantics(
                button: true,
                label: 'Change profile picture',
                child: GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onTap: avatar.busy ? null : () => _changePhoto(store, avatar),
                  child: LogAvatar(
                    bytes: avatar.image,
                    initial: session.user?.username ?? '?',
                    size: 44,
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
                    if (avatar.hasImage)
                      GestureDetector(
                        behavior: HitTestBehavior.opaque,
                        onTap: avatar.busy ? null : () => _removePhoto(store, avatar),
                        child: Padding(
                          padding: const EdgeInsets.only(top: 4, bottom: 1, right: 8),
                          child: Text('Remove photo',
                              style: logText(size: 11, mono: true, color: t.faint)),
                        ),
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
                subtitle: 'Local alarms on this device · they fire even with the server off.',
                trailing: LogSwitch(
                  value: store.phoneReminders,
                  onChanged: (v) => _togglePhoneReminders(context, store, v),
                  label: 'Phone reminders',
                ),
              ),
              SettingRow(
                title: 'Notification permission',
                subtitle: _permissionNote,
                value: _permissionLabel,
                onTap: () => _permissionAction(),
              ),
              SettingRow(
                title: 'Exact alarms',
                subtitle: 'Android · Alarms & reminders. Without it an alarm can arrive late.',
                value: _reminders == null ? '—' : (_reminders!.exact ? 'allowed' : 'not allowed'),
                onTap: () async {
                  await LocalReminders.openExactAlarmSettings();
                  await _refreshReminderStatus();
                },
              ),
              SettingRow(
                title: 'Alarms registered',
                subtitle: _reminders?.nextAt == null
                    ? 'Nothing scheduled ahead.'
                    : 'Next ${fmtDay(_reminders!.nextAt!)} · ${timeOf(_reminders!.nextAt!)}',
                value: '${_reminders?.scheduled ?? 0}',
                onTap: _refreshReminderStatus,
              ),
              SettingRow(
                title: 'Send a test notification',
                subtitle: 'Posts one now, so you can check Android shows it.',
                onTap: () async {
                  if (!LocalReminders.supported) return;
                  await LocalReminders.requestPermission();
                  await LocalReminders.showTest();
                  await _refreshReminderStatus();
                },
              ),
              SettingRow(
                title: 'Remind me by default',
                subtitle: 'At the due time when one is set, otherwise 09:00 local.',
                trailing: LogSwitch(
                  value: store.reminders,
                  onChanged: store.setReminders,
                  label: 'Remind me by default',
                ),
              ),
              SettingRow(
                title: 'Telegram channel',
                subtitle: store.telegramConnected
                    ? '${store.telegramBot.isEmpty ? 'Bot' : store.telegramBot} · chat ${store.telegramChat.isEmpty ? '—' : store.telegramChat}'
                    : 'Not connected — connect a bot for the daily digest.',
                value: store.telegramConnected ? 'connected' : 'not connected',
                onTap: () => _telegramDialog(context, store),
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
              SettingRow(
                title: 'Delivered at',
                subtitle: 'Sent daily in ${store.timezone}.',
                value: store.digestTime,
                onTap: () => _pickDigestTime(context, store),
              ),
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
                    ('Saturday', 'Saturday'),
                    ('Sunday', 'Sunday'),
                    ('Monday', 'Monday'),
                    ('Tuesday', 'Tuesday'),
                    ('Wednesday', 'Wednesday'),
                    ('Thursday', 'Thursday'),
                    ('Friday', 'Friday'),
                  ],
                  current: store.weekStart,
                  onPick: store.setWeekStart,
                ),
              ),
              SettingRow(
                title: 'Time zone',
                subtitle: '“Today”, reminders and the digest follow this.',
                value: store.timezone,
                onTap: () => _pickOption(
                  context,
                  title: 'Time zone',
                  options: [
                    for (final zone in _timezones(store.timezone)) (zone, zone),
                  ],
                  current: store.timezone,
                  onPick: store.setTimezone,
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
                    for (final cat in store.cats.where((c) => !c.archived)) (cat.name, cat.name),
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
              SettingRow(
                title: 'New category',
                subtitle: 'Name and colour · reachable from #tags in the composer.',
                onTap: () => _addCategory(context, store),
              ),
              for (final cat in store.cats.where((c) => !c.archived))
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
                          key: ValueKey('cat-${cat.id}-${cat.name}'),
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
                      GestureDetector(
                        behavior: HitTestBehavior.opaque,
                        onTap: () => _confirm(
                          context,
                          title: 'Archive ${cat.name}?',
                          body:
                              'It leaves the pickers and the composer. Every record that used it keeps its name and colour.',
                          action: 'Archive',
                          onConfirm: () async => store.archiveCategory(cat.id),
                        ),
                        child: Padding(
                          padding: const EdgeInsets.only(left: 10, right: 2, top: 4, bottom: 4),
                          child: AppIcon(AppIconName.close, size: 14, color: t.faint, strokeWidth: 2),
                        ),
                      ),
                    ],
                  ),
                ),
              if (store.cats.any((c) => c.archived)) ...[
                Padding(
                  padding: const EdgeInsets.only(top: 14, bottom: 2),
                  child: Align(
                    alignment: Alignment.centerLeft,
                    child: Text(
                      'ARCHIVED',
                      style: logText(size: 10.5, mono: true, letterSpacing: 1.6, color: t.faint),
                    ),
                  ),
                ),
                for (final cat in store.cats.where((c) => c.archived))
                  SettingRow(
                    title: cat.name,
                    subtitle: 'Kept on every historical record.',
                    value: 'restore',
                    onTap: () => store.restoreCategory(cat.id),
                  ),
              ],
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
                onTap: () => _changeServer(context, session, store),
              ),
              SettingRow(
                title: 'Export & backup',
                subtitle: 'This month’s ledger as Markdown, from the server.',
                onTap: () => _exportDialog(context, store),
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
                child: Text('self-hosted · a personal changelog · v$doneLogVersion',
                    style: logText(size: 11, mono: true, color: t.faint)),
              ),
            ],
          ),
        ),
      ],
    );
  }

  /// Gallery pick → square crop → upload. A failure keeps the old picture:
  /// the cache is only replaced once the server accepted the new one.
  Future<void> _changePhoto(AppStore store, AvatarStore avatar) async {
    XFile? picked;
    try {
      picked = await ImagePicker().pickImage(
        source: ImageSource.gallery,
        maxWidth: 2048,
        maxHeight: 2048,
        imageQuality: 92,
      );
    } catch (_) {
      store.showToast('Could not open the gallery', warn: true);
      return;
    }
    if (picked == null) return;
    final bytes = await picked.readAsBytes();
    if (!mounted) return;
    final cropped = await Navigator.of(context).push<Uint8List>(
      MaterialPageRoute(
        builder: (_) => AvatarCropScreen(bytes: bytes),
        fullscreenDialog: true,
      ),
    );
    if (cropped == null || !mounted) return;
    try {
      await avatar.upload(cropped);
      if (mounted) store.showToast('Profile picture updated');
    } on ApiException catch (e) {
      if (!mounted) return;
      store.showToast(
        e.status == 413 ? 'That picture is too large' : 'Could not upload the picture. ${e.message}',
        warn: true,
      );
    } catch (_) {
      if (mounted) store.showToast('Could not upload the picture', warn: true);
    }
  }

  void _removePhoto(AppStore store, AvatarStore avatar) {
    _confirm(
      context,
      title: 'Remove photo?',
      body: 'The picture is deleted from the server. Your initial takes its place on every device.',
      action: 'Yes, remove',
      onConfirm: () async {
        try {
          await avatar.remove();
          store.showToast('Profile picture removed');
        } catch (_) {
          store.showToast('Could not remove the picture', warn: true);
        }
      },
    );
  }

  String get _permissionLabel => switch (_reminders?.permission) {
        'granted' => 'granted',
        'denied' => 'blocked',
        'prompt' => 'not asked',
        _ => '—',
      };

  String get _permissionNote => switch (_reminders?.permission) {
        'granted' => 'DoneLog can post reminders on this phone.',
        'denied' => 'Blocked in Android settings · tap to open them.',
        'prompt' => 'Tap to allow notifications.',
        _ => 'Not available on this device.',
      };

  Future<void> _permissionAction() async {
    final status = _reminders;
    if (status == null) return;
    if (status.permission == 'denied') {
      await LocalReminders.openNotificationSettings();
    } else {
      await LocalReminders.requestPermission();
      await Future<void>.delayed(const Duration(milliseconds: 350));
    }
    await _refreshReminderStatus();
  }

  Future<void> _togglePhoneReminders(BuildContext context, AppStore store, bool on) async {
    if (!on) {
      store.setPhoneReminders(false);
      await _refreshReminderStatus();
      return;
    }
    if (!LocalReminders.supported) {
      store.showToast('Phone reminders need the Android app', warn: true);
      await _refreshReminderStatus();
      return;
    }
    final current = _reminders ?? await LocalReminders.status();
    if (current != null && !current.granted) {
      final granted = await LocalReminders.requestPermission();
      final after = await LocalReminders.status();
      if (!granted || (after != null && !after.granted)) {
        store.setPhoneReminders(false);
        store.showToast('Notifications blocked · allow DoneLog in Android settings', warn: true);
        await _refreshReminderStatus();
        return;
      }
    }
    store.setPhoneReminders(true);
    store.showToast('Reminders on this phone');
    await Future<void>.delayed(const Duration(milliseconds: 400));
    await _refreshReminderStatus();
  }

  static const _zones = [
    'UTC',
    'Africa/Cairo',
    'Africa/Lagos',
    'Africa/Nairobi',
    'Europe/London',
    'Europe/Berlin',
    'Europe/Paris',
    'Europe/Istanbul',
    'Europe/Moscow',
    'America/New_York',
    'America/Chicago',
    'America/Denver',
    'America/Los_Angeles',
    'America/Sao_Paulo',
    'Asia/Dubai',
    'Asia/Riyadh',
    'Asia/Karachi',
    'Asia/Kolkata',
    'Asia/Singapore',
    'Asia/Tokyo',
    'Australia/Sydney',
  ];

  List<String> _timezones(String current) => [
        if (!_zones.contains(current)) current,
        ..._zones,
      ];

  Future<void> _pickDigestTime(BuildContext context, AppStore store) async {
    final parts = store.digestTime.split(':');
    final initial = TimeOfDay(
      hour: parts.length == 2 ? int.tryParse(parts[0]) ?? 8 : 8,
      minute: parts.length == 2 ? int.tryParse(parts[1]) ?? 30 : 30,
    );
    final picked = await showTimePicker(context: context, initialTime: initial);
    if (picked == null) return;
    store.setDigestTime(
      '${picked.hour.toString().padLeft(2, '0')}:${picked.minute.toString().padLeft(2, '0')}',
    );
  }

  Future<void> _addCategory(BuildContext context, AppStore store) async {
    final name = TextEditingController();
    var color = const Color(0xFF5B7EA6);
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
    final create = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDialogState) {
          final t = LogTokens.of(ctx);
          return AlertDialog(
            backgroundColor: t.bg2,
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(LogRadius.l)),
            title: Text('New category', style: logText(size: 18, weight: 600, color: t.text)),
            content: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                TextField(
                  controller: name,
                  autofocus: true,
                  style: logText(size: 14, color: t.text),
                  decoration: InputDecoration(
                    hintText: 'Name · e.g. Garden',
                    hintStyle: logText(size: 13, color: t.faint),
                  ),
                ),
                const SizedBox(height: 14),
                Wrap(
                  spacing: 10,
                  runSpacing: 10,
                  children: [
                    for (final swatch in swatches)
                      GestureDetector(
                        onTap: () => setDialogState(() => color = swatch),
                        child: Container(
                          width: 34,
                          height: 34,
                          decoration: BoxDecoration(
                            color: swatch,
                            borderRadius: BorderRadius.circular(11),
                            border: Border.all(
                              color: swatch == color ? t.text : Colors.transparent,
                              width: 2,
                            ),
                          ),
                        ),
                      ),
                  ],
                ),
              ],
            ),
            actions: [
              LogButton('Cancel', onTap: () => Navigator.of(ctx).pop(false)),
              LogButton(
                'Add',
                kind: LogButtonKind.primary,
                onTap: () => Navigator.of(ctx).pop(true),
              ),
            ],
          );
        },
      ),
    );
    if (create != true) return;
    final title = name.text.trim();
    if (title.isEmpty) return;
    final ok = await store.addCategory(title, color);
    if (!ok) store.showToast('Category not added · the name must be unique', warn: true);
  }

  Future<void> _exportDialog(BuildContext context, AppStore store) async {
    final month = monthKey(store.today);
    final markdown = await store.exportMarkdown();
    if (markdown == null || !context.mounted) return;
    await showDialog<void>(
      context: context,
      builder: (ctx) {
        final t = LogTokens.of(ctx);
        return AlertDialog(
          backgroundColor: t.bg2,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(LogRadius.l)),
          title: Text('Export · ${monthLabel(month)}', style: logText(size: 18, weight: 600, color: t.text)),
          content: ConstrainedBox(
            constraints: const BoxConstraints(maxHeight: 380),
            child: SingleChildScrollView(
              child: SelectableText(
                markdown,
                style: logText(size: 11.5, mono: true, color: t.dim, height: 1.5),
              ),
            ),
          ),
          actions: [
            LogButton('Close', onTap: () => Navigator.of(ctx).pop()),
            LogButton(
              'Copy',
              kind: LogButtonKind.primary,
              onTap: () async {
                await Clipboard.setData(ClipboardData(text: markdown));
                if (ctx.mounted) Navigator.of(ctx).pop();
                store.showToast('Markdown copied');
              },
            ),
          ],
        );
      },
    );
  }

  Future<void> _telegramDialog(BuildContext context, AppStore store) async {
    final token = TextEditingController();
    final chat = TextEditingController();
    var busy = false;
    await showDialog<void>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDialogState) {
          final t = LogTokens.of(ctx);
          return AlertDialog(
            backgroundColor: t.bg2,
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(LogRadius.l)),
            title: Text('Telegram channel', style: logText(size: 18, weight: 600, color: t.text)),
            content: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  store.telegramConnected
                      ? '${store.telegramBot.isEmpty ? 'Bot' : store.telegramBot} · chat ${store.telegramChat.isEmpty ? '—' : store.telegramChat}\nThe token is stored on the server only and never shown again.'
                      : 'Talk to @BotFather, create a bot and copy its token. Send /start to the bot, then connect. Chat ID is optional.',
                  style: logText(size: 12.5, color: t.dim, height: 1.55),
                ),
                if (!store.telegramConnected) ...[
                  const SizedBox(height: 14),
                  TextField(
                    controller: token,
                    obscureText: true,
                    autocorrect: false,
                    enableSuggestions: false,
                    style: logText(size: 13, mono: true, color: t.text),
                    decoration: InputDecoration(
                      hintText: 'Bot token · 123456:ABC…',
                      hintStyle: logText(size: 12.5, color: t.faint),
                    ),
                  ),
                  const SizedBox(height: 8),
                  TextField(
                    controller: chat,
                    keyboardType: TextInputType.number,
                    style: logText(size: 13, mono: true, color: t.text),
                    decoration: InputDecoration(
                      hintText: 'Chat ID · optional',
                      hintStyle: logText(size: 12.5, color: t.faint),
                    ),
                  ),
                ],
              ],
            ),
            actions: store.telegramConnected
                ? [
                    LogButton('Close', onTap: () => Navigator.of(ctx).pop()),
                    LogButton(
                      busy ? 'Working…' : 'Disconnect',
                      kind: LogButtonKind.danger,
                      onTap: busy
                          ? null
                          : () async {
                              setDialogState(() => busy = true);
                              await store.disconnectTelegram();
                              if (ctx.mounted) Navigator.of(ctx).pop();
                            },
                    ),
                  ]
                : [
                    LogButton('Cancel', onTap: () => Navigator.of(ctx).pop()),
                    LogButton(
                      busy ? 'Connecting…' : 'Connect & test',
                      kind: LogButtonKind.primary,
                      onTap: busy
                          ? null
                          : () async {
                              if (token.text.trim().isEmpty) {
                                store.showToast('Paste the bot token first', warn: true);
                                return;
                              }
                              setDialogState(() => busy = true);
                              final ok = await store.connectTelegram(token.text, chat.text);
                              if (!ctx.mounted) return;
                              if (ok) {
                                Navigator.of(ctx).pop();
                              } else {
                                setDialogState(() => busy = false);
                              }
                            },
                    ),
                  ],
          );
        },
      ),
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

  Future<void> _changeServer(
    BuildContext context,
    SessionController session,
    AppStore store,
  ) async {
    final controller = TextEditingController(text: session.serverUrl ?? '');
    final value = await showDialog<String>(
      context: context,
      builder: (ctx) {
        final dt = LogTokens.of(ctx);
        return AlertDialog(
          backgroundColor: dt.bg2,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(LogRadius.l)),
          title: Text('Server address', style: logText(size: 18, weight: 600, color: dt.text)),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              TextField(
                controller: controller,
                autofocus: true,
                keyboardType: TextInputType.url,
                autocorrect: false,
                enableSuggestions: false,
                style: logText(size: 14, mono: true, color: dt.text),
                decoration: InputDecoration(
                  hintText: 'https://donelog.tailnet.ts.net',
                  hintStyle: logText(size: 13, color: dt.faint),
                ),
              ),
              const SizedBox(height: 10),
              Text(
                'https:// anywhere, or http:// on your home network.',
                style: logText(size: 12, color: dt.faint, height: 1.5),
              ),
            ],
          ),
          actions: [
            LogButton('Cancel', onTap: () => Navigator.of(ctx).pop()),
            LogButton(
              'Save',
              kind: LogButtonKind.primary,
              onTap: () => Navigator.of(ctx).pop(controller.text),
            ),
          ],
        );
      },
    );
    if (value == null || value.trim().isEmpty) return;
    final ok = await session.connectServer(value);
    if (!context.mounted) return;
    if (!ok) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
        content: Text(
          session.error ?? 'Could not reach that server.',
          style: logText(size: 12, color: LogTokens.of(context).text),
        ),
        backgroundColor: LogTokens.of(context).bg3,
      ));
      return;
    }
    store.showToast('Server · ${session.serverLabel}');
    await store.refresh();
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
          top: false,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Gripper(),
                SheetHead(label: title, onClose: () => Navigator.of(ctx).pop()),
                // A long list (the 21 time zones) scrolls instead of pushing
                // the sheet past the bottom of the screen.
                Flexible(
                  child: SingleChildScrollView(
                    physics: const ClampingScrollPhysics(),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        for (final (value, label) in options)
                          FieldRow(
                            label: label,
                            trailing: value == current
                                ? AppIcon(AppIconName.check, size: 15, color: t.ok, strokeWidth: 2.2)
                                : null,
                            onTap: () {
                              Navigator.of(ctx).pop();
                              onPick(value);
                            },
                          ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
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
