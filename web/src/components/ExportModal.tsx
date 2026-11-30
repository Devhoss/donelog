import { useEffect, useState } from 'react';
import { currentMonthKey, last12Months, monthLabel } from '../lib/review-data';
import { downloadBlob, fetchExportJson, fetchMarkdown } from '../lib/settings-api';
import { runOfflineIdentityAction } from '../lib/offline';
import { monthKeyInZone } from '../lib/timezone';
import { useUser } from '../lib/user';

interface Toast {
  id: number;
  tone: 'ok' | 'warn' | 'danger' | 'info';
  title: string;
  body?: string;
}

let toastId = 0;

export function Toasts({ toasts }: { toasts: Toast[] }) {
  return (
    <div aria-live="polite" style={{ position: 'fixed', right: 14, bottom: 14, zIndex: 80, display: 'grid', gap: 8, width: 'min(340px, 90vw)' }}>
      {toasts.map((t) => (
        <div
          key={t.id}
          style={{
            background: 'var(--surface-2)',
            border: '1px solid var(--line)',
            borderLeft: `3px solid var(--${t.tone})`,
            borderRadius: 12,
            padding: '10px 12px',
          }}
        >
          <div style={{ fontWeight: 600, fontSize: 13.5 }}>{t.title}</div>
          {t.body && <div style={{ color: 'var(--dim)', fontSize: 12.5, marginTop: 2 }}>{t.body}</div>}
        </div>
      ))}
    </div>
  );
}

export function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = (tone: Toast['tone'], title: string, body?: string) => {
    const id = ++toastId;
    setToasts((prev) => [...prev.slice(-2), { id, tone, title, body }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 5000);
  };
  return { toasts, push };
}

interface ExportTask {
  completed_at?: string;
  abandoned_at?: string;
  status?: string;
  due_at?: string;
  created_at?: string;
  updated_at?: string;
}

export function groupExportMonths(tasks: ExportTask[], timezone: string): Map<string, number> {
  const byMonth = new Map<string, number>();
  for (const task of tasks) {
    const stamp = task.completed_at || task.abandoned_at || (task.status === 'skipped' ? task.updated_at : null);
    if (!stamp) continue;
    const month = monthKeyInZone(stamp, timezone);
    if (!month) continue;
    byMonth.set(month, (byMonth.get(month) ?? 0) + 1);
  }
  return byMonth;
}

export function ExportModal({ open, onClose, push }: { open: boolean; onClose: () => void; push: (tone: Toast['tone'], title: string, body?: string) => void }) {
  const { timezone } = useUser();
  const [preview, setPreview] = useState('');
  const [previewMonth, setPreviewMonth] = useState(() => currentMonthKey(new Date(), timezone));
  const [loading, setLoading] = useState(false);
  const [counts, setCounts] = useState<{ items: number; rows: number; months: number; byMonth: Map<string, number> } | null>(null);
  const fallbackMonths = last12Months(new Date(), timezone);
  const months = counts && counts.byMonth.size ? Array.from(counts.byMonth.keys()).sort().reverse().slice(0, 12) : fallbackMonths;

  const loadPreview = async (month: string) => {
    setPreviewMonth(month);
    setLoading(true);
    const result = await runOfflineIdentityAction(() => fetchMarkdown(month));
    if (result.kind === 'success') setPreview(result.value);
    else if (result.kind === 'error') setPreview('Could not load preview for ' + month + '.');
    setLoading(false);
    return result.kind === 'success';
  };

  useEffect(() => {
    if (!open) return;
    void loadPreview(currentMonthKey(new Date(), timezone));
    (async () => {
      const result = await runOfflineIdentityAction(async () => {
        const blob = await fetchExportJson();
        const text = await blob.text();
        const raw = JSON.parse(text) as { tasks?: ExportTask[]; activity?: Array<unknown> };
        const tasks = raw.tasks ?? [];
        const activity = raw.activity ?? [];
        const byMonth = groupExportMonths(tasks, timezone);
        return { items: tasks.length, rows: activity.length, months: byMonth.size, byMonth };
      });
      if (result.kind === 'success') setCounts(result.value);
      else if (result.kind === 'error') setCounts({ items: 0, rows: 0, months: 0, byMonth: new Map() });
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, timezone]);

  if (!open) return null;

  const downloadJson = async () => {
    const result = await runOfflineIdentityAction(() => fetchExportJson());
    if (result.kind === 'success') {
      downloadBlob(result.value, 'donelog.json');
      push('ok', 'donelog.json downloaded', 'Full ledger snapshot · settings without token');
    } else if (result.kind === 'error') {
      push('danger', 'Export failed', 'Could not download donelog.json.');
    }
  };

  const copyMarkdown = async () => {
    const result = await runOfflineIdentityAction(async () => {
      const md = await fetchMarkdown(previewMonth);
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(md);
      else throw new Error('clipboard unavailable');
    });
    if (result.kind === 'success') push('ok', 'Copied Markdown', monthLabel(previewMonth));
    else if (result.kind === 'error') push('danger', 'Copy failed', 'Clipboard unavailable in this browser.');
  };

  const downloadMonth = async (month: string) => {
    const result = await runOfflineIdentityAction(() => fetchMarkdown(month));
    if (result.kind === 'success') {
      downloadBlob(new Blob([result.value], { type: 'text/markdown;charset=utf-8' }), `donelog-${month}.md`);
      return true;
    }
    if (result.kind === 'error') push('danger', 'Markdown download failed', monthLabel(month));
    return false;
  };

  const pickMonth = async (month: string) => {
    if (!await loadPreview(month)) return;
    if (await downloadMonth(month)) push('ok', `Downloaded ${month}.md`);
  };

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.55)', zIndex: 60, display: 'grid', placeItems: 'center', padding: 14 }} onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Export and backup"
        onClick={(e) => e.stopPropagation()}
        style={{ background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 18, width: 'min(720px, calc(100vw - 28px))', maxWidth: '100%', maxHeight: '86vh', overflow: 'auto', boxShadow: '0 24px 60px -20px rgba(0,0,0,.85)' }}
      >
        <div style={{ padding: '18px 20px 0' }}>
          <h3 style={{ margin: 0, fontSize: 19, letterSpacing: '-.02em', fontFamily: 'var(--sans, var(--ui))' }}>Export &amp; backup</h3>
          <p style={{ margin: '6px 0 0', fontSize: 13, color: 'var(--faint)', lineHeight: 1.5 }}>One JSON snapshot of the whole ledger, plus one Markdown file per month for your Obsidian vault.</p>
        </div>
        <div style={{ padding: '16px 20px' }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <button className="btn primary" onClick={() => void downloadJson()}>Download donelog.json</button>
            <button className="btn" onClick={() => void copyMarkdown()}>Copy this month&apos;s Markdown</button>
            <span className="mono" style={{ fontSize: 11.5, color: 'var(--faint)' }}>
              {counts ? `${counts.items} items · ${counts.rows} activity rows · ${counts.months} months` : 'loading counts…'}
            </span>
          </div>
          <div className="mono" style={{ margin: '22px 0 12px', fontSize: 9.5, letterSpacing: '.18em', textTransform: 'uppercase', color: 'var(--faint)' }}>Markdown months</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 10, maxHeight: 170, overflow: 'auto' }}>
            {months.map((m) => {
              const n = counts?.byMonth.get(m) ?? 0;
              return (
                <button
                  key={m}
                  onClick={() => void pickMonth(m)}
                  style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '7px 10px', borderRadius: 8, border: '1px solid var(--line-soft)', background: 'var(--surface-2)', fontFamily: 'var(--mono)', fontSize: 12, color: 'var(--dim)', width: '100%', textAlign: 'left', cursor: 'pointer' }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M6 3h9l4 4v14H6z" /><path d="M9 12h7M9 16h4" /></svg>
                  {m}.md
                  <span style={{ marginLeft: 'auto', color: 'var(--faint)', fontSize: 11 }}>{n} entries · download</span>
                </button>
              );
            })}
          </div>
          <div className="mono" style={{ margin: '22px 0 12px', fontSize: 9.5, letterSpacing: '.18em', textTransform: 'uppercase', color: 'var(--faint)' }}>
            Preview · <span>{previewMonth}.md</span>
          </div>
          <pre
            aria-label="Markdown preview"
            className="mono"
            style={{
              whiteSpace: 'pre-wrap', wordBreak: 'break-word', background: 'var(--bg)', border: '1px solid var(--line-soft)', borderRadius: 12,
              padding: 14, fontSize: 11.5, lineHeight: 1.65, maxHeight: 280, overflow: 'auto', color: 'var(--dim)', margin: 0,
            }}
          >
            {loading ? 'Loading…' : preview}
          </pre>
        </div>
        <div style={{ padding: '14px 20px', borderTop: '1px solid var(--line-soft)', display: 'flex', gap: 8, justifyContent: 'flex-end', alignItems: 'center' }}>
          <span className="mono" style={{ fontSize: 11, color: 'var(--faint)', marginRight: 'auto' }}>SQLite lives in ./data — back up that directory and your exports</span>
          <button className="btn ghost" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
