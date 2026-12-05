/**
 * Decides what each new pointer does. Kept pure so the stylus/palm rules are
 * unit-testable without a DOM.
 *
 *  - Pen (Apple Pencil) always uses the current tool.
 *  - Mouse: left button uses the tool; middle/right button pans.
 *  - Touch: ignored while the pen is down or was just lifted (palm rejection).
 *    In pen-only mode fingers navigate (1 finger pans, 2 pinch-zoom). In finger
 *    draw mode one finger uses the tool, and a second finger turns the gesture
 *    into navigation.
 */
export type PointerRole = 'tool' | 'navigate' | 'ignore';

export interface PolicyInput {
  pointerType: string;
  /** MouseEvent.button of the pointerdown. */
  button: number;
  penOnly: boolean;
  /** A pen is touching the screen right now. */
  penDown: boolean;
  /** Milliseconds since the pen last lifted (Infinity if never). */
  msSincePenUp: number;
  /** Other touch pointers already down. */
  otherTouches: number;
}

/** Palms often land or linger just after the pencil lifts; ignore new touches for this long. */
export const PALM_GRACE_MS = 400;

export function pointerRole(i: PolicyInput): PointerRole {
  switch (i.pointerType) {
    case 'pen':
      return 'tool';
    case 'mouse':
      return i.button === 0 ? 'tool' : 'navigate';
    case 'touch':
      if (i.penDown || i.msSincePenUp < PALM_GRACE_MS) return 'ignore';
      if (i.penOnly || i.otherTouches > 0) return 'navigate';
      return 'tool';
    default:
      return 'ignore';
  }
}

/** Multi-finger tap shortcuts: two-finger tap = undo, three-finger tap = redo. */
export const TAP_MAX_MS = 300;
export const TAP_MAX_MOVE_PX = 12;

export function tapShortcut(fingers: number, durationMs: number, maxMovePx: number): 'undo' | 'redo' | null {
  if (durationMs > TAP_MAX_MS || maxMovePx > TAP_MAX_MOVE_PX) return null;
  if (fingers === 2) return 'undo';
  if (fingers === 3) return 'redo';
  return null;
}
