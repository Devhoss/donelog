import 'dart:io';

import 'package:file_picker/file_picker.dart';
import 'package:material_ui/material_ui.dart';
import 'package:path_provider/path_provider.dart';
import 'package:share_plus/share_plus.dart';
import 'package:url_launcher/url_launcher.dart';

import '../data/api_client.dart';
import '../data/app_store.dart';
import '../data/app_tab.dart';
import '../data/capture_parse.dart';
import '../data/models.dart';
import '../data/recurrence_math.dart';
import '../theme/app_theme.dart';
import '../theme/tokens.dart';
import '../util/dates.dart';
import 'app_icons.dart';
import 'common.dart';

// ------------------------------------------------------------------ composer

Future<void> showComposer(BuildContext context, {DateTime? date}) {
  final store = AppScope.of(context);
  return showLogSheet(context, (ctx) => _ComposerSheet(store: store, date: date));
}

class _ComposerSheet extends StatefulWidget {
  const _ComposerSheet({required this.store, this.date});

  final AppStore store;

  /// When the Calendar opens the composer, its selected day prefills the
  /// sentence so the target date is visible before typing.
  final DateTime? date;

  @override
  State<_ComposerSheet> createState() => _ComposerSheetState();
}

class _ComposerSheetState extends State<_ComposerSheet> {
  TextEditingController? _controller;
  bool _flag = false;
  bool _remind = false;
  String _anchor = 'fixed';
  DateTime? _endDate;

  @override
  void dispose() {
    _controller?.dispose();
    super.dispose();
  }

  void _insert(String text) {
    final value = _controller!.value;
    final selection = value.selection;
    final at = selection.isValid ? selection.baseOffset : value.text.length;
    final next = value.text.replaceRange(at < 0 ? value.text.length : at, at < 0 ? value.text.length : at, ' $text ');
    _controller!.value = TextEditingValue(
      text: next,
      selection: TextSelection.collapsed(offset: next.length),
    );
    setState(() {});
  }

  /// Used by the "Use example" hint.
  void setText(String value) {
    _controller?.text = value;
    setState(() {});
  }

  /// The date the first repeat lands on: the parsed/prefilled due date, or
  /// today when the sentence has none yet.
  DateTime _initialRecurrenceDay(AppStore store, CaptureParse parsed) =>
      dateOnly(resolveDate(parsed.dateText, store.today) ?? widget.date ?? store.today);

  Future<void> _pickEndDate(DateTime earliest) async {
    final picked = await showDatePicker(
      context: context,
      initialDate: _endDate == null || _endDate!.isBefore(earliest) ? earliest : _endDate!,
      firstDate: earliest,
      lastDate: DateTime(earliest.year + 10, 12, 31),
    );
    if (picked != null && mounted) setState(() => _endDate = dateOnly(picked));
  }

  void _log(bool endInvalid, CaptureParse parsed) {
    if (endInvalid) return;
    widget.store.logCapture(
      _controller?.text ?? '',
      forceFlag: _flag,
      forceRemind: _remind,
      recurrenceAnchor: _anchor,
      recurrenceEnd: parsed.rec.isEmpty ? null : _endDate,
    );
    Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    final store = widget.store;
    final activeCats = store.cats.where((c) => !c.archived).toList();
    final controller = _controller ??= (HighlightingController(cats: activeCats, tokens: t)
      ..text = widget.date == null ? '' : '${captureDatePhrase(widget.date!, widget.store.today)} ');
    final parsed = parseCapture(controller.text);
    final cat = categoryFor(activeCats, parsed.categoryName);
    final initialDay = _initialRecurrenceDay(store, parsed);
    final endInvalid = parsed.rec.isNotEmpty && _endDate != null && _endDate!.isBefore(initialDay);
    final canLog = !parsed.isEmpty && !endInvalid;

    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Gripper(),
          SheetHead(label: 'New record', onClose: () => Navigator.of(context).pop()),
          Flexible(
            child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(18, 0, 18, 18),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  TextField(
                    controller: controller,
                    autofocus: true,
                    maxLines: null,
                    minLines: 2,
                    textCapitalization: TextCapitalization.sentences,
                    cursorColor: t.text,
                    style: logText(size: 22, weight: 500, height: 1.35, color: t.text, letterSpacing: -.2),
                    decoration: InputDecoration(
                      isDense: true,
                      border: InputBorder.none,
                      hintText: 'What got done?',
                      hintStyle: logText(size: 22, weight: 500, color: t.faint),
                    ),
                    onChanged: (_) => setState(() {}),
                    onSubmitted: (_) => canLog ? _log(endInvalid, parsed) : null,
                  ),
                  const SizedBox(height: 12),
                  Wrap(
                    spacing: 7,
                    runSpacing: 7,
                    children: [
                      _Toggle(
                        label: parsed.categoryName != null ? '#${parsed.categoryName}' : '#category',
                        active: parsed.categoryName != null,
                        color: cat?.color,
                        onTap: () => _insert('#Money'),
                      ),
                      _Toggle(label: 'today', active: false, onTap: () => _insert('today')),
                      _Toggle(label: 'tomorrow', active: false, onTap: () => _insert('tomorrow')),
                      _Toggle(
                        label: 'Flag',
                        icon: AppIconName.flag,
                        active: _flag || parsed.flag,
                        activeColor: t.danger,
                        onTap: () => setState(() => _flag = !_flag),
                      ),
                      _Toggle(
                        label: 'Remind',
                        icon: AppIconName.bell,
                        active: _remind || parsed.remind,
                        activeColor: t.ok,
                        onTap: () => setState(() => _remind = !_remind),
                      ),
                      _Toggle(label: 'weekly', active: false, onTap: () => _insert('weekly')),
                    ],
                  ),
                  const SizedBox(height: 14),
                  _ParseHint(parsed: parsed, cat: cat, flag: _flag, remind: _remind),
                  if (parsed.rec.isNotEmpty) ...[
                    const SizedBox(height: 16),
                    Text(
                      'NEXT INSTANCE',
                      style: logText(size: 10.5, mono: true, letterSpacing: 1.2, color: t.faint),
                    ),
                    const SizedBox(height: 6),
                    MiniSeg<String>(
                      options: const [('fixed', 'fixed date'), ('completion', 'from completion')],
                      value: _anchor,
                      scroll: false,
                      onChanged: (value) => setState(() => _anchor = value),
                    ),
                    const SizedBox(height: 14),
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            'SERIES ENDS',
                            style: logText(size: 10.5, mono: true, letterSpacing: 1.2, color: t.faint),
                          ),
                        ),
                        Text(
                          _endDate == null
                              ? 'optional'
                              : '${monthShort[_endDate!.month - 1]} ${_endDate!.day}, ${_endDate!.year}',
                          style: logText(size: 12, color: _endDate == null ? t.faint : t.text),
                        ),
                      ],
                    ),
                    const SizedBox(height: 6),
                    Wrap(
                      spacing: 7,
                      runSpacing: 7,
                      children: [
                        _Toggle(
                          label: 'In 1 week',
                          active: _endDate == _quickEnd(initialDay, days: 7),
                          onTap: () => setState(() => _endDate = _quickEnd(initialDay, days: 7)),
                        ),
                        _Toggle(
                          label: 'In 1 month',
                          active: _endDate == _quickEnd(initialDay, months: 1),
                          onTap: () => setState(() => _endDate = _quickEnd(initialDay, months: 1)),
                        ),
                        _Toggle(
                          label: 'In 3 months',
                          active: _endDate == _quickEnd(initialDay, months: 3),
                          onTap: () => setState(() => _endDate = _quickEnd(initialDay, months: 3)),
                        ),
                        _Toggle(
                          label: 'In 1 year',
                          active: _endDate == _quickEnd(initialDay, years: 1),
                          onTap: () => setState(() => _endDate = _quickEnd(initialDay, years: 1)),
                        ),
                        _Toggle(
                          label: _endDate == null ? 'Pick date…' : 'Change date',
                          active: false,
                          onTap: () => _pickEndDate(initialDay),
                        ),
                        if (_endDate != null)
                          _Toggle(
                            label: 'No end date',
                            active: false,
                            onTap: () => setState(() => _endDate = null),
                          ),
                      ],
                    ),
                    if (endInvalid)
                      Padding(
                        padding: const EdgeInsets.only(top: 8),
                        child: Text(
                          'End date is before the first repeat.',
                          style: logText(size: 11.5, color: t.danger),
                        ),
                      ),
                  ],
                ],
              ),
            ),
          ),
          Container(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
            decoration: BoxDecoration(
              color: t.bg2,
              border: Border(top: BorderSide(color: t.line)),
            ),
            child: LogButton(
              'Log it',
              kind: LogButtonKind.primary,
              expand: true,
              enabled: canLog,
              onTap: () => _log(endInvalid, parsed),
            ),
          ),
        ],
      ),
    );
  }
}

DateTime _quickEnd(DateTime start, {int years = 0, int months = 0, int days = 0}) =>
    DateTime.parse(addCivilDate(isoDay(start), years: years, months: months, days: days));

class _Toggle extends StatelessWidget {
  const _Toggle({
    required this.label,
    required this.active,
    required this.onTap,
    this.icon,
    this.color,
    this.activeColor,
  });

  final String label;
  final bool active;
  final VoidCallback onTap;
  final AppIconName? icon;
  final Color? color;
  final Color? activeColor;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    final tint = activeColor ?? color ?? t.text;
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: onTap,
      child: AnimatedContainer(
        duration: LogMotion.fast,
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
        decoration: BoxDecoration(
          color: active ? tint.withValues(alpha: .09) : t.bg,
          borderRadius: BorderRadius.circular(999),
          border: Border.all(color: active ? tint : t.line),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (icon != null) ...[
              AppIcon(icon!, size: 13, color: active ? tint : t.dim, strokeWidth: 1.9),
              const SizedBox(width: 6),
            ],
            Text(label, style: logText(size: 12.5, color: active ? tint : t.dim)),
          ],
        ),
      ),
    );
  }
}

class _ParseHint extends StatelessWidget {
  const _ParseHint({required this.parsed, required this.cat, required this.flag, required this.remind});

  final CaptureParse parsed;
  final Category? cat;
  final bool flag;
  final bool remind;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    final bits = <Widget>[];
    Widget pill(String text, Color color) => Container(
          margin: const EdgeInsets.only(right: 7, bottom: 7),
          padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3),
          decoration: BoxDecoration(
            color: color.withValues(alpha: .07),
            borderRadius: BorderRadius.circular(999),
            border: Border.all(color: color.withValues(alpha: .4)),
          ),
          child: Text(text, style: logText(size: 11, mono: true, color: color)),
        );

    if (parsed.categoryName != null) bits.add(pill(parsed.categoryName!, cat?.color ?? t.info));
    if (parsed.dateText.isNotEmpty) bits.add(pill(parsed.dateText, t.warn));
    if (parsed.time.isNotEmpty) bits.add(pill(parsed.time, t.info));
    if (parsed.rec.isNotEmpty) bits.add(pill(parsed.rec, t.plum));
    if (parsed.flag || flag) bits.add(pill('flag', t.danger));
    if (parsed.remind || remind) bits.add(pill('remind', t.ok));

    if (bits.isEmpty) {
      final sample = TextStyle(fontFamily: 'Spline Sans Mono', fontSize: 11);
      return Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('TRY TYPING', style: logText(size: 11, mono: true, weight: 500, letterSpacing: 1.7, color: t.faint)),
          const SizedBox(height: 6),
          Wrap(
            spacing: 5,
            runSpacing: 5,
            children: [
              _Kind(text: '#tag', color: t.info),
              _Kind(text: 'date', color: t.warn),
              _Kind(text: 'time', color: t.info),
              _Kind(text: 'repeat', color: t.plum),
              _Kind(text: '!', color: t.danger),
              _Kind(text: 'remind', color: t.ok),
            ],
          ),
          const SizedBox(height: 8),
          GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: () => _useExample(context),
            child: Container(
              width: double.infinity,
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(14),
                border: Border.all(color: t.line2),
              ),
              child: Row(
                children: [
                  Expanded(
                    child: Text.rich(
                      TextSpan(
                        style: sample.copyWith(color: t.dim),
                        children: const [
                          TextSpan(text: 'Dentist #Health Nov 10 15:00 !', style: TextStyle(color: Color(0xFF6FA8CC))),
                        ],
                      ),
                    ),
                  ),
                  Text('Use example', style: logText(size: 11, weight: 600, color: t.accent)),
                ],
              ),
            ),
          ),
        ],
      );
    }

    return Wrap(children: bits);
  }

  void _useExample(BuildContext context) {
    context.findAncestorStateOfType<_ComposerSheetState>()?.setText('Dentist #Health Nov 10 15:00 !');
  }
}

class _Kind extends StatelessWidget {
  const _Kind({required this.text, required this.color});

  final String text;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: color.withValues(alpha: .12),
        borderRadius: BorderRadius.circular(9),
      ),
      child: Text(text, style: logText(size: 11, mono: true, weight: 500, color: color)),
    );
  }
}

// ---------------------------------------------------------------- task sheet

Future<void> showTaskSheet(BuildContext context, {Task? task, LedgerEntry? entry}) {
  final store = AppScope.of(context);
  return showLogSheet(context, (ctx) => _TaskSheet(store: store, task: task, entry: entry));
}

class _TaskSheet extends StatefulWidget {
  const _TaskSheet({required this.store, this.task, this.entry});

  final AppStore store;
  final Task? task;
  final LedgerEntry? entry;

  @override
  State<_TaskSheet> createState() => _TaskSheetState();
}

class _TaskSheetState extends State<_TaskSheet> {
  var _tab = 0;
  String? _editor;
  late final TextEditingController _titleController =
      TextEditingController(text: widget.task?.title ?? widget.entry?.title ?? '');

  // The task's files. Null means "not read yet", so an empty list can say
  // "No attachments yet" without flickering while the first read runs.
  List<Attachment>? _attachments;
  String? _attachmentsError;
  bool _attachmentsBusy = false;

  @override
  void initState() {
    super.initState();
    if (widget.task != null) _loadAttachments();
  }

  @override
  void dispose() {
    _titleController.dispose();
    super.dispose();
  }

  Future<void> _loadAttachments() async {
    final remote = widget.store.remote;
    final task = widget.task;
    if (remote == null || task == null) return;
    try {
      final files = await remote.attachments(task.id);
      if (!mounted) return;
      setState(() {
        _attachments = files;
        _attachmentsError = null;
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() => _attachmentsError = e.message);
    } catch (_) {
      if (!mounted) return;
      setState(() => _attachmentsError = 'Could not load attachments.');
    }
  }

  Future<void> _pickAttachment() async {
    final remote = widget.store.remote;
    final task = widget.task;
    if (remote == null || task == null) return;
    final file = await FilePicker.pickFile(
      dialogTitle: 'Attach a file',
      type: FileType.custom,
      allowedExtensions: const ['png', 'jpg', 'jpeg', 'webp', 'gif', 'pdf', 'txt', 'md'],
    );
    if (file == null || !mounted) return;
    final bytes = await file.readAsBytes();
    if (!mounted) return;
    if (bytes.length > _maxAttachmentBytes) {
      setState(() => _attachmentsError = 'File is larger than 10 MB.');
      return;
    }
    setState(() {
      _attachmentsBusy = true;
      _attachmentsError = null;
    });
    try {
      await remote.uploadAttachment(
        taskId: task.id,
        filename: file.name,
        mime: _mimeFor(file.extension),
        bytes: bytes,
      );
      await _loadAttachments();
    } on ApiException catch (e) {
      if (mounted) setState(() => _attachmentsError = e.message);
    } catch (_) {
      if (mounted) setState(() => _attachmentsError = 'Upload failed.');
    } finally {
      if (mounted) setState(() => _attachmentsBusy = false);
    }
  }

  Future<void> _openAttachment(Attachment file) async {
    final remote = widget.store.remote;
    if (remote == null) return;
    setState(() {
      _attachmentsBusy = true;
      _attachmentsError = null;
    });
    try {
      final bytes = await remote.downloadAttachment(file.id);
      final dir = await getTemporaryDirectory();
      final safe = file.name.replaceAll(RegExp(r'[\\/:*?"<>|]'), '_');
      final saved = File('${dir.path}/${file.id}-$safe');
      await saved.writeAsBytes(bytes, flush: true);
      await SharePlus.instance.share(ShareParams(files: [XFile(saved.path, name: file.name)], text: file.name));
    } on ApiException catch (e) {
      if (mounted) setState(() => _attachmentsError = e.message);
    } catch (_) {
      if (mounted) setState(() => _attachmentsError = 'Could not open that file.');
    } finally {
      if (mounted) setState(() => _attachmentsBusy = false);
    }
  }

  Future<void> _removeAttachment(Attachment file) async {
    final remote = widget.store.remote;
    if (remote == null) return;
    setState(() {
      _attachmentsBusy = true;
      _attachmentsError = null;
    });
    try {
      await remote.removeAttachment(file.id);
      await _loadAttachments();
    } on ApiException catch (e) {
      if (mounted) setState(() => _attachmentsError = e.message);
    } catch (_) {
      if (mounted) setState(() => _attachmentsError = 'Could not remove that file.');
    } finally {
      if (mounted) setState(() => _attachmentsBusy = false);
    }
  }

  Future<void> _openMaps(String location) async {
    final uri = Uri.parse(
      'https://www.google.com/maps/search/?api=1&query=${Uri.encodeComponent(location)}',
    );
    try {
      await launchUrl(uri, mode: LaunchMode.externalApplication);
    } catch (_) {
      if (!mounted) return;
      ScaffoldMessenger.maybeOf(context)?.showSnackBar(
        const SnackBar(content: Text('No app answered the maps link.')),
      );
    }
  }

  bool get _closed => widget.entry != null;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    final store = widget.store;
    final entry = widget.entry;
    final task = widget.task;
    final catId = task?.cat ?? entry?.cat;
    final cat = store.catOf(catId);
    final created = task?.created ?? entry?.at ?? store.today;
    final acts = task != null ? store.activityFor(task) : store.activityForEntry(entry!);

    return Padding(
      // The keyboard would otherwise cover the notes field and the action
      // bar, with no scroll room left below them.
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Gripper(),
          SheetHead(
            label: '${_closed ? 'Record' : 'Task'} · ${cat?.name ?? 'no category'}',
            onClose: () => Navigator.of(context).pop(),
          ),
          Flexible(
            child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(18, 0, 18, 18),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  TextField(
                    controller: _titleController,
                    style: logText(size: 23, weight: 500, height: 1.25, color: t.text, letterSpacing: -.2),
                    decoration: const InputDecoration(border: InputBorder.none, isDense: true, contentPadding: EdgeInsets.zero),
                    readOnly: _closed,
                    onChanged: (value) {
                      if (task != null) store.renameTask(task, value);
                    },
                  ),
                  const SizedBox(height: 10),
                  Wrap(
                    spacing: 7,
                    runSpacing: 7,
                    children: [
                      if (cat != null) _Pill(cat.name, color: cat.color, dot: cat.color),
                      _Pill('${daysBetween(store.today, created).clamp(0, 9999)}d since capture', color: null),
                      if ((task?.rec ?? entry?.rec ?? Recurrence.none) != Recurrence.none)
                        _Pill('${(task?.rec ?? entry!.rec).label} series', color: t.plum),
                      if (task?.status == TaskStatus.deferred)
                        _Pill('deferred → ${fmtDay(task!.deferred ?? store.today)}', color: t.info),
                      if (task?.seriesStopped == true) _Pill('series stopped', color: t.warn),
                    ],
                  ),
                  if (entry?.reason != null) ...[
                    const SizedBox(height: 12),
                    Container(
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: t.bg,
                        border: Border.all(color: t.line),
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: Text.rich(
                        TextSpan(
                          style: logText(size: 12.5, height: 1.5, color: t.dim),
                          children: [
                            TextSpan(text: 'Kept with a reason. ', style: TextStyle(color: t.text, fontWeight: FontWeight.w600)),
                            TextSpan(text: entry!.reason!),
                          ],
                        ),
                      ),
                    ),
                  ],
                  const SizedBox(height: 16),
                  MiniSeg<int>(
                    options: const [(0, 'Details'), (1, 'Activity')],
                    value: _tab,
                    onChanged: (v) => setState(() => _tab = v),
                    scroll: false,
                  ),
                  if (_tab == 0 && task != null) ..._details(t, store, task),
                  if (_tab == 0 && _closed)
                    Padding(
                      padding: const EdgeInsets.only(top: 18),
                      child: Text('This record is closed. Reopen it to put it back on today.',
                          style: logText(size: 12.5, height: 1.5, color: t.faint)),
                    ),
                  if (_tab == 1) _activity(t, acts),
                ],
              ),
            ),
          ),
          Container(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
            decoration: BoxDecoration(color: t.bg2, border: Border(top: BorderSide(color: t.line))),
            child: _closed
                ? LogButton(
                    'Reopen',
                    kind: LogButtonKind.primary,
                    expand: true,
                    onTap: () {
                      store.reopen(entry!.id);
                      Navigator.of(context).pop();
                    },
                  )
                : Row(
                    children: [
                      Expanded(
                        child: LogButton(
                          'Record it',
                          kind: LogButtonKind.primary,
                          icon: AppIconName.check,
                          expand: true,
                          onTap: () {
                            final id = task!.id;
                            Navigator.of(context).pop();
                            store.complete(id);
                          },
                        ),
                      ),
                      const SizedBox(width: 10),
                      LogButton(
                        '',
                        icon: AppIconName.more,
                        onTap: () async {
                          Navigator.of(context).pop();
                          await showRowActions(context, task!);
                        },
                      ),
                    ],
                  ),
          ),
        ],
      ),
    );
  }

  List<Widget> _details(LogTokens t, AppStore store, Task task) {
    final cat = store.catOf(task.cat);
    return [
      const SizedBox(height: 18),
      _Label('Schedule', t),
      FieldRow(
        icon: AppIconName.tag,
        label: 'Category',
        valueWidget: Row(
          children: [
            if (cat != null) ...[
              Container(width: 7, height: 7, decoration: BoxDecoration(color: cat.color, shape: BoxShape.circle)),
              const SizedBox(width: 6),
            ],
            Text(cat?.name ?? 'none', style: logText(size: 11.5, mono: true, color: cat == null ? t.faint : t.dim)),
          ],
        ),
        chevron: true,
        onTap: () => setState(() => _editor = _editor == 'cat' ? null : 'cat'),
      ),
      if (_editor == 'cat')
        Padding(
          padding: const EdgeInsets.symmetric(vertical: 10),
          child: MiniSeg<int?>(
            options: [
              (null, 'none'),
              for (final c in store.cats.where((c) => !c.archived)) (c.id, c.name),
            ],
            value: task.cat,
            onChanged: (value) {
              setState(() => task.cat = value);
              store.saveTask(task);
            },
          ),
        ),
      FieldRow(
        icon: AppIconName.calendar,
        label: 'Due',
        value: task.due == null ? 'add' : fmtDay(task.due!),
        valueColor: task.due == null ? t.faint : null,
        chevron: true,
        onTap: () async {
          final picked = await showDatePicker(
            context: context,
            initialDate: task.due ?? store.today,
            firstDate: DateTime(2020),
            lastDate: DateTime(2035),
          );
          if (picked != null) {
            setState(() {
              task.due = picked;
              // The reminder follows the due day unless the user pins a time.
              task.remindAt = null;
            });
            store.saveTask(task);
          }
        },
      ),
      FieldRow(
        icon: AppIconName.clock,
        label: 'Time of day',
        value: task.time.isEmpty ? 'add' : task.time,
        valueColor: task.time.isEmpty ? t.faint : null,
        chevron: true,
        onTap: () async {
          final picked = await showTimePicker(
            context: context,
            initialTime: task.time.isEmpty ? const TimeOfDay(hour: 9, minute: 0) : _parseTime(task.time),
          );
          if (picked != null) {
            setState(() {
              task.time = '${picked.hour.toString().padLeft(2, '0')}:${picked.minute.toString().padLeft(2, '0')}';
              task.remindAt = null;
            });
            store.saveTask(task);
          }
        },
      ),
      FieldRow(
        icon: AppIconName.repeat,
        label: 'Repeat',
        value: task.rec.label,
        valueColor: task.rec == Recurrence.none ? t.faint : null,
        chevron: true,
        onTap: () => setState(() => _editor = _editor == 'rec' ? null : 'rec'),
      ),
      if (_editor == 'rec')
        Padding(
          padding: const EdgeInsets.symmetric(vertical: 10),
          child: MiniSeg<Recurrence>(
            options: [for (final r in Recurrence.values) (r, r.label)],
            value: task.rec,
            onChanged: (value) {
              setState(() => task.rec = value);
              store.saveTask(task);
            },
          ),
        ),
      if (task.rec != Recurrence.none) ...[
        FieldRow(
          icon: AppIconName.repeat,
          label: 'Next instance',
          value: task.recurrenceAnchor == 'completion' ? 'from completion' : 'fixed date',
          chevron: true,
          onTap: () => setState(() => _editor = _editor == 'anchor' ? null : 'anchor'),
        ),
        if (_editor == 'anchor')
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 10),
            child: MiniSeg<String>(
              options: const [('fixed', 'fixed date'), ('completion', 'from completion')],
              value: task.recurrenceAnchor,
              scroll: false,
              onChanged: (value) {
                setState(() => task.recurrenceAnchor = value);
                store.saveTask(task);
              },
            ),
          ),
        FieldRow(
          label: 'Series ends',
          value: task.recurrenceEnd == null ? 'optional' : fmtDay(task.recurrenceEnd!),
          valueColor: task.recurrenceEnd == null ? t.faint : null,
          chevron: true,
          onTap: () => setState(() => _editor = _editor == 'ends' ? null : 'ends'),
        ),
        if (_editor == 'ends')
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 10),
            child: Column(
              children: [
                LogButton(
                  task.recurrenceEnd == null ? 'Pick an end date' : 'Change end date (${fmtDay(task.recurrenceEnd!)})',
                  expand: true,
                  onTap: () async {
                    final picked = await showDatePicker(
                      context: context,
                      initialDate: task.recurrenceEnd ?? task.due ?? store.today,
                      firstDate: DateTime(2020),
                      lastDate: DateTime(2035),
                    );
                    if (picked != null) {
                      setState(() => task.recurrenceEnd = picked);
                      store.saveTask(task);
                    }
                  },
                ),
                if (task.recurrenceEnd != null) ...[
                  const SizedBox(height: 8),
                  LogButton(
                    'No end date',
                    kind: LogButtonKind.ghost,
                    expand: true,
                    onTap: () {
                      setState(() => task.recurrenceEnd = null);
                      store.saveTask(task);
                    },
                  ),
                ],
              ],
            ),
          ),
      ],
      _Label('Attention', t),
      FieldRow(
        icon: AppIconName.flag,
        label: 'Flag urgent',
        trailing: LogSwitch(
          value: task.flag,
          onChanged: (v) {
            setState(() => task.flag = v);
            store.saveTask(task);
          },
        ),
      ),
      FieldRow(
        icon: AppIconName.bell,
        label: 'Remind me',
        trailing: LogSwitch(
          value: task.remind,
          onChanged: (v) {
            setState(() => task.remind = v);
            store.saveTask(task);
          },
        ),
      ),
      if (task.remind) ...[
        FieldRow(
          label: 'When',
          value: _remindWhen(task),
          valueColor: task.due == null ? t.faint : null,
          chevron: true,
          onTap: () => setState(() => _editor = _editor == 'remind' ? null : 'remind'),
        ),
        if (_editor == 'remind') ...[
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 10),
            child: MiniSeg<int>(
              options: const [(0, 'Same day'), (1, '1 day'), (2, '2 days'), (3, '3 days'), (7, '1 week')],
              value: task.reminderOffsetDays,
              scroll: false,
              onChanged: (value) {
                setState(() {
                  task.reminderOffsetDays = value;
                  // A new offset moves the reminder: drop any pinned instant.
                  task.remindAt = null;
                });
                store.saveTask(task);
              },
            ),
          ),
          if (task.due == null)
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: Text(
                'Add a due date first — the reminder counts back from it.',
                style: logText(size: 12.5, height: 1.45, color: t.faint),
              ),
            ),
          FieldRow(
            label: 'Exact time',
            value: '${fmtDay(task.remindAt ?? _derivedRemind(task))} · '
                '${timeOf(task.remindAt ?? _derivedRemind(task))}',
            chevron: true,
            onTap: () => _pickRemindAt(store, task),
          ),
        ],
      ],
      _Label('Where & notes', t),
      FieldRow(
        icon: AppIconName.search,
        label: 'Location',
        value: task.location?.isNotEmpty == true ? task.location : 'add',
        valueColor: task.location?.isNotEmpty == true ? null : t.faint,
        chevron: true,
        onTap: () => setState(() => _editor = _editor == 'loc' ? null : 'loc'),
      ),
      if (_editor == 'loc')
        Padding(
          padding: const EdgeInsets.symmetric(vertical: 10),
          child: _SheetInput(
            initial: task.location ?? '',
            hint: 'Address or place name',
            onChanged: (v) {
              task.location = v;
              store.saveTask(task);
            },
          ),
        ),
      if (task.location?.isNotEmpty == true)
        Padding(
          padding: const EdgeInsets.only(top: 8, bottom: 2),
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: () => _openMaps(task.location!),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                AppIcon(AppIconName.search, size: 13, color: t.info, strokeWidth: 2),
                const SizedBox(width: 6),
                Text('Open in maps', style: logText(size: 12.5, weight: 600, color: t.info)),
              ],
            ),
          ),
        ),
      FieldRow(
        icon: AppIconName.ledger,
        label: 'Notes',
        value: task.notes?.isNotEmpty == true ? 'on file' : 'add',
        valueColor: task.notes?.isNotEmpty == true ? null : t.faint,
        chevron: true,
        onTap: () => setState(() => _editor = _editor == 'notes' ? null : 'notes'),
      ),
      if (_editor == 'notes')
        Padding(
          padding: const EdgeInsets.symmetric(vertical: 10),
          child: _SheetInput(
            initial: task.notes ?? '',
            hint: 'Address, client, amount, reference…',
            lines: 3,
            onChanged: (v) {
              task.notes = v;
              store.saveTask(task);
            },
          ),
        ),
      _Label('Attachments', t),
      ..._attachmentRows(t, store, task),
      if (task.rec != Recurrence.none) ...[
        _Label('Series', t),
        if (task.seriesStopped)
          Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: Text(
              'This series is stopped — recording or skipping this instance will not spawn another.',
              style: logText(size: 12.5, height: 1.5, color: t.faint),
            ),
          ),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            if (task.status == TaskStatus.open || task.status == TaskStatus.deferred)
              LogButton(
                'Skip this occurrence',
                onTap: () {
                  final id = task.id;
                  Navigator.of(context).pop();
                  store.skip(id);
                },
              ),
            LogButton(
              task.seriesStopped ? 'Resume series' : 'Stop series',
              kind: task.seriesStopped ? LogButtonKind.secondary : LogButtonKind.ghost,
              onTap: () {
                final id = task.id;
                Navigator.of(context).pop();
                if (task.seriesStopped) {
                  store.resumeSeries(id);
                } else {
                  store.stopSeries(id);
                }
              },
            ),
          ],
        ),
      ],
    ];
  }

  /// The date and clock time the reminder will fire at: the pinned instant
  /// when there is one, otherwise the due day counted back by the offset the
  /// same way the server does.
  String _remindWhen(Task task) {
    final pinned = task.remindAt;
    if (pinned != null) return '${fmtDay(pinned)} · ${timeOf(pinned)}';
    final due = task.due;
    if (due == null) return 'needs a due date';
    final at = addDays(due, -task.reminderOffsetDays);
    final time = task.time.isEmpty ? '09:00' : task.time;
    return '${fmtDay(at)} · $time';
  }

  /// The task's files: what the server holds, one tap to share a copy, and a
  /// picker that uploads the same kinds of files the web accepts.
  List<Widget> _attachmentRows(LogTokens t, AppStore store, Task task) {
    if (store.remote == null) {
      return [
        Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: Text('Attachments need the server.', style: logText(size: 12.5, color: t.faint)),
        ),
      ];
    }
    final files = _attachments;
    return [
      for (final file in files ?? const <Attachment>[])
        Container(
          padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 2),
          decoration: BoxDecoration(border: Border(bottom: BorderSide(color: t.line))),
          child: Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      file.name,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: logText(size: 14, color: t.text),
                    ),
                    const SizedBox(height: 2),
                    Text(_bytesLabel(file.size), style: logText(size: 11, mono: true, color: t.faint)),
                  ],
                ),
              ),
              GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: _attachmentsBusy ? null : () => _openAttachment(file),
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                  child: Text('Open', style: logText(size: 12.5, weight: 600, color: t.accent)),
                ),
              ),
              GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: _attachmentsBusy ? null : () => _removeAttachment(file),
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 2, vertical: 6),
                  child: Text('Remove', style: logText(size: 12.5, color: t.danger)),
                ),
              ),
            ],
          ),
        ),
      if (files == null && _attachmentsError == null)
        Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: Text('Loading attachments…', style: logText(size: 12.5, color: t.faint)),
        ),
      if (files != null && files.isEmpty)
        Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: Text('No attachments yet.', style: logText(size: 12.5, color: t.faint)),
        ),
      if (_attachmentsError != null)
        Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: Text(_attachmentsError!, style: logText(size: 12.5, height: 1.45, color: t.danger)),
        ),
      Padding(
        padding: const EdgeInsets.only(bottom: 4),
        child: LogButton(
          _attachmentsBusy ? 'Working…' : 'Add a file',
          icon: AppIconName.ledger,
          enabled: !_attachmentsBusy,
          onTap: _pickAttachment,
        ),
      ),
      Text(
        'Images, PDF, Markdown or text · up to 10 MB',
        style: logText(size: 11.5, color: t.faint),
      ),
      const SizedBox(height: 2),
    ];
  }

  static const int _maxAttachmentBytes = 10 * 1024 * 1024;

  String _mimeFor(String? extension) => switch (extension?.toLowerCase()) {
        'png' => 'image/png',
        'jpg' || 'jpeg' => 'image/jpeg',
        'webp' => 'image/webp',
        'gif' => 'image/gif',
        'pdf' => 'application/pdf',
        'md' => 'text/markdown',
        'txt' => 'text/plain',
        _ => 'application/octet-stream',
      };

  String _bytesLabel(int size) {
    if (size < 1024) return '$size B';
    if (size < 1024 * 1024) return '${(size / 1024).toStringAsFixed(1)} KB';
    return '${(size / (1024 * 1024)).toStringAsFixed(1)} MB';
  }

  /// The instant the reminder would fire with no override.
  DateTime _derivedRemind(Task task) {
    final due = task.due ?? DateTime.now();
    final at = addDays(due, -task.reminderOffsetDays);
    final parts = task.time.split(':');
    final hour = parts.length == 2 ? int.tryParse(parts[0]) ?? 9 : 9;
    final minute = parts.length == 2 ? int.tryParse(parts[1]) ?? 0 : 0;
    return DateTime(at.year, at.month, at.day, hour.clamp(0, 23), minute.clamp(0, 59));
  }

  /// Pick an exact day and clock time for this reminder, the way the web's
  /// `remind_at` field works.
  Future<void> _pickRemindAt(AppStore store, Task task) async {
    final base = task.remindAt ?? _derivedRemind(task);
    final day = await showDatePicker(
      context: context,
      initialDate: base,
      firstDate: DateTime(2020),
      lastDate: DateTime(2035),
    );
    if (day == null || !mounted) return;
    final clock = await showTimePicker(
      context: context,
      initialTime: TimeOfDay.fromDateTime(base),
    );
    if (clock == null) return;
    setState(() => task.remindAt = DateTime(day.year, day.month, day.day, clock.hour, clock.minute));
    store.saveTask(task);
  }

  Widget _activity(LogTokens t, List<ActivityEvent> acts) {
    Color dot(String event) => switch (event) {
          'completed' => t.ok,
          'abandoned' || 'flagged' || 'unflagged' => t.danger,
          'deferred' => t.info,
          'reopened' => t.warn,
          'recurring' => t.plum,
          'edited' => t.text,
          'reminder set' => t.ok,
          _ => t.faint,
        };
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const SizedBox(height: 18),
        _Label('Append-only · nothing is deleted', t),
        const SizedBox(height: 6),
        Container(
          margin: const EdgeInsets.only(left: 7),
          padding: const EdgeInsets.fromLTRB(18, 2, 0, 2),
          decoration: BoxDecoration(border: Border(left: BorderSide(color: t.line, width: 1.5))),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              for (final act in acts.reversed)
                Padding(
                  padding: const EdgeInsets.only(bottom: 16),
                  child: Stack(
                    clipBehavior: Clip.none,
                    children: [
                      Positioned(
                        left: -23.5,
                        top: 5,
                        child: Container(
                          width: 8,
                          height: 8,
                          decoration: BoxDecoration(
                            color: dot(act.event),
                            shape: BoxShape.circle,
                            border: Border.all(color: t.bg2, width: 3),
                          ),
                        ),
                      ),
                      Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(act.event, style: logText(size: 13.5, weight: 500, color: t.text)),
                          const SizedBox(height: 2),
                          Text(act.at, style: logText(size: 11, mono: true, color: t.faint)),
                          if (act.note != null) ...[
                            const SizedBox(height: 3),
                            Text(act.note!, style: logText(size: 12.5, color: t.dim, height: 1.45)),
                          ],
                        ],
                      ),
                    ],
                  ),
                ),
            ],
          ),
        ),
      ],
    );
  }

  TimeOfDay _parseTime(String value) {
    final parts = value.split(':');
    return TimeOfDay(hour: int.tryParse(parts.first) ?? 9, minute: int.tryParse(parts.last) ?? 0);
  }
}

class _Label extends StatelessWidget {
  const _Label(this.text, this.tokens);

  final String text;
  final LogTokens tokens;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(top: 20, bottom: 4),
      child: Text(
        text.toUpperCase(),
        style: logText(size: 11, mono: true, letterSpacing: 1.8, color: tokens.faint),
      ),
    );
  }
}

class _Pill extends StatelessWidget {
  const _Pill(this.text, {this.color, this.dot});

  final String text;
  final Color? color;
  final Color? dot;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    final tint = color ?? t.faint;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: color == null ? t.line : tint.withValues(alpha: .4)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (dot != null) ...[
            Container(width: 6, height: 6, decoration: BoxDecoration(color: dot, shape: BoxShape.circle)),
            const SizedBox(width: 6),
          ],
          Text(text, style: logText(size: 11, mono: true, color: tint)),
        ],
      ),
    );
  }
}

class _SheetInput extends StatelessWidget {
  const _SheetInput({required this.initial, required this.hint, required this.onChanged, this.lines = 1});

  final String initial;
  final String hint;
  final ValueChanged<String> onChanged;
  final int lines;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    return TextFormField(
      initialValue: initial,
      minLines: lines,
      maxLines: lines,
      style: logText(size: 14, color: t.text),
      decoration: InputDecoration(
        hintText: hint,
        hintStyle: logText(size: 14, color: t.faint),
        filled: true,
        fillColor: t.bg,
        contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 11),
        border: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: BorderSide(color: t.line)),
        enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: BorderSide(color: t.line)),
        focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: BorderSide(color: t.line2)),
      ),
      onChanged: onChanged,
    );
  }
}

// --------------------------------------------------------------- row actions

Future<void> showRowActions(BuildContext context, Task task) async {
  final store = AppScope.of(context);
  await showLogSheet(context, (ctx) => _ActionSheet(
        caption: task.title,
        items: [
          _Action('Record it', AppIconName.check, () {
            Navigator.of(ctx).pop();
            store.complete(task.id);
          }),
          _Action('Defer until…', AppIconName.clock, () {
            Navigator.of(ctx).pop();
            showDeferSheet(context, task);
          }),
          _Action(task.flag ? 'Remove flag' : 'Flag urgent', AppIconName.flag, () {
            Navigator.of(ctx).pop();
            store.flag(task.id);
          }),
          _Action('Abandon…', AppIconName.close, () {
            Navigator.of(ctx).pop();
            showAbandonDialog(context, task);
          }, danger: true),
        ],
      ));
}

class _Action {
  const _Action(this.label, this.icon, this.run, {this.danger = false});

  final String label;
  final AppIconName icon;
  final VoidCallback run;
  final bool danger;
}

class _ActionSheet extends StatelessWidget {
  const _ActionSheet({required this.items, this.caption});

  final List<_Action> items;
  final String? caption;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    return SafeArea(
      top: false,
      child: Padding(
        padding: const EdgeInsets.only(bottom: 12, left: 4, right: 4),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (caption != null)
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 10, 16, 6),
                child: Text(
                  caption!.toUpperCase(),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: logText(size: 11, mono: true, letterSpacing: 2, color: t.faint),
                ),
              ),
            for (final item in items)
              GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: item.run,
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
                  child: Row(
                    children: [
                      AppIcon(item.icon, size: 16, color: item.danger ? t.danger : t.faint, strokeWidth: 1.8),
                      const SizedBox(width: 12),
                      Text(item.label, style: logText(size: 15, color: item.danger ? t.danger : t.text)),
                    ],
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

/// A month tapped in Review: open it in the Ledger.
Future<void> showMonthAction(BuildContext context, String monthKeyValue) async {
  final store = AppScope.of(context);
  await showLogSheet(context, (ctx) => _ActionSheet(
        caption: 'Month selected',
        items: [
          _Action('Open ${monthLabel(monthKeyValue)} in the Ledger', AppIconName.ledger, () {
            Navigator.of(ctx).pop();
            store.openMonthInLedger(monthKeyValue);
            store.selectTab(AppTab.ledger.index);
          }),
        ],
      ));
}

// -------------------------------------------------------------------- defer

Future<void> showDeferSheet(BuildContext context, Task task) async {
  final store = AppScope.of(context);
  final today = store.today;
  final nextMondayDelta = (8 - today.weekday) % 7 == 0 ? 7 : (8 - today.weekday) % 7;
  final options = <(String, DateTime)>[
    ('Tomorrow', addDays(today, 1)),
    ('In 3 days', addDays(today, 3)),
    ('Next week', addDays(today, 7)),
    ('Next Monday', addDays(today, nextMondayDelta)),
  ];

  await showLogSheet(context, (ctx) => _DeferSheet(options: options, store: store, task: task));
}

class _DeferSheet extends StatelessWidget {
  const _DeferSheet({required this.options, required this.store, required this.task});

  final List<(String, DateTime)> options;
  final AppStore store;
  final Task task;

  @override
  Widget build(BuildContext context) {
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        const Gripper(),
        SheetHead(label: 'Defer until', onClose: () => Navigator.of(context).pop()),
        for (final (label, date) in options)
          FieldRow(
            label: label,
            value: fmtDay(date),
            onTap: () {
              Navigator.of(context).pop();
              store.defer(task.id, date);
            },
          ),
        FieldRow(
          label: 'Pick a date',
          value: fmtDay(addDays(store.today, 1)),
          chevron: true,
          border: false,
          onTap: () async {
            final picked = await showDatePicker(
              context: context,
              initialDate: addDays(store.today, 1),
              firstDate: store.today,
              lastDate: DateTime(2035),
            );
            if (picked != null) {
              if (context.mounted) Navigator.of(context).pop();
              store.defer(task.id, picked);
            }
          },
        ),
        const SizedBox(height: 26),
      ],
    );
  }
}

// ------------------------------------------------------------------ abandon

Future<void> showAbandonDialog(BuildContext context, Task task) async {
  final store = AppScope.of(context);
  final controller = TextEditingController();
  await showDialog<void>(
    context: context,
    barrierColor: LogTokens.of(context).scrim,
    builder: (ctx) {
      final t = LogTokens.of(ctx);
      return StatefulBuilder(
        builder: (ctx, setState) => Dialog(
          backgroundColor: t.bg2,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(LogRadius.l),
            side: BorderSide(color: t.line),
          ),
          child: Padding(
            padding: const EdgeInsets.all(22),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('Abandon this?', style: logText(size: 22, weight: 650, letterSpacing: -.2, color: t.text)),
                const SizedBox(height: 6),
                Text(
                  'It stays in the ledger with your reason — a decision, not a deletion.',
                  style: logText(size: 13, height: 1.55, color: t.dim),
                ),
                const SizedBox(height: 14),
                TextField(
                  controller: controller,
                  autofocus: true,
                  onChanged: (_) => setState(() {}),
                  style: logText(size: 14, color: t.text),
                  decoration: InputDecoration(
                    hintText: 'Why are you letting this go?',
                    hintStyle: logText(size: 14, color: t.faint),
                    filled: true,
                    fillColor: t.bg,
                    contentPadding: const EdgeInsets.symmetric(horizontal: 13, vertical: 12),
                    border: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: BorderSide(color: t.line)),
                    enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: BorderSide(color: t.line)),
                    focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: BorderSide(color: t.line2)),
                  ),
                ),
                const SizedBox(height: 14),
                Row(
                  children: [
                    LogButton('Keep it', kind: LogButtonKind.ghost, onTap: () => Navigator.of(ctx).pop()),
                    const Spacer(),
                    LogButton(
                      'Abandon',
                      kind: LogButtonKind.danger,
                      enabled: controller.text.trim().isNotEmpty,
                      onTap: () {
                        Navigator.of(ctx).pop();
                        store.abandon(task.id, controller.text.trim());
                      },
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      );
    },
  );
}
