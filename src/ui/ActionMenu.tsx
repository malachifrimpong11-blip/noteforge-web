import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon, type IconName } from './Icon';

export interface MenuAction {
  label: string;
  icon: IconName;
  onSelect: () => void;
  danger?: boolean;
}

interface ActionMenuProps {
  /** Element the menu is anchored to (usually the "more" button). */
  anchor: HTMLElement;
  actions: MenuAction[];
  onClose: () => void;
  label: string;
}

/** Popover menu with large rows, positioned below (or above) its anchor and kept on screen. */
export function ActionMenu({ anchor, actions, onClose, label }: ActionMenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    const a = anchor.getBoundingClientRect();
    const menu = ref.current?.getBoundingClientRect();
    const w = menu?.width ?? 220;
    const h = menu?.height ?? actions.length * 48;
    const margin = 8;
    let top = a.bottom + 6;
    if (top + h > window.innerHeight - margin) top = Math.max(margin, a.top - h - 6);
    const left = Math.min(Math.max(margin, a.right - w), window.innerWidth - w - margin);
    setPos({ top, left });
  }, [anchor, actions.length]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    ref.current?.querySelector<HTMLElement>('button')?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return createPortal(
    <div className="menu-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={ref}
        className="menu"
        role="menu"
        aria-label={label}
        style={pos ? { top: pos.top, left: pos.left } : { visibility: 'hidden' }}
      >
        {actions.map((a) => (
          <button
            key={a.label}
            type="button"
            role="menuitem"
            className={a.danger ? 'menu__item menu__item--danger' : 'menu__item'}
            onClick={() => {
              onClose();
              a.onSelect();
            }}
          >
            <Icon name={a.icon} size={20} />
            {a.label}
          </button>
        ))}
      </div>
    </div>,
    document.body,
  );
}
