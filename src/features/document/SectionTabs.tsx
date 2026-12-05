import { useState } from 'react';
import { COVER_COLORS } from '../../models/defaults';
import type { Id, Section } from '../../models/types';
import { ActionMenu, type MenuAction } from '../../ui/ActionMenu';
import { Icon } from '../../ui/Icon';
import { Modal } from '../../ui/Modal';
import { useLongPress } from '../../ui/useLongPress';

interface SectionTabsProps {
  sections: Section[];
  activeId: Id | null;
  /** Page count per section, shown on each tab. */
  counts: ReadonlyMap<Id, number>;
  onSelect: (id: Id) => void;
  onNew: () => void;
  onEdit: (section: Section) => void;
  onMove: (section: Section, toIndex: number) => void;
  onDelete: (section: Section) => void;
}

/** Binder-style divider tabs across the top of a divided notebook. */
export function SectionTabs(p: SectionTabsProps) {
  const [menu, setMenu] = useState<{ section: Section; index: number; anchor: HTMLElement } | null>(null);

  const actions = (section: Section, index: number): MenuAction[] => {
    const list: MenuAction[] = [{ label: 'Rename or recolour…', icon: 'edit', onSelect: () => p.onEdit(section) }];
    if (index > 0) list.push({ label: 'Move left', icon: 'back', onSelect: () => p.onMove(section, index - 1) });
    if (index < p.sections.length - 1) list.push({ label: 'Move right', icon: 'chevron', onSelect: () => p.onMove(section, index + 1) });
    if (p.sections.length > 1) list.push({ label: 'Delete section', icon: 'trash', danger: true, onSelect: () => p.onDelete(section) });
    return list;
  };

  return (
    <nav className="section-tabs" aria-label="Sections">
      <ul className="section-tabs__list" role="tablist">
        {p.sections.map((s, i) => (
          <SectionTab
            key={s.id}
            section={s}
            active={s.id === p.activeId}
            count={p.counts.get(s.id) ?? 0}
            onSelect={() => p.onSelect(s.id)}
            onMenu={(anchor) => setMenu({ section: s, index: i, anchor })}
          />
        ))}
      </ul>
      <button type="button" className="section-tabs__add" aria-label="New section" onClick={p.onNew}>
        <Icon name="plus" size={18} />
        <span>Section</span>
      </button>
      {menu && (
        <ActionMenu
          anchor={menu.anchor}
          label={`Actions for section ${menu.section.name}`}
          actions={actions(menu.section, menu.index)}
          onClose={() => setMenu(null)}
        />
      )}
    </nav>
  );
}

function SectionTab({
  section,
  active,
  count,
  onSelect,
  onMenu,
}: {
  section: Section;
  active: boolean;
  count: number;
  onSelect: () => void;
  onMenu: (anchor: HTMLElement) => void;
}) {
  const press = useLongPress<HTMLButtonElement>(onMenu);
  return (
    <li className={active ? 'section-tab section-tab--active' : 'section-tab'} style={{ ['--section' as string]: section.color }}>
      <button
        type="button"
        role="tab"
        aria-selected={active}
        className="section-tab__open"
        title={`${section.name} (${count} ${count === 1 ? 'page' : 'pages'})`}
        onClick={onSelect}
        {...press}
      >
        <span className="section-tab__dot" aria-hidden="true" />
        <span className="section-tab__name">{section.name}</span>
        <span className="section-tab__count">{count}</span>
      </button>
      {active && (
        <button
          type="button"
          className="icon-btn icon-btn--small section-tab__more"
          aria-label={`Actions for section ${section.name}`}
          onClick={(e) => onMenu(e.currentTarget)}
        >
          <Icon name="more" size={16} />
        </button>
      )}
    </li>
  );
}

interface SectionDialogProps {
  /** Editing an existing section, or creating a new one when omitted. */
  section?: Section;
  /** Shown when creating the first section, to explain what happens to existing pages. */
  note?: string;
  defaultColor?: string;
  onSave: (name: string, color: string) => void;
  onClose: () => void;
}

export function SectionDialog({ section, note, defaultColor, onSave, onClose }: SectionDialogProps) {
  const [name, setName] = useState(section?.name ?? '');
  const [color, setColor] = useState<string>(section?.color ?? defaultColor ?? COVER_COLORS[1]);
  const valid = name.trim().length > 0;
  return (
    <Modal
      title={section ? 'Edit section' : 'New section'}
      onClose={onClose}
      onSubmit={() => valid && onSave(name.trim(), color)}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn" disabled={!valid}>
            {section ? 'Save' : 'Create section'}
          </button>
        </>
      }
    >
      <label className="field">
        <span className="field__label">Name</span>
        <input
          className="input"
          value={name}
          placeholder="e.g. Lectures, Homework, Week 3"
          onChange={(e) => setName(e.target.value)}
          onFocus={(e) => e.target.select()}
          maxLength={80}
          data-autofocus
        />
      </label>
      <fieldset className="field">
        <legend className="field__label">Colour</legend>
        <div className="swatches">
          {COVER_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              className={c === color ? 'swatch-btn swatch-btn--active' : 'swatch-btn'}
              style={{ background: c }}
              aria-label={`Section colour ${c}`}
              aria-pressed={c === color}
              onClick={() => setColor(c)}
            />
          ))}
        </div>
      </fieldset>
      {note && <p className="modal__message">{note}</p>}
    </Modal>
  );
}
