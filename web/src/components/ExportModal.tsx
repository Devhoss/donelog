import { useEffect, useState } from 'react';
import { currentMonthKey, last12Months, monthLabel } from '../lib/review-data';
import { downloadBlob, fetchExportJson, fetchMarkdown } from '../lib/settings-api';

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

export function ExportModal({ open, onClose, push }: { open: boolean; onClose: () => void; push: (tone: Toast['tone'], title: string, body?: string) => void }) {
  const [preview, setPreview] = useState('');
  const [previewMonth, setPreviewMonth] = useState(() => currentMonthKey());
  const [loading, setLoading] = useState(false);
  const [counts, setCounts] = useState<{ items: number; rows: number; months: number; byMonth: Map<string, number> } | null>(null);
  const fallbackMonths = last12Months();
  const months = counts && counts.byMonth.size ? Array.from(counts.byMonth.keys()).sort().reverse().slice(0, 12) : fallbackMonths;

  const loadPreview = async (month: string) => {
    setPreviewMonth(month);
    setLoading(true);
    try {
      const md = await fetchMarkdown(month);
      setPreview(md);
    } catch {
      setPreview('Could not load preview for ' + month + '.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    void loadPreview(currentMonthKey());
    (async () => {
      try {
        const blob = await fetchExportJson();
        const text = await blob.text();
        const raw = JSON.parse(text) as { tasks?: Array<{ completed_at?: string; abandoned_at?: string; status?: string; due_at?: string; created_at?: string }>; activity?: Array<unknown> };
        const tasks = raw.tasks ?? [];
        const activity = raw.activity ?? [];
        const byMonth = new Map<string, number>();
        for (const t of tasks) {
          const stamp = t.completed_at || t.abandoned_at || (t.status === 'skipped' ? (t.due_at || t.created_at) : null);
          if (!stamp) continue;
          const mk = stamp.slice(0, 7);
          byMonth.set(mk, (byMonth.get(mk) ?? 0) + 1);
        }
        setCounts({ items: tasks.length, rows: activity.length, months: byMonth.size, byMonth });
      } catch {
        setCounts({ items: 0, rows: 0, months: 0, byMonth: new Map() });
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const downloadJson = async () => {
    try {
      const blob = await fetchExportJson();
      downloadBlob(blob, 'donelog.json');
      push('ok', 'donelog.json downloaded', 'Full ledger snapshot · settings without token');
    } catch {
      push('danger', 'Export failed', 'Could not download donelog.json.');
    }
  };

  const copyMarkdown = async () => {
    try {
      const md = preview || (await fetchMarkdown(previewMonth));
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(md);
      } else {
        throw new Error('clipboard unavailable');
      }
      push('ok', 'Copied Markdown', monthLabel(previewMonth));
    } catch {
      push('danger', 'Copy failed', 'Clipboard unavailable in this browser.');
    }
  };

  const downloadMonth = async (month: string) => {
    try {
      const md = await fetchMarkdown(month);
      downloadBlob(new Blob([md], { type: 'text/markdown;charset=utf-8' }), `donelog-${month}.md`);
    } catch {
      push('danger', 'Markdown download failed', monthLabel(month));
    }
  };

  const pickMonth = async (month: string) => {
    await loadPreview(month);
    await downloadMonth(month);
    push('ok', `Downloaded ${month}.md`);
  };

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.55)', zIndex: 60, display: 'grid', placeItems: 'center', padding: 14 }} onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Export and backup"
        onClick={(e) => e.stopPropagation()}
        style={{ background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 18, width: 720, maxWidth: '100%', maxHeight: '86vh', overflow: 'auto', boxShadow: '0 24px 60px -20px rgba(0,0,0,.85)' }}
      >
        <div style={{ padding: '18px 20px 0' }}>
          <h3 style={{ margin: 0, fontSize: 19, letterSpacing: '-.02em', fontFamily: 'var(--sans, var(--ui))' }}>Export &amp; backup</h3>
          <p style={{ margin: '6px 0 0', fontSize: 13, color: 'var(--faint)', lineHeight: 1.5 }}>One JSON snapshot of the whole ledger, plus one Markdown file per month for the Obsidian vault at <span className="mono">E:\obsidian</span>.</p>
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
          <span className="mono" style={{ fontSize: 11, color: 'var(--faint)', marginRight: 'auto' }}>SQLite lives in ./data — backed up with /opt/stacks</span>
          <button className="btn ghost" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
