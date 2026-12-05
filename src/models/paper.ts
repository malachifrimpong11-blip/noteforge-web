import type { PaperSpec } from './types';

/** Portrait sizes in PDF points (1/72 inch). */
const PORTRAIT_SIZES = {
  a4: { width: 595.28, height: 841.89 },
  letter: { width: 612, height: 792 },
} as const;

export function pageDimensions(paper: PaperSpec): { width: number; height: number } {
  const { width, height } = PORTRAIT_SIZES[paper.size];
  return paper.orientation === 'portrait' ? { width, height } : { width: height, height: width };
}

export const DEFAULT_PAPER: PaperSpec = { size: 'letter', orientation: 'portrait' };
