import 'package:material_ui/material_ui.dart';

import '../data/app_store.dart';
import '../data/demo_data.dart';
import '../data/models.dart';
import '../theme/app_theme.dart';
import '../theme/tokens.dart';
import '../util/dates.dart';
import '../widgets/app_icons.dart';
import '../widgets/common.dart';
import '../widgets/sheets.dart';

class LedgerScreen extends StatelessWidget {
  const LedgerScreen({super.key, required this.onSearch});

  final VoidCallback onSearch;

  @override
  Widget build(BuildContext context) {
    final store = AppScope.of(context);
    final t = LogTokens.of(context);
    final topInset = MediaQuery.paddingOf(context).top;
    final entries = store.ledgerFor();
    final months = store.ledgerMonthKeys();

    final byMonth = <String, List<LedgerEntry>>{};
    for (final entry in entries) {
      (byMonth[monthKey(entry.at)] ??= []).add(entry);
    }

    return ListView(
      padding: EdgeInsets.only(top: topInset + 12, bottom: 130),
      physics: const ClampingScrollPhysics(),
      children: [
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 22),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      'THE PERMANENT RECORD',
                      style: logText(size: 11, mono: true, letterSpacing: 1.8, color: t.faint),
                    ),
                  ),
                  GestureDetector(
                    behavior: HitTestBehavior.opaque,
                    onTap: onSearch,
                    child: Padding(
                      padding: const EdgeInsets.all(4),
                      child: AppIcon(AppIconName.search, size: 19, color: t.dim, strokeWidth: 1.8),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              RichText(
                text: TextSpan(
                  style: logText(size: 31, weight: 700, height: 1.08, letterSpacing: -.78, color: t.text),
                  children: [
                    const TextSpan(text: 'The '),
                    TextSpan(text: 'Ledger', style: TextStyle(color: t.ok)),
                  ],
                ),
              ),
              const SizedBox(height: 6),
              Text(
                'Nothing is deleted. Every check-off writes a line.',
                style: logText(size: 17, color: t.dim, height: 1.45),
              ),
            ],
          ),
        ),
        const SizedBox(height: 14),
        SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          padding: const EdgeInsets.symmetric(horizontal: 16),
          child: Row(
            children: [
              for (final kind in LedgerKind.values) ...[
                LogChip(
                  label: kind.label,
                  count: store.ledgerCount(kind),
                  selected: store.ledgerKind == kind,
                  onTap: () => store.setLedgerKind(kind),
                ),
                const SizedBox(width: 7),
              ],
            ],
          ),
        ),
        const SizedBox(height: 8),
        SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          padding: const EdgeInsets.symmetric(horizontal: 16),
          child: Row(
            children: [
              LogChip(
                label: 'All months',
                selected: store.ledgerMonth == null,
                onTap: () => store.setLedgerMonth(null),
              ),
              const SizedBox(width: 7),
              for (final month in months) ...[
                LogChip(
                  label: monthLabel(month),
                  count: store.monthCount(month),
                  selected: store.ledgerMonth == month,
                  onTap: () => store.setLedgerMonth(month),
                ),
                const SizedBox(width: 7),
              ],
            ],
          ),
        ),
        if (entries.isEmpty)
          const EmptyState(
            title: EmptyCopy.noLinesTitle,
            body: EmptyCopy.noLinesBody,
            icon: AppIconName.ledger,
          )
        else
          for (final month in byMonth.keys)
            if (months.contains(month))
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 6, 16, 0),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Padding(
                      padding: const EdgeInsets.fromLTRB(2, 14, 2, 8),
                      child: Row(
                        children: [
                          Text(
                            monthLabel(month),
                            style: logText(size: 19, weight: 500, letterSpacing: -.19, color: t.text),
                          ),
                          const SizedBox(width: 10),
                          Text(
                            '${byMonth[month]!.length} lines',
                            style: logText(size: 11, mono: true, color: t.faint),
                          ),
                          const SizedBox(width: 10),
                          Expanded(child: Container(height: 1, color: t.line)),
                        ],
                      ),
                    ),
                    for (final entry in byMonth[month]!)
                      _LedgerRow(
                        entry: entry,
                        categories: store.cats,
                        onTap: () => showTaskSheet(context, entry: entry),
                      ),
                  ],
                ),
              ),
      ],
    );
  }
}

class _LedgerRow extends StatelessWidget {
  const _LedgerRow({required this.entry, required this.categories, required this.onTap});

  final LedgerEntry entry;
  final List<Category> categories;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    final cat = categories.where((c) => c.id == entry.cat).firstOrNull;
    final done = entry.status == RecordStatus.done;

    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: onTap,
      child: Container(
        margin: const EdgeInsets.only(bottom: 7),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 11),
        decoration: BoxDecoration(
          color: t.bg2,
          border: Border.all(color: t.line),
          borderRadius: BorderRadius.circular(LogRadius.m),
        ),
        child: Row(
          children: [
            Container(
              width: 26,
              height: 26,
              decoration: BoxDecoration(
                color: done ? t.ok : Colors.transparent,
                shape: BoxShape.circle,
                border: done
                    ? null
                    : Border.all(
                        color: entry.status == RecordStatus.abandoned
                            ? t.danger.withValues(alpha: .6)
                            : t.line2,
                        width: 1.6,
                      ),
              ),
              child: Center(
                child: AppIcon(
                  done
                      ? AppIconName.check
                      : entry.status == RecordStatus.abandoned
                          ? AppIconName.close
                          : AppIconName.minus,
                  size: 13,
                  strokeWidth: 2.4,
                  color: done ? t.okInk : (entry.status == RecordStatus.abandoned ? t.danger : t.faint),
                ),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    entry.title,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: logText(
                      size: 14.5,
                      weight: 500,
                      color: done ? t.text : t.dim,
                      decoration: done ? null : TextDecoration.lineThrough,
                      decorationColor: t.faint,
                    ),
                  ),
                  const SizedBox(height: 3),
                  Row(
                    children: [
                      if (cat != null) ...[
                        Container(
                          width: 6,
                          height: 6,
                          decoration: BoxDecoration(color: cat.color, shape: BoxShape.circle),
                        ),
                        const SizedBox(width: 6),
                        Text(cat.name, style: logText(size: 11, mono: true, color: t.faint)),
                        Text(' · ', style: logText(size: 11, mono: true, color: t.faint.withValues(alpha: .4))),
                      ],
                      Text(timeOf(entry.at), style: logText(size: 11, mono: true, color: t.faint)),
                      if (entry.rec != Recurrence.none) ...[
                        Text(' · ', style: logText(size: 11, mono: true, color: t.faint.withValues(alpha: .4))),
                        Text(entry.rec.label, style: logText(size: 11, mono: true, color: t.plum)),
                      ],
                    ],
                  ),
                  if (entry.reason != null) ...[
                    const SizedBox(height: 4),
                    Text(
                      '“${entry.reason}”',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: logText(size: 12, color: t.dim),
                    ),
                  ],
                ],
              ),
            ),
            const SizedBox(width: 8),
            Text(fmtDay(entry.at), style: logText(size: 11, mono: true, color: t.faint)),
          ],
        ),
      ),
    );
  }
}
