import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';

const reopen = vi.fn();

vi.mock('./api', () => ({ api: { reopen: (...args: unknown[]) => reopen(...args) } }));

import { undoRecorded } from './undo';

beforeEach(() => {
  reopen.mockReset();
  reopen.mockResolvedValue({ task: { id: 4, status: 'open' } });
});

describe('undo a record', () => {
  it('reopens the task on the server and refreshes task and review caches', async () => {
    const qc = new QueryClient();
    const invalidate = vi.spyOn(qc, 'invalidateQueries');

    await undoRecorded(4, qc);

    expect(reopen).toHaveBeenCalledWith(4);
    expect(invalidate.mock.calls.map((c) => c[0])).toEqual([
      { queryKey: ['tasks'] },
      { queryKey: ['review'] },
    ]);
  });

  it('rejects when the server refuses, so the caller can report it', async () => {
    reopen.mockRejectedValue(new Error('gone'));
    await expect(undoRecorded(9, new QueryClient())).rejects.toThrow('gone');
  });
});
