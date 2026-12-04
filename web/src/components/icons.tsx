// One icon set, 24×24, 1.8 stroke. Kept as components so sizes stay uniform.
import type { SVGProps } from 'react';

type P = SVGProps<SVGSVGElement>;
const base = (p: P): P => ({
  viewBox: '0 0 24 24',
  width: 18,
  height: 18,
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
  ...p,
});

export const IconToday = (p: P) => (
  <svg {...base(p)}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.6V12l3 1.9" /></svg>
);
export const IconLedger = (p: P) => (
  <svg {...base(p)}><path d="M4 5.5A2 2 0 0 1 6 3.5h11a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" /><path d="M8 8h7M8 12h9M8 16h5" /></svg>
);
export const IconReview = (p: P) => (
  <svg {...base(p)}><path d="M4 19V9M10 19V5M16 19v-7M21 19H3" /></svg>
);
export const IconSettings = (p: P) => (
  <svg {...base(p)}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2 2 2 0 1 1-4 0 1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3 15a2 2 0 1 1 0-4 1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 10 6.1a2 2 0 1 1 4 0 1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1A1.7 1.7 0 0 0 21 11a2 2 0 1 1 0 4 1.7 1.7 0 0 0-1.6 1z" /></svg>
);
export const IconSearch = (p: P) => (<svg {...base(p)}><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4 4" /></svg>);
export const IconPlus = (p: P) => (<svg {...base(p)}><path d="M12 5v14M5 12h14" /></svg>);
export const IconCheck = (p: P) => (<svg {...base(p)}><path d="M4.5 12.5l4.6 4.6L19.5 6.8" /></svg>);
export const IconMore = (p: P) => (
  <svg {...base(p)}><circle cx="6" cy="12" r="1.3" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none" /><circle cx="18" cy="12" r="1.3" fill="currentColor" stroke="none" /></svg>
);
export const IconFlag = (p: P) => (<svg {...base(p)}><path d="M5.5 21V4h13l-2.6 4.2L18.5 12h-13" /></svg>);
export const IconBell = (p: P) => (<svg {...base(p)}><path d="M6 9a6 6 0 1 1 12 0c0 4 1.4 5.5 1.4 5.5H4.6S6 13 6 9" /><path d="M10 18a2 2 0 0 0 4 0" /></svg>);
export const IconRepeat = (p: P) => (<svg {...base(p)}><path d="M4 9V7.5A2.5 2.5 0 0 1 6.5 5H18l-2.2-2.2M20 15v1.5A2.5 2.5 0 0 1 17.5 19H6l2.2 2.2" /></svg>);
export const IconClock = (p: P) => (<svg {...base(p)}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.6V12l3 1.9" /></svg>);
export const IconCalendar = (p: P) => (<svg {...base(p)}><rect x="3.5" y="5" width="17" height="15.5" rx="2.5" /><path d="M3.5 10h17M8 3.5V6M16 3.5V6" /></svg>);
export const IconLayers = (p: P) => (<svg {...base(p)}><path d="M12 3 3 8l9 5 9-5-9-5Z" /><path d="m3 13 9 5 9-5" /></svg>);
export const IconChevronDown = (p: P) => (<svg {...base(p)}><path d="M6 9.5l6 6 6-6" /></svg>);
export const IconChevronRight = (p: P) => (<svg {...base(p)}><path d="M9 6l6 6-6 6" /></svg>);
export const IconX = (p: P) => (<svg {...base(p)}><path d="M6 6l12 12M18 6L6 18" /></svg>);
export const IconArrowRight = (p: P) => (<svg {...base(p)}><path d="M4 12h15M14 6l6 6-6 6" /></svg>);
export const IconMenu = (p: P) => (<svg {...base(p)}><path d="M4 7h16M4 12h16M4 17h10" /></svg>);
export const IconChat = (p: P) => (<svg {...base(p)}><path d="M20 12.5a7.5 7.5 0 0 1-10.9 6.7L4 20.5l1.4-4.9A7.5 7.5 0 1 1 20 12.5z" /></svg>);
export const IconPin = (p: P) => (<svg {...base(p)}><path d="M12 21s6.5-6 6.5-11a6.5 6.5 0 1 0-13 0C5.5 15 12 21 12 21z" /><circle cx="12" cy="10" r="2.2" /></svg>);
export const IconPaperclip = (p: P) => (<svg {...base(p)}><path d="M20 11.5l-8 8a5 5 0 0 1-7-7l8.5-8.5a3.5 3.5 0 0 1 5 5L10 17.5a2 2 0 0 1-3-3l7.5-7.5" /></svg>);
export const IconTag = (p: P) => (<svg {...base(p)}><path d="M12.5 3.5H20V11l-8.6 8.6a2 2 0 0 1-2.8 0l-6.2-6.2a2 2 0 0 1 0-2.8z" /><circle cx="16.2" cy="7.4" r="1.2" fill="currentColor" stroke="none" /></svg>);
export const IconInbox = (p: P) => (<svg {...base(p)}><path d="M3.5 13.5h4l1.5 2.5h6l1.5-2.5h4" /><path d="M4.8 5.5h14.4l1.3 8v5H3.5v-5z" /></svg>);
export const IconExport = (p: P) => (<svg {...base(p)}><path d="M12 15V3.5M8 7l4-3.5L16 7" /><path d="M4.5 14v5.5a1.5 1.5 0 0 0 1.5 1.5h12a1.5 1.5 0 0 0 1.5-1.5V14" /></svg>);
export const IconKeyboard = (p: P) => (<svg {...base(p)}><rect x="2.5" y="6.5" width="19" height="11" rx="2.5" /><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M8 13.5h8" /></svg>);
export const IconOffline = (p: P) => (<svg {...base(p)}><path d="M3 3l18 18" /><path d="M8.6 5.7A7.5 7.5 0 0 1 20 12.5c0 1-.2 2-.6 2.9M6 7.8a7.5 7.5 0 0 0 8.5 11" /><path d="M4.2 14.6A7.5 7.5 0 0 0 12 20" /></svg>);
export const IconWarning = (p: P) => (<svg {...base(p)}><path d="M12 3.6L21 20H3z" /><path d="M12 9.5v4M12 16.6h.01" /></svg>);
export const IconSpark = (p: P) => (<svg {...base(p)}><path d="M12 3.5l1.9 5.1 5.1 1.9-5.1 1.9L12 17.5l-1.9-5.1L5 10.5l5.1-1.9z" /></svg>);
export const IconLock = (p: P) => (<svg {...base(p)}><rect x="4.5" y="10" width="15" height="10.5" rx="2.5" /><path d="M8 10V7.5a4 4 0 0 1 8 0V10" /></svg>);
export const IconEye = (p: P) => (<svg {...base(p)}><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="2.8" /></svg>);
export const IconSun = (p: P) => (<svg {...base(p)}><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.2 5.2l1.4 1.4M17.4 17.4l1.4 1.4M18.8 5.2l-1.4 1.4M6.6 17.4l-1.4 1.4" /></svg>);
export const IconLogout = (p: P) => (<svg {...base(p)}><path d="M15 4.5h3.5A1.5 1.5 0 0 1 20 6v12a1.5 1.5 0 0 1-1.5 1.5H15" /><path d="M10 8l-4 4 4 4M6 12h9" /></svg>);
export const IconTrash = (p: P) => (<svg {...base(p)}><path d="M4 7h16M9.5 7V4.8h5V7M6.5 7l1 13h9l1-13" /><path d="M10.5 10.5v6M13.5 10.5v6" /></svg>);
