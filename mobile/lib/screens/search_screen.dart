import 'package:material_ui/material_ui.dart';

import '../data/app_store.dart';
import '../data/app_tab.dart';
import '../data/demo_data.dart' show EmptyCopy;
import '../data/models.dart';
import '../theme/app_theme.dart';
import '../theme/tokens.dart';
import '../util/dates.dart';
import '../widgets/app_icons.dart';
import '../widgets/common.dart';
import '../widgets/sheets.dart';

/// The full-screen search overlay: slides down from the top over Today, with
/// recent searches above grouped results.
Future<void> openSearch(BuildContext context) {
  final store = AppScope.of(context);
  final t = LogTokens.of(context);
  return showGeneralDialog<void>(
    context: context,
    barrierDismissible: true,
    barrierColor: Colors.transparent,
    barrierLabel: 'Search',
    transitionDuration: const Duration(milliseconds: 280),
    pageBuilder: (ctx, _, _) => _SearchScreen(store: store),
    transitionBuilder: (ctx, animation, _, child) => SlideTransition(
      position: Tween(begin: const Offset(0, -1), end: Offset.zero)
          .animate(CurvedAnimation(parent: animation, curve: LogMotion.spring)),
      child: child,
    ),
  ).then((_) => t);
}

class _SearchScreen extends StatefulWidget {
  const _SearchScreen({required this.store});

  final AppStore store;

  @override
  State<_SearchScreen> createState() => _SearchScreenState();
}

class _SearchScreenState extends State<_SearchScreen> {
  late final TextEditingController _controller = TextEditingController();

  /// The same presets the web palette offers: one flag chip and the account's
  /// categories, not canned search words.
  bool _flagged = false;
  int? _cat;

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    final store = widget.store;
    final query = _controller.text;
    final open = store.searchOpen(query, cat: _cat, flagged: _flagged);
    final closed = store.searchClosed(query, cat: _cat, flagged: _flagged);
    final topInset = MediaQuery.paddingOf(context).top;

    return Material(
      color: t.bg,
      child: Column(
        children: [
          Container(
            padding: EdgeInsets.fromLTRB(16, topInset + 8, 16, 12),
            decoration: BoxDecoration(border: Border(bottom: BorderSide(color: t.line))),
            child: Row(
              children: [
                AppIcon(AppIconName.search, size: 17, color: t.faint, strokeWidth: 1.8),
                const SizedBox(width: 10),
                Expanded(
                  child: TextField(
                    controller: _controller,
                    autofocus: true,
                    cursorColor: t.accent,
                    style: logText(size: 16.5, color: t.text),
                    decoration: InputDecoration(
                      isDense: true,
                      border: InputBorder.none,
                      hintText: 'Search the whole ledger…',
                      hintStyle: logText(size: 16.5, color: t.faint),
                    ),
                    onChanged: (_) => setState(() {}),
                  ),
                ),
                GestureDetector(
                  onTap: () => Navigator.of(context).pop(),
                  child: Container(
                    width: 30,
                    height: 30,
                    decoration: BoxDecoration(color: t.bg2, borderRadius: BorderRadius.circular(10)),
                    child: Center(child: AppIcon(AppIconName.close, size: 13, color: t.dim, strokeWidth: 2)),
                  ),
                ),
              ],
            ),
          ),
          Expanded(
            child: ListView(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 30),
              children: [
                Wrap(
                  spacing: 7,
                  runSpacing: 7,
                  children: [
                    LogChip(
                      label: 'flagged',
                      selected: _flagged,
                      onTap: () => setState(() => _flagged = !_flagged),
                    ),
                    for (final cat in store.cats.where((c) => !c.archived))
                      LogChip(
                        label: '#${cat.name}',
                        dot: cat.color,
                        selected: _cat == cat.id,
                        onTap: () => setState(() => _cat = _cat == cat.id ? null : cat.id),
                      ),
                  ],
                ),
                const SizedBox(height: 14),
                if (open.isNotEmpty) ...[
                  _Label('Open', t),
                  for (final task in open) _ResultRow(
                    onTap: () {
                      final id = task.id;
                      Navigator.of(context).pop();
                      store.selectTab(AppTab.today.index);
                      final current = store.taskOf(id);
                      if (current != null) showTaskSheet(context, task: current);
                    },
                    leading: Container(
                      width: 7,
                      height: 7,
                      decoration: BoxDecoration(
                        color: store.catOf(task.cat)?.color ?? t.faint,
                        shape: BoxShape.circle,
                      ),
                    ),
                    title: task.title,
                    trailing: task.due == null ? 'someday' : fmtDay(task.due!),
                  ),
                ],
                if (closed.isNotEmpty) ...[
                  _Label('In the ledger', t),
                  for (final entry in closed) _ResultRow(
                    onTap: () {
                      Navigator.of(context).pop();
                      store.selectTab(AppTab.ledger.index);
                      showTaskSheet(context, entry: entry);
                    },
                    leading: _Tick(status: entry.status),
                    title: entry.title,
                    trailing: fmtDay(entry.at),
                    dimmed: entry.status != RecordStatus.done,
                  ),
                ],
                if (open.isEmpty && closed.isEmpty)
                  EmptyState(
                    title: EmptyCopy.noMatchesTitle,
                    body: _cat != null || _flagged
                        ? 'No match for this preset. Clear it to search the rest of the ledger.'
                        : 'Try a shorter word, a category name, or a note.',
                    compact: true,
                  ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _Label extends StatelessWidget {
  const _Label(this.text, this.tokens);

  final String text;
  final LogTokens tokens;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(top: 8, bottom: 4),
      child: Text(
        text.toUpperCase(),
        style: logText(size: 11, mono: true, letterSpacing: 1.9, color: tokens.faint),
      ),
    );
  }
}

class _Tick extends StatelessWidget {
  const _Tick({required this.status});

  final RecordStatus status;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    final done = status == RecordStatus.done;
    return Container(
      width: 22,
      height: 22,
      decoration: BoxDecoration(
        color: done ? t.ok : Colors.transparent,
        shape: BoxShape.circle,
        border: done ? null : Border.all(color: t.danger.withValues(alpha: .6), width: 1.5),
      ),
      child: Center(
        child: AppIcon(
          done ? AppIconName.check : AppIconName.close,
          size: 11,
          strokeWidth: 2.4,
          color: done ? t.okInk : t.danger,
        ),
      ),
    );
  }
}

class _ResultRow extends StatelessWidget {
  const _ResultRow({
    required this.leading,
    required this.title,
    required this.trailing,
    required this.onTap,
    this.dimmed = false,
  });

  final Widget leading;
  final String title;
  final String trailing;
  final VoidCallback onTap;
  final bool dimmed;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.symmetric(vertical: 11, horizontal: 4),
        decoration: BoxDecoration(border: Border(bottom: BorderSide(color: t.line))),
        child: Row(
          children: [
            leading,
            const SizedBox(width: 11),
            Expanded(
              child: Text(
                title,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: logText(
                  size: 14.5,
                  color: dimmed ? t.dim : t.text,
                  decoration: dimmed ? TextDecoration.lineThrough : null,
                ),
              ),
            ),
            const SizedBox(width: 10),
            Text(trailing, style: logText(size: 11, mono: true, color: t.faint)),
          ],
        ),
      ),
    );
  }
}
