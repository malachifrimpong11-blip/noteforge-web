import { useEffect, useRef, useState } from 'react';
import type { Id, Page, PageTemplate, Section, Stroke } from '../../models/types';
import { renderThumbnail, type BackgroundProvider } from '../canvas/renderer';
import { ActionMenu, type MenuAction } from '../../ui/ActionMenu';
import { Icon } from '../../ui/Icon';

export interface PageActions {
  onSelect: (index: number) => void;
  /** Adds a page after the given one, or at the end when omitted. */
  onAdd: (afterPageId?: Id) => void;
  /** Opens the file picker to insert a PDF or image after a page. */
  onInsertFile?: (afterPageId?: Id) => void;
  onDuplicate: (pageId: Id) => void;
  onDelete: (page: Page) => void;
  onMove: (pageId: Id, toIndex: number) => void;
  onTemplate: (pageId: Id, template: PageTemplate) => void;
  /** Moves a page into another section of a divided notebook. */
  onMoveToSection?: (pageId: Id, sectionId: Id) => void;
}

interface PageStripProps extends PageActions {
  pages: Page[];
  currentIndex: number;
  /** Bumped per page whenever its ink changes, to refresh thumbnails. */
  versions: ReadonlyMap<Id, number>;
  getStrokes: (pageId: Id) => readonly Stroke[];
  /** PDF page bitmaps, and a counter that changes when new ones arrive. */
  background?: BackgroundProvider | undefined;
  backgroundVersion?: number;
  /** The notebook's sections, when it's divided; `pages` are the active section's. */
  sections?: Section[];
  activeSectionId?: Id | null;
  /** Pages in the whole notebook (a notebook keeps at least one). Defaults to `pages.length`. */
  totalPageCount?: number;
}

const THUMB_WIDTH = 76;

export function PageStrip(p: PageStripProps) {
  const [menu, setMenu] = useState<{ page: Page; index: number; anchor: HTMLElement } | null>(null);
  const listRef = useRef<HTMLOListElement>(null);

  // Keep the current page's thumbnail in view.
  useEffect(() => {
    const el = listRef.current?.children[p.currentIndex] as HTMLElement | undefined;
    el?.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
  }, [p.currentIndex]);

  const actions = (page: Page, index: number): MenuAction[] => {
    const list: MenuAction[] = [
      { label: 'Add note page after', icon: 'plus', onSelect: () => p.onAdd(page.id) },
      ...(p.onInsertFile
        ? [{ label: 'Insert PDF or image after', icon: 'import' as const, onSelect: () => p.onInsertFile?.(page.id) }]
        : []),
      { label: 'Duplicate', icon: 'copy', onSelect: () => p.onDuplicate(page.id) },
    ];
    if (index > 0) list.push({ label: 'Move earlier', icon: 'back', onSelect: () => p.onMove(page.id, index - 1) });
    if (index < p.pages.length - 1) {
      list.push({ label: 'Move later', icon: 'chevron', onSelect: () => p.onMove(page.id, index + 1) });
    }
    if (page.background.kind === 'template') {
      const current = page.background.template;
      const templates: [PageTemplate, string][] = [
        ['blank', 'Blank paper'],
        ['lined', 'Lined paper'],
        ['grid', 'Grid paper'],
        ['dot-grid', 'Dot grid paper'],
      ];
      for (const [t, label] of templates) {
        if (t !== current) list.push({ label, icon: 'layout-paged', onSelect: () => p.onTemplate(page.id, t) });
      }
    }
    if (p.onMoveToSection) {
      for (const section of p.sections ?? []) {
        if (section.id === p.activeSectionId) continue;
        list.push({ label: `Move to “${section.name}”`, icon: 'move', onSelect: () => p.onMoveToSection?.(page.id, section.id) });
      }
    }
    if ((p.totalPageCount ?? p.pages.length) > 1) {
      list.push({ label: 'Delete page', icon: 'trash', danger: true, onSelect: () => p.onDelete(page) });
    }
    return list;
  };

  return (
    <nav className="page-strip" aria-label="Pages">
      <ol className="page-strip__list" ref={listRef}>
        {p.pages.map((page, i) => (
          <li key={page.id} className="page-strip__item">
            <button
              type="button"
              className={i === p.currentIndex ? 'thumb thumb--current' : 'thumb'}
              aria-label={`Page ${i + 1}`}
              aria-current={i === p.currentIndex ? 'page' : undefined}
              onClick={() => p.onSelect(i)}
            >
              <Thumbnail
                page={page}
                version={(p.versions.get(page.id) ?? 0) + (p.backgroundVersion ?? 0)}
                getStrokes={p.getStrokes}
                background={p.background}
              />
            </button>
            <div className="thumb__footer">
              <span className="thumb__num">{i + 1}</span>
              <button
                type="button"
                className="icon-btn icon-btn--small"
                aria-label={`Actions for page ${i + 1}`}
                onClick={(e) => setMenu({ page, index: i, anchor: e.currentTarget })}
              >
                <Icon name="more" size={18} />
              </button>
            </div>
          </li>
        ))}
        <li className="page-strip__item">
          <button
            type="button"
            className="thumb thumb--add"
            aria-label="Add page at end"
            onClick={() => p.onAdd()}
          >
            <Icon name="plus" size={28} />
          </button>
        </li>
      </ol>
      {menu && (
        <ActionMenu
          anchor={menu.anchor}
          label={`Actions for page ${menu.index + 1}`}
          actions={actions(menu.page, menu.index)}
          onClose={() => setMenu(null)}
        />
      )}
    </nav>
  );
}

function Thumbnail({
  page,
  version,
  getStrokes,
  background,
}: {
  page: Page;
  version: number;
  getStrokes: (pageId: Id) => readonly Stroke[];
  background?: BackgroundProvider | undefined;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    // Debounced so a flurry of strokes re-renders the thumbnail once.
    const id = window.setTimeout(() => {
      if (ref.current) {
        renderThumbnail(ref.current, page, getStrokes(page.id), THUMB_WIDTH, window.devicePixelRatio || 1, background);
      }
    }, 250);
    return () => window.clearTimeout(id);
  }, [page, version, getStrokes, background]);
  return (
    <canvas
      ref={ref}
      className="thumb__canvas"
      style={{ width: THUMB_WIDTH, height: (THUMB_WIDTH * page.height) / page.width }}
    />
  );
}
