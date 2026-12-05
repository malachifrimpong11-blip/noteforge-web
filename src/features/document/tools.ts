import type { InkTool } from '../../models/types';
import type { ToolKind } from '../canvas/InkEngine';

/** Width presets in points, per ink tool (small, medium, large). */
export const SIZE_OPTIONS: Record<InkTool, number[]> = {
  pen: [1.2, 2.2, 3.6],
  monoline: [1.5, 3, 5],
  highlighter: [8, 14, 22],
};

/** Eraser radius presets in screen pixels. */
export const ERASER_SIZES = [6, 12, 24];

export const HIGHLIGHTER_COLORS = ['#ffd60a', '#7ee081', '#ff8fab', '#7cc4ff', '#ffa94d'];

export const TOOL_LABELS: Record<ToolKind, string> = {
  pen: 'Pen',
  monoline: 'Marker',
  highlighter: 'Highlighter',
  eraser: 'Eraser',
  lasso: 'Lasso',
  seek: 'Tap ink to play',
};

export const TOOL_ICONS = {
  pen: 'pen',
  monoline: 'marker',
  highlighter: 'highlighter',
  eraser: 'eraser',
  lasso: 'lasso',
  seek: 'play',
} as const;

/** Keyboard shortcuts for tools (iPad Magic Keyboard / desktop). */
export const TOOL_KEYS: Record<string, ToolKind> = {
  p: 'pen',
  m: 'monoline',
  h: 'highlighter',
  e: 'eraser',
  l: 'lasso',
};

export function isInkTool(tool: ToolKind): tool is InkTool {
  return tool === 'pen' || tool === 'monoline' || tool === 'highlighter';
}
