/**
 * PDF page geometry, matching pdf.js's PageViewport at scale 1.
 *
 * NoteForge pages use "view space": the page as displayed (after /Rotate),
 * origin top-left, y down, in points. PDF content lives in "user space": y up,
 * unrotated, with the visible area given by the crop box. Imported ink is
 * stored in view space, so export needs the view -> user transform for each
 * page, including rotated pages and crop boxes that don't start at (0, 0).
 */

/** Affine matrix [a, b, c, d, e, f]: x' = a*x + c*y + e, y' = b*x + d*y + f. */
export type Matrix = [number, number, number, number, number, number];

/** pdf.js-compatible user -> view transform for a crop box [x1, y1, x2, y2] and rotation. */
export function viewportTransform(viewBox: [number, number, number, number], rotation: number): Matrix {
  const [x1, y1, x2, y2] = viewBox;
  const rot = (((rotation % 360) + 360) % 360) as 0 | 90 | 180 | 270;
  const centerX = (x1 + x2) / 2;
  const centerY = (y1 + y2) / 2;
  let a: number;
  let b: number;
  let c: number;
  let d: number;
  switch (rot) {
    case 180:
      [a, b, c, d] = [-1, 0, 0, 1];
      break;
    case 90:
      [a, b, c, d] = [0, 1, 1, 0];
      break;
    case 270:
      [a, b, c, d] = [0, -1, -1, 0];
      break;
    default:
      [a, b, c, d] = [1, 0, 0, -1];
  }
  let offsetX: number;
  let offsetY: number;
  if (a === 0) {
    offsetX = Math.abs(centerY - y1);
    offsetY = Math.abs(centerX - x1);
  } else {
    offsetX = Math.abs(centerX - x1);
    offsetY = Math.abs(centerY - y1);
  }
  return [a, b, c, d, offsetX - a * centerX - c * centerY, offsetY - b * centerX - d * centerY];
}

/** Displayed size of a page (rotation swaps width and height). */
export function viewSize(viewBox: [number, number, number, number], rotation: number): { width: number; height: number } {
  const w = Math.abs(viewBox[2] - viewBox[0]);
  const h = Math.abs(viewBox[3] - viewBox[1]);
  const rot = ((rotation % 360) + 360) % 360;
  return rot === 90 || rot === 270 ? { width: h, height: w } : { width: w, height: h };
}

export function invert(m: Matrix): Matrix {
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c;
  if (det === 0) throw new Error('Matrix is not invertible');
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

export function apply(m: Matrix, x: number, y: number): { x: number; y: number } {
  return { x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] };
}

/** View space -> PDF user space for a page; what export uses to place ink. */
export function viewToUser(viewBox: [number, number, number, number], rotation: number): Matrix {
  return invert(viewportTransform(viewBox, rotation));
}
