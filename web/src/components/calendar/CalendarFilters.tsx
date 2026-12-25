import type { CalendarFilters as Filters, CalendarLayer } from '../../lib/calendar';
import type { Category } from '../../lib/types';
import { STATUS_FILTERS, STATUS_GLYPH, STATUS_LABEL } from './format';

const LAYERS: { key: CalendarLayer; label: string }[] = [
  { key: 'schedule', label: 'Schedule' },
  { key: 'history', label: 'History' },
  { key: 'forecast', label: 'Forecasts' },
];

export function CalendarLegend({ categories }: { categories: Category[] }) {
  const visible = categories.filter((c) => !c.archived);
  return (
    <div className="cal-legend" aria-label="Legend">
      <span className="cal-legend-title">Legend</span>
      {visible.length > 0 && (
        <div className="cal-legend-items">
          {visible.map((c) => (
            <span key={c.id} className="cal-legend-cat">
              <i style={{ background: c.color }} aria-hidden="true" />
              {c.name}
            </span>
          ))}
        </div>
      )}
      <div className="cal-legend-items">
        <span className="cal-legend-st"><i aria-hidden="true">{STATUS_GLYPH.open}</i> {STATUS_LABEL.open}</span>
        <span className="cal-legend-st"><i aria-hidden="true">{STATUS_GLYPH.done}</i> {STATUS_LABEL.done}</span>
        <span className="cal-legend-st"><i aria-hidden="true">{STATUS_GLYPH.deferred}</i> {STATUS_LABEL.deferred}</span>
        <span className="cal-legend-st"><i aria-hidden="true">{STATUS_GLYPH.abandoned}</i> {STATUS_LABEL.abandoned}</span>
        <span className="cal-legend-st"><i aria-hidden="true">{STATUS_GLYPH.skipped}</i> {STATUS_LABEL.skipped}</span>
        <span className="cal-legend-st"><i aria-hidden="true">{STATUS_GLYPH.reopened}</i> {STATUS_LABEL.reopened}</span>
        <span className="cal-legend-st"><i aria-hidden="true">{STATUS_GLYPH.projected}</i> {STATUS_LABEL.projected} · dashed outline, not saved</span>
        <span className="cal-legend-st">dotted border · history entry</span>
        <span className="cal-legend-st">↻ repeating task</span>
      </div>
    </div>
  );
}

export function CalendarFilters({
  filters,
  onChange,
  categories,
  cursor,
  onJump,
}: {
  filters: Filters;
  onChange: (next: Filters) => void;
  categories: Category[];
  cursor: string;
  onJump: (date: string) => void;
}) {
  const visible = categories.filter((c) => !c.archived);
  return (
    <div className="cal-filters" role="group" aria-label="Calendar filters">
      <div className="cal-filter-row">
        <label className="cal-field-inline">
          <span>Jump to date</span>
          <input
            type="date"
            value={cursor}
            aria-label="Jump to date"
            onChange={(e) => {
              if (e.target.value) onJump(e.target.value);
            }}
          />
        </label>
        <select
          aria-label="Category"
          value={filters.categoryId === null ? '' : String(filters.categoryId)}
          onChange={(e) => onChange({ ...filters, categoryId: e.target.value === '' ? null : Number(e.target.value) })}
        >
          <option value="">All categories</option>
          {visible.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
        {LAYERS.map((layer) => (
          <label key={layer.key} className="cal-check">
            <input
              type="checkbox"
              checked={filters.layers[layer.key]}
              onChange={(e) => onChange({ ...filters, layers: { ...filters.layers, [layer.key]: e.target.checked } })}
            />
            {layer.label}
          </label>
        ))}
      </div>

      <div className="cal-status-row" role="group" aria-label="Status">
        {STATUS_FILTERS.map((s) => (
          <button
            key={s.value}
            type="button"
            className={`cal-chip${filters.status === s.value ? ' is-on' : ''}`}
            aria-pressed={filters.status === s.value}
            onClick={() => onChange({ ...filters, status: s.value })}
          >
            {s.value !== 'all' && <span aria-hidden="true">{STATUS_GLYPH[s.value]}</span>}
            {s.label}
          </button>
        ))}
      </div>

      <CalendarLegend categories={categories} />
    </div>
  );
}
