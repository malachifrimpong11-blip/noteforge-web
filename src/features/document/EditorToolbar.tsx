import type { AppSettings, LayoutMode } from '../../models/types';
import type { EngineState, EraserMode, ToolKind } from '../canvas/InkEngine';
import type { RecordStatus } from '../audio/useAudioSession';
import { Icon } from '../../ui/Icon';
import { ERASER_SIZES, HIGHLIGHTER_COLORS, isInkTool, SIZE_OPTIONS, TOOL_ICONS, TOOL_LABELS } from './tools';

interface TopBarProps {
  title: string;
  engine: EngineState | null;
  layout: LayoutMode;
  penOnly: boolean;
  pagesOpen: boolean;
  onBack: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onToggleLayout: () => void;
  onTogglePenOnly: () => void;
  onZoom: (factor: number) => void;
  onFit: () => void;
  onTogglePages: () => void;
  recordStatus: RecordStatus;
  clipCount: number;
  recordingsOpen: boolean;
  onRecord: () => void;
  onToggleRecordings: () => void;
  onExport: (anchor: HTMLElement) => void;
  /** Opens the Add menu (note page, PDF or image). */
  onAdd: (anchor: HTMLElement) => void;
}

export function EditorTopBar(p: TopBarProps) {
  const e = p.engine;
  const zoomPct = e ? Math.round((e.zoom / e.fitZoom) * 100) : 100;
  return (
    <header className="toolbar editor-top">
      <button type="button" className="icon-btn" aria-label="Back to library" onClick={p.onBack}>
        <Icon name="back" />
      </button>
      <div className="toolbar__title">
        <h1>{p.title}</h1>
      </div>
      <div className="editor-top__group">
        {p.recordStatus === 'idle' && (
          <button type="button" className="icon-btn record-btn" aria-label="Record audio" title="Record audio" onClick={p.onRecord}>
            <Icon name="mic" />
          </button>
        )}
        {p.clipCount > 0 && (
          <button
            type="button"
            className={p.recordingsOpen ? 'icon-btn icon-btn--on badge-host' : 'icon-btn badge-host'}
            aria-label={`Recordings (${p.clipCount})`}
            aria-pressed={p.recordingsOpen}
            title="Recordings"
            onClick={p.onToggleRecordings}
          >
            <Icon name="headphones" />
            <span className="badge">{p.clipCount}</span>
          </button>
        )}
      </div>
      <div className="editor-top__group">
        <button type="button" className="icon-btn" aria-label="Undo" disabled={!e?.canUndo} onClick={p.onUndo}>
          <Icon name="undo" />
        </button>
        <button type="button" className="icon-btn" aria-label="Redo" disabled={!e?.canRedo} onClick={p.onRedo}>
          <Icon name="redo" />
        </button>
      </div>
      <div className="editor-top__group editor-top__zoom">
        <button type="button" className="icon-btn" aria-label="Zoom out" onClick={() => p.onZoom(1 / 1.25)}>
          <Icon name="zoom-out" />
        </button>
        <button type="button" className="zoom-label" aria-label="Fit to screen" onClick={p.onFit}>
          {zoomPct}%
        </button>
        <button type="button" className="icon-btn" aria-label="Zoom in" onClick={() => p.onZoom(1.25)}>
          <Icon name="zoom-in" />
        </button>
      </div>
      <div className="editor-top__group">
        <button
          type="button"
          className={p.penOnly ? 'icon-btn' : 'icon-btn icon-btn--on'}
          aria-label={p.penOnly ? 'Pen only: fingers scroll. Tap to draw with fingers' : 'Finger drawing on. Tap for pen only'}
          aria-pressed={!p.penOnly}
          title={p.penOnly ? 'Pen only' : 'Finger drawing'}
          onClick={p.onTogglePenOnly}
        >
          <Icon name="hand" />
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label={p.layout === 'paged' ? 'Switch to continuous scrolling' : 'Switch to paged view'}
          title={p.layout === 'paged' ? 'Paged' : 'Continuous'}
          onClick={p.onToggleLayout}
        >
          <Icon name={p.layout === 'paged' ? 'layout-paged' : 'layout-scroll'} />
        </button>
        <button type="button" className="icon-btn" aria-label="Add page or file" title="Add" onClick={(e) => p.onAdd(e.currentTarget)}>
          <Icon name="plus" />
        </button>
        <button type="button" className="icon-btn" aria-label="Export" title="Export" onClick={(e) => p.onExport(e.currentTarget)}>
          <Icon name="export" />
        </button>
        <button
          type="button"
          className={p.pagesOpen ? 'icon-btn icon-btn--on' : 'icon-btn'}
          aria-label="Pages"
          aria-pressed={p.pagesOpen}
          onClick={p.onTogglePages}
        >
          <Icon name="pages" />
        </button>
      </div>
    </header>
  );
}

interface ToolBarProps {
  tool: ToolKind;
  settings: AppSettings;
  eraserMode: EraserMode;
  eraserSize: number;
  onTool: (tool: ToolKind) => void;
  onColor: (color: string) => void;
  onWidth: (width: number) => void;
  onEraserMode: (mode: EraserMode) => void;
  onEraserSize: (size: number) => void;
  /** "Tap ink to jump" is active, so taps seek audio instead of using the tool. */
  seeking?: boolean;
}

export function EditorToolBar(p: ToolBarProps) {
  const tools: ToolKind[] = ['pen', 'monoline', 'highlighter', 'eraser', 'lasso'];
  const preset = isInkTool(p.tool) ? p.settings.toolPresets[p.tool] : null;
  const colors = p.tool === 'highlighter' ? HIGHLIGHTER_COLORS : p.settings.colorPresets;

  return (
    <div className="editor-tools" role="toolbar" aria-label="Drawing tools">
      <div className="editor-tools__group" role="radiogroup" aria-label="Tool">
        {tools.map((t) => (
          <button
            key={t}
            type="button"
            role="radio"
            aria-checked={p.tool === t}
            aria-label={TOOL_LABELS[t]}
            title={TOOL_LABELS[t]}
            className={p.tool === t && !p.seeking ? 'tool-btn tool-btn--active' : 'tool-btn'}
            onClick={() => p.onTool(t)}
          >
            <Icon name={TOOL_ICONS[t]} />
            {isInkTool(t) && (
              <span className="tool-btn__ink" style={{ background: p.settings.toolPresets[t].color }} />
            )}
          </button>
        ))}
      </div>

      {preset && (
        <>
          <span className="editor-tools__divider" />
          <div className="editor-tools__group" role="radiogroup" aria-label="Colour">
            {colors.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={preset.color === c}
                aria-label={`Colour ${c}`}
                className={preset.color === c ? 'color-btn color-btn--active' : 'color-btn'}
                style={{ ['--swatch' as string]: c }}
                onClick={() => p.onColor(c)}
              />
            ))}
            <label className="color-btn color-btn--custom" title="Custom colour">
              <input
                type="color"
                aria-label="Custom colour"
                value={preset.color}
                onChange={(e) => p.onColor(e.target.value)}
              />
            </label>
          </div>
          <span className="editor-tools__divider" />
          <div className="editor-tools__group" role="radiogroup" aria-label="Size">
            {SIZE_OPTIONS[p.tool as keyof typeof SIZE_OPTIONS].map((w, i) => (
              <button
                key={w}
                type="button"
                role="radio"
                aria-checked={Math.abs(preset.width - w) < 0.01}
                aria-label={['Fine', 'Medium', 'Thick'][i]}
                className={Math.abs(preset.width - w) < 0.01 ? 'size-btn size-btn--active' : 'size-btn'}
                onClick={() => p.onWidth(w)}
              >
                <span
                  className="size-btn__dot"
                  style={{ width: 4 + i * 5, height: 4 + i * 5, background: preset.color }}
                />
              </button>
            ))}
          </div>
        </>
      )}

      {p.tool === 'eraser' && (
        <>
          <span className="editor-tools__divider" />
          <div className="segmented segmented--compact" role="radiogroup" aria-label="Eraser mode">
            {(['stroke', 'pixel'] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={p.eraserMode === m}
                className={p.eraserMode === m ? 'segmented__opt segmented__opt--active' : 'segmented__opt'}
                onClick={() => p.onEraserMode(m)}
              >
                {m === 'stroke' ? 'Whole stroke' : 'Partial'}
              </button>
            ))}
          </div>
          <div className="editor-tools__group" role="radiogroup" aria-label="Eraser size">
            {ERASER_SIZES.map((s, i) => (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={p.eraserSize === s}
                aria-label={['Small', 'Medium', 'Large'][i]}
                className={p.eraserSize === s ? 'size-btn size-btn--active' : 'size-btn'}
                onClick={() => p.onEraserSize(s)}
              >
                <span className="size-btn__ring" style={{ width: 6 + i * 6, height: 6 + i * 6 }} />
              </button>
            ))}
          </div>
        </>
      )}

      {p.tool === 'lasso' && !p.seeking && <span className="editor-tools__hint">Circle ink to select it</span>}
      {p.seeking && (
        <span className="editor-tools__hint editor-tools__hint--seek">
          Tap ink to hear what was said when it was written. Pick a tool to write.
        </span>
      )}
    </div>
  );
}
