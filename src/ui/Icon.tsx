/** Small inline SVG icon set (24px grid, stroke-based) so the app needs no icon font offline. */
const PATHS = {
  sidebar: 'M4 5h16v14H4z M9 5v14',
  plus: 'M12 5v14 M5 12h14',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  notebook: 'M6 3h11a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6z M6 3v18 M10 8h5',
  pdf: 'M7 3h7l5 5v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z M14 3v5h5',
  grid: 'M4 4h7v7H4z M13 4h7v7h-7z M4 13h7v7H4z M13 13h7v7h-7z',
  list: 'M8 6h12 M8 12h12 M8 18h12 M4 6h.01 M4 12h.01 M4 18h.01',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M12 7v5l3 2',
  tag: 'M3 12V4h8l10 10-8 8z M7.5 8.5h.01',
  more: 'M5 12h.01 M12 12h.01 M19 12h.01',
  back: 'M15 18l-6-6 6-6',
  chevron: 'M9 18l6-6-6-6',
  trash: 'M4 7h16 M10 11v6 M14 11v6 M6 7l1 13h10l1-13 M9 7V4h6v3',
  copy: 'M9 9h11v11H9z M5 15H4V4h11v1',
  move: 'M5 12h14 M15 8l4 4-4 4 M3 7a2 2 0 0 1 2-2h4l2 2',
  edit: 'M4 20h4L19 9l-4-4L4 16z M13 7l4 4',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z M21 21l-5-5',
  close: 'M6 6l12 12 M18 6L6 18',
  library: 'M4 19V5 M9 19V5 M14 19l-1-14 M18 19l2-14',
  open: 'M14 4h6v6 M20 4l-9 9 M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  pen: 'M15 4l5 5L9 20H4v-5z M13 6l5 5',
  marker: 'M9 15l-3 6h6l1-3 M9 15l7-11 4 3-7 11z',
  highlighter: 'M5 20h6 M8 17l-2 3 M8 17l2-6 7-7 3 3-7 7z',
  eraser: 'M7 20h13 M4 16l9-11 7 6-8 9H8z M9 9l6 6',
  lasso: 'M12 15c4.4 0 8-2.2 8-5s-3.6-5-8-5-8 2.2-8 5c0 1.5 1 2.8 2.6 3.7 M7 14c-1 1-1 3 1 4s3 2 2 3',
  undo: 'M9 14L4 9l5-5 M4 9h11a5 5 0 0 1 0 10h-3',
  redo: 'M15 14l5-5-5-5 M20 9H9a5 5 0 0 0 0 10h3',
  pages: 'M8 4h11v14H8z M5 7v13h11',
  'zoom-in': 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z M21 21l-5-5 M11 8v6 M8 11h6',
  'zoom-out': 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z M21 21l-5-5 M8 11h6',
  hand: 'M8 13V5.5a1.5 1.5 0 0 1 3 0V11 M11 10V4.5a1.5 1.5 0 0 1 3 0V11 M14 10.5V6a1.5 1.5 0 0 1 3 0v8a6 6 0 0 1-6 6h-1a5 5 0 0 1-4-2l-3-4a1.5 1.5 0 0 1 2.3-2L8 14',
  'layout-paged': 'M6 3h12v18H6z M9 8h6 M9 12h6',
  'layout-scroll': 'M6 2v8h12V2 M6 22v-8h12v8 M12 11v2',
  fit: 'M4 9V4h5 M15 4h5v5 M20 15v5h-5 M9 20H4v-5',
  check: 'M5 12l5 5L20 7',
  mic: 'M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3z M5 11a7 7 0 0 0 14 0 M12 18v3',
  play: 'M7 4l13 8-13 8z',
  pause: 'M7 4h3v16H7z M14 4h3v16h-3z',
  stop: 'M6 6h12v12H6z',
  headphones: 'M4 15v-3a8 8 0 0 1 16 0v3 M4 15h3v5H5a1 1 0 0 1-1-1z M20 15h-3v5h2a1 1 0 0 0 1-1z',
  'skip-back': 'M11 17l-5-5 5-5 M18 17l-5-5 5-5',
  'skip-forward': 'M13 17l5-5-5-5 M6 17l5-5-5-5',
  export: 'M12 15V3 M7 8l5-5 5 5 M5 14v5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-5',
  import: 'M12 3v12 M7 10l5 5 5-5 M5 14v5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-5',
  upload: 'M12 15V3 M7 8l5-5 5 5 M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
  image: 'M4 5h16v14H4z M4 15l4-4 4 4 3-3 5 5 M15.5 9.5h.01',
  files: 'M9 3h7l4 4v11a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z M16 3v4h4 M5 7v13a1 1 0 0 0 1 1h9',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 22, label }: { name: IconName; size?: number; label?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
