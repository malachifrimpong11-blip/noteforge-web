import type { SelectionInfo } from '../canvas/InkEngine';
import { Icon } from '../../ui/Icon';

interface SelectionBarProps {
  selection: SelectionInfo;
  colors: string[];
  hostSize: { width: number; height: number };
  onRecolor: (color: string) => void;
  onDelete: () => void;
  onDone: () => void;
  /** Present when the selection was written during a recording. */
  onPlay?: (() => void) | undefined;
}

const BAR_HEIGHT = 52;
const BAR_WIDTH = 400;

/** Floating actions above (or below) the lasso selection. */
export function SelectionBar({ selection, colors, hostSize, onRecolor, onDelete, onDone, onPlay }: SelectionBarProps) {
  const r = selection.screenRect;
  const above = r.y - 16 - BAR_HEIGHT;
  const top = above >= 8 ? above : Math.min(hostSize.height - BAR_HEIGHT - 8, r.y + r.height + 16);
  const left = Math.max(8, Math.min(hostSize.width - BAR_WIDTH - 8, r.x + r.width / 2 - BAR_WIDTH / 2));

  return (
    <div className="selection-bar" role="toolbar" aria-label="Selection" style={{ top, left }}>
      <span className="selection-bar__count">{selection.count} selected</span>
      {onPlay && (
        <button type="button" className="icon-btn" aria-label="Play audio from here" title="Play from here" onClick={onPlay}>
          <Icon name="play" size={20} />
        </button>
      )}
      {colors.slice(0, 5).map((c) => (
        <button
          key={c}
          type="button"
          className="color-btn color-btn--small"
          style={{ ['--swatch' as string]: c }}
          aria-label={`Recolour to ${c}`}
          onClick={() => onRecolor(c)}
        />
      ))}
      <button type="button" className="icon-btn" aria-label="Delete selection" onClick={onDelete}>
        <Icon name="trash" size={20} />
      </button>
      <button type="button" className="icon-btn" aria-label="Done" onClick={onDone}>
        <Icon name="check" size={20} />
      </button>
    </div>
  );
}
