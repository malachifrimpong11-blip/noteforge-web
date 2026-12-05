import { useMemo, useState } from 'react';
import type { Folder, Id } from '../../models/types';
import { Icon } from '../../ui/Icon';
import { Modal } from '../../ui/Modal';
import { moveTargets } from './selectors';

interface MoveDialogProps {
  itemName: string;
  folders: Folder[];
  currentFolderId: Id | null;
  /** Set when moving a folder, so it and its subfolders are not offered as targets. */
  movingFolderId?: Id;
  onMove: (folderId: Id | null) => void;
  onClose: () => void;
}

export function MoveDialog({ itemName, folders, currentFolderId, movingFolderId, onMove, onClose }: MoveDialogProps) {
  const targets = useMemo(() => moveTargets(folders, movingFolderId), [folders, movingFolderId]);
  const [selected, setSelected] = useState<Id | null>(currentFolderId);

  const option = (id: Id | null, name: string, depth: number, color?: string) => (
    <li key={id ?? 'root'}>
      <button
        type="button"
        className={selected === id ? 'move-opt move-opt--active' : 'move-opt'}
        style={{ paddingLeft: 12 + depth * 20 }}
        aria-pressed={selected === id}
        onClick={() => setSelected(id)}
      >
        <span style={{ color }}>
          <Icon name={id === null ? 'library' : 'folder'} size={20} />
        </span>
        <span className="move-opt__label">{name}</span>
        {id === currentFolderId && <span className="move-opt__hint">Current</span>}
      </button>
    </li>
  );

  return (
    <Modal
      title={`Move “${itemName}”`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn"
            disabled={selected === currentFolderId}
            onClick={() => onMove(selected)}
          >
            Move here
          </button>
        </>
      }
    >
      <ul className="move-list">
        {option(null, 'Library (top level)', 0)}
        {targets.map((t) => option(t.folder.id, t.folder.name, t.depth + 1, t.folder.color))}
      </ul>
    </Modal>
  );
}
