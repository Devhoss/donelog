export type TaskStatus = 'open' | 'done' | 'abandoned' | 'deferred' | 'skipped';
export type Priority = 'none' | 'flag';
export type Recurrence = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly';
export type RecurrenceAnchor = 'fixed' | 'completion';
export type ThemeName = 'near-black' | 'charcoal' | 'paper';
export type AccentName = 'white' | 'blue' | 'green' | 'pink' | 'orange' | 'purple' | 'cyan' | 'yellow' | 'indigo';
export type ActivityEvent = 'created' | 'completed' | 'abandoned' | 'deferred' | 'reopened' | 'skipped';
export type RowStyle = 'wash' | 'ring';

export interface Task {
  id: number;
  client_op_id?: string;
  title: string;
  category_id?: number;
  status: TaskStatus;
  notes: string;
  location?: string;
  priority: Priority;
  due_at?: string;
  due_time?: string;
  completed_at?: string;
  abandoned_at?: string;
  abandoned_reason?: string;
  deferred_until?: string;
  recurrence: Recurrence;
  recurrence_anchor?: RecurrenceAnchor;
  recurrence_end_date?: string;
  series_stopped_at?: string;
  instance_of_id?: number;
  instance_date?: string;
  remind_at?: string;
  reminder_enabled: boolean;
  reminder_offset_days?: number;
  seq: number;
  created_at: string;
  updated_at: string;
}

export interface Category {
  id: number;
  name: string;
  color: string;
  sort_order?: number;
  archived?: boolean;
  seq?: number;
}

export interface Activity {
  id: number;
  task_id: number;
  event: ActivityEvent | string;
  note?: string;
  seq: number;
  created_at: string;
}

export interface ChangesResult {
  since: number;
  seq: number;
  tasks: Task[];
  activity: Activity[];
  categories: Category[];
  settings?: Settings;
}

export interface Settings {
  timezone?: string;
  theme: ThemeName;
  accent: AccentName;
  digest_on: boolean;
  digest_time: string;
  remind_default: string;
  phone_reminders: boolean;
  week_start: string;
  row_style?: RowStyle;
  time_format?: '12h' | '24h';
  default_category_id?: number;
  tg_bot: string;
  tg_chat: string;
  tg_connected: boolean;
}

export interface CreateTaskInput {
  client_op_id: string;
  title: string;
  category_id?: number;
  notes?: string;
  location?: string;
  priority?: Priority;
  due_at?: string;
  due_time?: string;
  recurrence?: Recurrence;
  recurrence_anchor?: RecurrenceAnchor;
  recurrence_end_date?: string;
  remind_at?: string;
  reminder_enabled?: boolean;
}

export interface UpdateTaskInput {
  title?: string;
  category_id?: number;
  notes?: string;
  location?: string;
  priority?: Priority;
  due_at?: string;
  due_time?: string;
  recurrence?: Recurrence;
  recurrence_anchor?: RecurrenceAnchor;
  recurrence_end_date?: string;
  deferred_until?: string;
  remind_at?: string;
  reminder_enabled?: boolean;
}

export type TaskView = 'today' | 'all' | 'done' | 'open';

export interface ReviewResult {
  range: string;
  done: number;
  abandoned: number;
  skipped: number;
  still_open: number;
  overdue: number;
  completion_rate: number;
  by_category: { category_id: number; name: string; done: number; abandoned: number; open: number }[];
  monthly: { month: string; done: number }[];
  longest_open: { id: number; title: string; days_open: number }[];
  abandoned_list: { id: number; title: string; reason: string; abandoned_at: string }[];
}

export interface DayCount {
  date: string;
  done: number;
  abandoned: number;
  skipped: number;
  items: { id: number; title: string }[];
}

export interface ReviewDays {
  from: string;
  to: string;
  timezone: string;
  days: DayCount[];
}

export interface CalendarOccurrence {
  id: number;
  instance_date?: string;
  status: TaskStatus;
}

export interface CalendarSeries {
  root_id: number;
  recurrence: Recurrence;
  recurrence_anchor?: RecurrenceAnchor;
  recurrence_end_date?: string;
  series_stopped_at?: string;
  root_task: Task;
  latest?: Task;
  occurrences: CalendarOccurrence[];
}

export interface CalendarActivity {
  id: number;
  task_id: number;
  event: ActivityEvent | string;
  note?: string;
  created_at: string;
  task: Task;
}

export interface CalendarRange {
  from: string;
  to: string;
  timezone: string;
  tasks: Task[];
  series: CalendarSeries[];
  activity: CalendarActivity[];
}
