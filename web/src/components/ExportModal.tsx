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
  const months = last12Months();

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
    if (open) void loadPreview(currentMonthKey());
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

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.55)', zIndex: 60, display: 'grid', placeItems: 'center', padding: 14 }} onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Export and backup"
        onClick={(e) => e.stopPropagation()}
        style={{ background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 18, width: 'min(680px, 96vw)', maxHeight: '88vh', overflow: 'auto', padding: 18 }}
      >
        <h3 style={{ margin: '0 0 4px', fontFamily: 'var(--serif)', fontWeight: 400, fontSize: 22 }}>Export &amp; backup</h3>
        <p style={{ color: 'var(--dim)', fontSize: 13, margin: '0 0 12px' }}>One JSON snapshot of the whole ledger, plus one Markdown file per month.</p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn primary" onClick={() => void downloadJson()}>Download donelog.json</button>
          <button className="btn" onClick={() => void copyMarkdown()}>Copy this month&apos;s Markdown</button>
        </div>
        <div style={{ marginTop: 16, fontSize: 11, color: 'var(--faint)', textTransform: 'uppercase', letterSpacing: '.08em' }}>Markdown months</div>
        <div style={{ display: 'grid', gap: 6, marginTop: 8 }}>
          {months.map((m) => (
            <div key={m} style={{ display: 'flex', alignItems: 'center', gap: 8, border: '1px solid var(--line)', borderRadius: 10, padding: '7px 10px', background: 'var(--bg)' }}>
              <span className="mono" style={{ fontSize: 12.5 }}>donelog-{m}.md</span>
              <span style={{ color: 'var(--dim)', fontSize: 12.5 }}>{monthLabel(m)}</span>
              <span style={{ flex: 1 }} />
              <button className="btn" style={{ padding: '6px 10px', fontSize: 12.5 }} onClick={() => void downloadMonth(m)}>Download</button>
              <button className="btn" style={{ padding: '6px 10px', fontSize: 12.5 }} onClick={() => void loadPreview(m)}>Preview</button>
            </div>
          ))}
        </div>
        <div style={{ marginTop: 14, fontSize: 11, color: 'var(--faint)', textTransform: 'uppercase', letterSpacing: '.08em' }}>
          Preview · <span className="mono">{previewMonth}</span>
        </div>
        <pre
          aria-label="Markdown preview"
          style={{
            whiteSpace: 'pre-wrap', wordBreak: 'break-word', background: 'var(--bg)', border: '1px solid var(--line)', borderRadius: 10,
            padding: 12, fontSize: 12.5, maxHeight: 220, overflow: 'auto', fontFamily: 'var(--mono)',
          }}
        >
          {loading ? 'Loading…' : preview}
        </pre>
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
          <button className="btn" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
