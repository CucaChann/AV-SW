/** Line icons drawn for the studio, 20 by 20. */
import type { ReactNode } from "react";

const PATHS = {
  blank: null,
  select: <path d="M5 3l10 7-4.6.9L8 15.5z" />,
  downlight: (
    <>
      <path d="M3 5h14M7 5v2h6V5" />
      <path d="M7.5 9.5L5 16M12.5 9.5L15 16M10 9.5V16" />
    </>
  ),
  linear: (
    <>
      <path d="M3 6h14v2.5H3z" />
      <path d="M5 11.5v2M8.3 11.5v3.5M11.7 11.5v3.5M15 11.5v2" />
    </>
  ),
  sofa: <path d="M4 9V6.5A1.5 1.5 0 015.5 5h9A1.5 1.5 0 0116 6.5V9M3 9.5a1.5 1.5 0 013 0V11h8V9.5a1.5 1.5 0 013 0V15H3zM5 15v1.5M15 15v1.5" />,
  meter: (
    <>
      <path d="M4 13a6 6 0 1112 0" />
      <path d="M10 13l3-4M3 16h14" />
    </>
  ),
  room: <path d="M3 7l7-4 7 4v7l-7 4-7-4zM3 7l7 4 7-4M10 11v7" />,
  scenes: (
    <>
      <path d="M4 5h12M4 10h12M4 15h12" />
      <circle cx="8" cy="5" r="1.7" fill="currentColor" />
      <circle cx="13" cy="10" r="1.7" fill="currentColor" />
      <circle cx="6.5" cy="15" r="1.7" fill="currentColor" />
    </>
  ),
  report: <path d="M5 2.8h7l3.2 3.2v11.2H5zM12 2.8V6h3.2M7.5 9.5h5M7.5 12h5M7.5 14.5h3" />,
  undo: <path d="M7 4L3.5 7.5 7 11M4 7.5h7.5a4 4 0 010 8H8" />,
  redo: <path d="M13 4l3.5 3.5L13 11M16 7.5H8.5a4 4 0 000 8H12" />,
  orbit: (
    <>
      <circle cx="10" cy="10" r="2.6" />
      <path d="M10 3.4c3.8 0 7 2.9 7 6.6s-3.2 6.6-7 6.6S3 13.7 3 10M3 10l-1.4-2M3 10l2-1.3" />
    </>
  ),
  walk: (
    <>
      <circle cx="11" cy="3.8" r="1.6" />
      <path d="M10.6 6.6L9 11l3 2.4.6 4M9 11l-1.6 3L5 16.6M10.4 7L7 8.6 6.4 11M11 7.4l2 2 2.4.4" />
    </>
  ),
  plan: <path d="M3 3h14v14H3zM3 9h6V3M9 12v5M13 9h4" />,
  camera: (
    <>
      <path d="M3 6.5h3L7.4 4.5h5.2L14 6.5h3V16H3z" />
      <circle cx="10" cy="11" r="2.8" />
    </>
  ),
  export: <path d="M10 12.5V3M6.8 6L10 2.8 13.2 6M4 11v5.5h12V11" />,
  open: <path d="M3 15.5V4.5h5l1.6 2H17v9z" />,
  save: <path d="M4 3.5h9.5L16.5 6.5v10H4zM7 3.5v4h6v-4M7 16.5v-5h6.5v5" />,
  plus: <path d="M10 4.5v11M4.5 10h11" />,
  minus: <path d="M4.5 10h11" />,
  trash: <path d="M4 6h12M8 6V4h4v2M5.5 6l.8 10.5h7.4L14.5 6M8.5 9v5M11.5 9v5" />,
  copy: <path d="M7 7h9v9H7zM13 7V4H4v9h3" />,
  close: <path d="M5 5l10 10M15 5L5 15" />,
  check: <path d="M4.5 10.5l3.6 3.6L15.5 6" />,
  chevron: <path d="M7.5 5l5 5-5 5" />,
  down: <path d="M5 7.5l5 5 5-5" />,
  tag: <path d="M3 3.5h6.5l7 7-6 6-7.5-7zM6.4 7h.01" />,
  sun: (
    <>
      <circle cx="10" cy="10" r="3.1" />
      <path d="M10 2.8v2M10 15.2v2M2.8 10h2M15.2 10h2M4.9 4.9l1.4 1.4M13.7 13.7l1.4 1.4M15.1 4.9l-1.4 1.4M6.3 13.7l-1.4 1.4" />
    </>
  ),
  moon: <path d="M15.8 12.2A6.4 6.4 0 017.8 4.2a6.4 6.4 0 108 8z" />,
  dusk: <path d="M3 14.5h14M5.4 14.5a4.6 4.6 0 019.2 0M10 5.2v2M4.6 8l1.3 1.3M15.4 8l-1.3 1.3" />,
  cloud: <path d="M6 14.5a3.2 3.2 0 01-.3-6.4 4.4 4.4 0 018.5 1A2.8 2.8 0 0114 14.5z" />,
  eye: (
    <>
      <path d="M2.5 10S5.3 5 10 5s7.5 5 7.5 5-2.8 5-7.5 5-7.5-5-7.5-5z" />
      <circle cx="10" cy="10" r="2.2" />
    </>
  ),
  rays: (
    <>
      <circle cx="4.5" cy="4.5" r="1.8" />
      <path d="M6.5 7.2L10 15.5l4.2-9.3M3 16h14M12.6 6.6l1.7-.6.6 1.7" />
    </>
  ),
  heat: <path d="M8 3.5a2 2 0 014 0v7.2a3.7 3.7 0 11-4 0zM10 8v5.5" />,
  link: <path d="M8.5 11.5l3-3M7 9L5 11a2.8 2.8 0 004 4l2-2M13 11l2-2a2.8 2.8 0 00-4-4L9 7" />,
  search: (
    <>
      <circle cx="9" cy="9" r="5" />
      <path d="M12.8 12.8L17 17" />
    </>
  ),
  help: (
    <>
      <circle cx="10" cy="10" r="7" />
      <path d="M7.9 8a2.2 2.2 0 114 1.3c-.8.7-1.9 1-1.9 2.2M10 14h.01" />
    </>
  ),
  wand: <path d="M4 16l8-8M13.5 3v3M12 4.5h3M16 8.5v2.4M14.8 9.7h2.4M7 3.6v2M6 4.6h2" />,
  more: (
    <>
      <circle cx="5" cy="10" r="1.2" fill="currentColor" />
      <circle cx="10" cy="10" r="1.2" fill="currentColor" />
      <circle cx="15" cy="10" r="1.2" fill="currentColor" />
    </>
  ),
  back: <path d="M12.5 5l-5 5 5 5" />,
  swap: <path d="M4 7h11M12 4l3 3-3 3M16 13H5M8 10l-3 3 3 3" />,
  target: (
    <>
      <circle cx="10" cy="10" r="5.5" />
      <circle cx="10" cy="10" r="1.4" fill="currentColor" />
      <path d="M10 2.5v3M10 14.5v3M2.5 10h3M14.5 10h3" />
    </>
  ),
  play: <path d="M7 4.5l8.5 5.5L7 15.5z" />,
  pause: <path d="M7 5v10M13 5v10" />,
  exposure: (
    <>
      <circle cx="10" cy="10" r="6.5" />
      <path d="M10 3.5a6.5 6.5 0 010 13z" fill="currentColor" />
    </>
  ),
  home: <path d="M3.5 9.5L10 3.5l6.5 6M5.5 8.5V16h9V8.5M8.5 16v-4h3v4" />,
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return (
    <svg className="st-icon" width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}
