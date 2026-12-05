import type { PageTemplate } from '../../models/types';

/** Paper template geometry in page points. Pure, so it is shared by the canvas and thumbnails. */
export const LINE_SPACING = 24;
export const LINED_TOP = 72;
export const MARGIN_X = 64;
export const GRID_SPACING = 18;

export interface TemplateGeometry {
  /** Light rule lines as [x1, y1, x2, y2]. */
  lines: [number, number, number, number][];
  /** Accent lines (the lined template's margin). */
  accentLines: [number, number, number, number][];
  dots: { x: number; y: number }[];
}

export function templateGeometry(template: PageTemplate, width: number, height: number): TemplateGeometry {
  const g: TemplateGeometry = { lines: [], accentLines: [], dots: [] };
  switch (template) {
    case 'blank':
      break;
    case 'lined':
      for (let y = LINED_TOP; y < height - LINE_SPACING / 2; y += LINE_SPACING) g.lines.push([0, y, width, y]);
      g.accentLines.push([MARGIN_X, 0, MARGIN_X, height]);
      break;
    case 'grid': {
      const ox = (width % GRID_SPACING) / 2;
      const oy = (height % GRID_SPACING) / 2;
      for (let x = ox; x <= width; x += GRID_SPACING) g.lines.push([x, 0, x, height]);
      for (let y = oy; y <= height; y += GRID_SPACING) g.lines.push([0, y, width, y]);
      break;
    }
    case 'dot-grid': {
      const ox = (width % GRID_SPACING) / 2 || GRID_SPACING / 2;
      const oy = (height % GRID_SPACING) / 2 || GRID_SPACING / 2;
      for (let y = oy; y < height; y += GRID_SPACING) {
        for (let x = ox; x < width; x += GRID_SPACING) g.dots.push({ x, y });
      }
      break;
    }
  }
  return g;
}

export const TEMPLATE_STYLE = {
  line: { color: '#c9d4ec', width: 0.6 },
  grid: { color: '#dfe4ee', width: 0.5 },
  accent: { color: '#f0b4b4', width: 0.8 },
  dot: { color: '#aab2c3', radius: 0.9 },
} as const;
