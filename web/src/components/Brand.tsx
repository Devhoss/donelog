export function Mark({ size = 34 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role="img"
      aria-label="DoneLog mark"
      style={{ flex: 'none', borderRadius: size * 0.2, overflow: 'hidden' }}
    >
      <rect width="64" height="64" fill="var(--bg)" />
      <g fill="none" stroke="var(--text)" strokeLinecap="round" strokeLinejoin="round">
        <rect x="9" y="9" width="46" height="46" rx="13" strokeWidth="5" />
        <path d="M19 32l9 9 15-17" strokeWidth="6.5" />
        <path d="M32 46h12" strokeWidth="6.5" stroke="var(--accent)" />
      </g>
    </svg>
  );
}

export function Wordmark({ size = 19 }: { size?: number }) {
  return (
    <span
      style={{
        fontFamily: "'Inter', var(--sans)",
        fontWeight: 700,
        letterSpacing: '-0.045em',
        fontSize: size,
        color: 'var(--text)',
        whiteSpace: 'nowrap',
      }}
    >
      Done<span style={{ color: 'var(--dim)' }}>Log</span>
    </span>
  );
}
