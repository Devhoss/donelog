import type { Activity, CalendarActivity, CalendarRange, CalendarSeries, Task } from './types';
import { isValidCalendarDate, projectSeries, validCalendarTime } from './calendar-recurrence';
import { dateKeyInZone, utcToWallTime } from './timezone';

export type CalendarLayer = 'schedule' | 'history' | 'forecast';
export type CalendarItemKind = 'task' | 'history' | 'projection';
export type CalendarItemStatus = 'open' | 'deferred' | 'done' | 'abandoned' | 'skipped' | 'reopened' | 'created' | 'projected';

export interface CalendarItem {
  key: string;
  kind: CalendarItemKind;
  layer: CalendarLayer;
  status: CalendarItemStatus;
  title: string;
  category_id?: number;
  date: string;
  time?: string;
  task: Task;
  activity?: CalendarActivity;
  series?: CalendarSeries;
  provisional?: boolean;
  seriesRootId?: number;
}

export interface BuildCalendarInput {
  from: string;
  to: string;
  timezone: string;
  today: string;
  tasks: Task[];
  activity: Activity[];
  range?: CalendarRange;
}

export interface CalendarStatusFilter {
  status: 'all' | CalendarItemStatus;
}

export interface CalendarFilters {
  layers: Record<CalendarLayer, boolean>;
  status: 'all' | CalendarItemStatus;
  categoryId: number | null;
  query: string;
}

const EVENT_STATUS: Record<string, CalendarItemStatus> = {
  created: 'created',
  completed: 'done',
  abandoned: 'abandoned',
  deferred: 'deferred',
  reopened: 'reopened',
  skipped: 'skipped',
};

function wallDateTime(createdAt: string, timezone: string): { date: string; time?: string } | null {
  const wall = utcToWallTime(createdAt, timezone);
  if (wall) {
    const date = wall.slice(0, 10);
    if (isValidCalendarDate(date)) return { date, time: wall.slice(11, 16) };
  }
  const date = dateKeyInZone(createdAt, timezone);
  if (!isValidCalendarDate(date)) return null;
  return { date };
}

function taskOccurrenceDate(task: Task, rootId: number): string | undefined {
  if (isValidCalendarDate(task.instance_date)) return task.instance_date;
  if (task.id === rootId && isValidCalendarDate(task.due_at)) return task.due_at;
  return undefined;
}

function compareOccurrence(a: { id: number; instance_date?: string }, b: { id: number; instance_date?: string }): number {
  const ad = a.instance_date ?? '';
  const bd = b.instance_date ?? '';
  if (ad !== bd) return ad < bd ? -1 : 1;
  return a.id - b.id;
}

function deriveSeries(tasks: Task[]): CalendarSeries[] {
  const roots = new Map<number, Task>();
  for (const task of tasks) {
    if (task.instance_of_id == null && task.recurrence && task.recurrence !== 'none') roots.set(task.id, task);
  }
  const children = new Map<number, Task[]>();
  for (const task of tasks) {
    if (task.instance_of_id == null) continue;
    if (!roots.has(task.instance_of_id)) continue;
    const list = children.get(task.instance_of_id) ?? [];
    list.push(task);
    children.set(task.instance_of_id, list);
  }
  const series: CalendarSeries[] = [];
  for (const root of roots.values()) {
    const instances = [root, ...(children.get(root.id) ?? [])];
    const occurrences = instances
      .map((task) => ({ id: task.id, instance_date: taskOccurrenceDate(task, root.id), status: task.status }))
      .sort(compareOccurrence);
    const actionable = instances
      .filter((task) => task.status === 'open' || task.status === 'deferred')
      .map((task) => ({ task, date: taskOccurrenceDate(task, root.id) ?? '' }))
      .sort((a, b) => (a.date !== b.date ? (a.date < b.date ? -1 : 1) : a.task.id - b.task.id));
    const latest = actionable.length ? actionable[actionable.length - 1].task : undefined;
    if (!latest) continue;
    series.push({
      root_id: root.id,
      recurrence: root.recurrence,
      recurrence_anchor: root.recurrence_anchor,
      recurrence_end_date: root.recurrence_end_date,
      series_stopped_at: root.series_stopped_at,
      root_task: root,
      latest,
      occurrences,
    });
  }
  return series;
}

function seriesForTask(task: Task, seriesByRoot: Map<number, CalendarSeries>): CalendarSeries | undefined {
  if (task.instance_of_id != null) return seriesByRoot.get(task.instance_of_id);
  if (task.recurrence && task.recurrence !== 'none') return seriesByRoot.get(task.id);
  return undefined;
}

function scheduleDate(task: Task): string | undefined {
  if (task.status === 'open') return isValidCalendarDate(task.due_at) ? task.due_at : undefined;
  if (task.status === 'deferred') return isValidCalendarDate(task.deferred_until) ? task.deferred_until : undefined;
  return undefined;
}

function sortCalendarItems(a: CalendarItem, b: CalendarItem): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  const aTimed = a.time !== undefined ? 1 : 0;
  const bTimed = b.time !== undefined ? 1 : 0;
  if (aTimed !== bTimed) return aTimed - bTimed;
  if (a.time && b.time && a.time !== b.time) return a.time < b.time ? -1 : 1;
  if (a.key !== b.key) return a.key < b.key ? -1 : 1;
  return 0;
}

export function buildCalendarItems(input: BuildCalendarInput): CalendarItem[] {
  const { from, to, timezone, today } = input;
  if (!isValidCalendarDate(from) || !isValidCalendarDate(to) || from > to) return [];
  const range = input.range;

  const taskMap = new Map<number, Task>();
  for (const task of input.tasks ?? []) taskMap.set(task.id, task);
  if (range) {
    for (const task of range.tasks ?? []) if (!taskMap.has(task.id)) taskMap.set(task.id, task);
  }

  const seriesList = range ? (range.series ?? []) : deriveSeries(input.tasks ?? []);
  const seriesByRoot = new Map<number, CalendarSeries>();
  for (const series of seriesList) seriesByRoot.set(series.root_id, series);

  const items = new Map<string, CalendarItem>();

  for (const task of taskMap.values()) {
    const date = scheduleDate(task);
    if (!date || date < from || date > to) continue;
    const series = seriesForTask(task, seriesByRoot);
    items.set(`task:${task.id}`, {
      key: `task:${task.id}`,
      kind: 'task',
      layer: 'schedule',
      status: task.status,
      title: task.title,
      category_id: task.category_id,
      date,
      time: validCalendarTime(task.due_time),
      task,
      series,
      seriesRootId: series?.root_id,
    });
  }

  if (range) {
    for (const activity of range.activity ?? []) {
      const status = EVENT_STATUS[activity.event];
      if (!status || !activity.task) continue;
      const placement = wallDateTime(activity.created_at, timezone);
      if (!placement || placement.date < from || placement.date > to) continue;
      const series = seriesForTask(activity.task, seriesByRoot);
      items.set(`act:${activity.id}`, {
        key: `act:${activity.id}`,
        kind: 'history',
        layer: 'history',
        status,
        title: activity.task.title,
        category_id: activity.task.category_id,
        date: placement.date,
        time: placement.time,
        task: activity.task,
        activity,
        series,
        seriesRootId: series?.root_id,
      });
    }
  } else {
    for (const row of input.activity ?? []) {
      const status = EVENT_STATUS[row.event];
      if (!status) continue;
      const task = taskMap.get(row.task_id);
      if (!task) continue;
      const placement = wallDateTime(row.created_at, timezone);
      if (!placement || placement.date < from || placement.date > to) continue;
      const activity: CalendarActivity = {
        id: row.id,
        task_id: row.task_id,
        event: row.event,
        note: row.note,
        created_at: row.created_at,
        task,
      };
      const series = seriesForTask(task, seriesByRoot);
      items.set(`act:${row.id}`, {
        key: `act:${row.id}`,
        kind: 'history',
        layer: 'history',
        status,
        title: task.title,
        category_id: task.category_id,
        date: placement.date,
        time: placement.time,
        task,
        activity,
        series,
        seriesRootId: series?.root_id,
      });
    }
  }

  for (const series of seriesList) {
    for (const item of projectSeries(series, { from, to, today, timezone })) {
      items.set(item.key, item);
    }
  }

  return [...items.values()].sort(sortCalendarItems);
}

export function unscheduledTasks(tasks: Task[]): Task[] {
  return (tasks ?? []).filter((task) => {
    if (task.status === 'open') return !isValidCalendarDate(task.due_at);
    if (task.status === 'deferred') return !isValidCalendarDate(task.deferred_until);
    return false;
  });
}

export function defaultCalendarFilters(): CalendarFilters {
  return {
    layers: { schedule: true, history: true, forecast: true },
    status: 'all',
    categoryId: null,
    query: '',
  };
}

export function filterCalendarItems(items: CalendarItem[], f: CalendarFilters): CalendarItem[] {
  const query = f.query.trim().toLowerCase();
  return items.filter((item) => {
    if (!f.layers[item.layer]) return false;
    if (f.status !== 'all' && item.status !== f.status) return false;
    if (f.categoryId !== null && item.category_id !== f.categoryId) return false;
    if (query) {
      const haystack = `${item.title} ${item.task?.notes ?? ''} ${item.activity?.note ?? ''}`.toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });
}
