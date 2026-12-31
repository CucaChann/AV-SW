/** Icons of the plan tools, 20 by 20, drawn like the studio's own. */
import type { ReactNode } from "react";

const PATHS = {
  select: <path d="M5 3l10 7-4.6.9L8 15.5z" />,
  wall: <path d="M3 16V5.5h3.4v7.1H17V16zM3 9h3.4M9 12.6V16M13 12.6V16" />,
  divider: <path d="M3 3.5h14v13H3z M10 5.5v1.6M10 9.2v1.6M10 12.9v1.6" />,
  door: <path d="M3 16.5h2.5M14.5 16.5H17M5.5 16.5v-10M5.5 6.5a9.5 9.5 0 019 10" />,
  window: <path d="M3 8h14v4.5H3zM3 10.2h14M6.5 8v4.5M13.5 8v4.5" />,
  passage: <path d="M3 8h3.5v4.5H3zM13.5 8H17v4.5h-3.5M8.5 10.2h.01M11.5 10.2h.01" />,
  measure: <path d="M2.8 12.6l9.8-9.8 4.6 4.6-9.8 9.8zM5.6 9.8l1.7 1.7M8 7.4l2.4 2.4M10.4 5l1.7 1.7" />,
  erase: <path d="M8.2 16.2L3.6 11.6a1.2 1.2 0 010-1.7l6-6a1.2 1.2 0 011.7 0l4.7 4.7a1.2 1.2 0 010 1.7l-5.9 5.9zM6.5 7.2l6.4 6.4M8.2 16.2H17" />,
  frame: <path d="M6 2.5v11.5h11.5M2.5 6H14v11.5" />,
  fit: <path d="M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4" />,
  turn: <path d="M15.8 8.2A6.2 6.2 0 104 12.2M16.2 3.8v4.6h-4.6" />,
  pencil: <path d="M4 16l.8-3.4L13.6 3.8a1.3 1.3 0 011.8 0l.8.8a1.3 1.3 0 010 1.8L7.4 15.2zM12 5.4l2.6 2.6" />,
  split: <path d="M3 8h5v4.5H3zM12 8h5v4.5h-5zM10 4.5v1.8M10 9.3v1.8M10 14v1.8" />,
  list: <path d="M7 5.5h10M7 10h10M7 14.5h10M3.5 5.5h.01M3.5 10h.01M3.5 14.5h.01" />,
} satisfies Record<string, ReactNode>;

export type PlanIconName = keyof typeof PATHS;

export function PlanIcon({ name, size = 18 }: { name: PlanIconName; size?: number }) {
  return (
    <svg className="st-icon" width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}
