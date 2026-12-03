let pendingMonth: string | null = null;

/** Remember a month to focus once the Ledger mounts. */
export function focusMonthInLedger(month: string): void {
  pendingMonth = month;
}

/** Read and clear the pending month (the Ledger calls this on mount). */
export function takePendingMonth(): string | null {
  const month = pendingMonth;
  pendingMonth = null;
  return month;
}
