import type { QueryClient } from '@tanstack/react-query';
import { api } from './api';

// Undoing a record reopens the task: the server keeps both the completion and
// the reopen in the activity log, so nothing is lost either way.
export async function undoRecorded(id: number, qc: QueryClient): Promise<void> {
  await api.reopen(id);
  await qc.invalidateQueries({ queryKey: ['tasks'] });
  await qc.invalidateQueries({ queryKey: ['review'] });
}
