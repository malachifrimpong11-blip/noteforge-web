import { useEffect, useMemo, useState } from 'react';
import { isStandalone } from '../../app/pwa';
import type { LibrarySection } from '../../app/router';
import { formatBytes, usageRatio, useStorageStatus } from '../../app/storageEstimate';
import { BackupSection } from '../backup/BackupSection';
import type { Folder, Id, NoteDocument } from '../../models/types';
import { Icon } from '../../ui/Icon';
import { buildFolderTree, folderPath, tagCounts, type FolderNode } from './selectors';

interface SidebarProps {
  section: LibrarySection;
  folders: Folder[];
  documents: NoteDocument[];
  onNavigate: (section: LibrarySection) => void;
  onNewFolder: () => void;
}

export function Sidebar({ section, folders, documents, onNavigate, onNewFolder }: SidebarProps) {
  const tree = useMemo(() => buildFolderTree(folders), [folders]);
  const tags = useMemo(() => tagCounts(documents), [documents]);
  const activeFolderId = section.kind === 'folder' ? section.folderId : null;
  const storage = useStorageStatus(documents.length + folders.length);
  const ratio = usageRatio(storage);
  const [expanded, setExpanded] = useState<Set<Id>>(new Set());

  // Keep the active folder visible by expanding its ancestors.
  useEffect(() => {
    if (activeFolderId === null) return;
    const ancestors = folderPath(folders, activeFolderId).slice(0, -1);
    if (ancestors.length === 0) return;
    setExpanded((prev) => {
      if (ancestors.every((f) => prev.has(f.id))) return prev;
      const next = new Set(prev);
      ancestors.forEach((f) => next.add(f.id));
      return next;
    });
  }, [activeFolderId, folders]);

  const toggle = (id: Id) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const isActive = (s: LibrarySection) => sameSection(s, section);

  const renderNode = (node: FolderNode) => {
    const open = expanded.has(node.folder.id);
    const s: LibrarySection = { kind: 'folder', folderId: node.folder.id };
    return (
      <li key={node.folder.id}>
        <div className="nav-row" style={{ paddingLeft: 8 + node.depth * 16 }}>
          {node.children.length > 0 ? (
            <button
              type="button"
              className={open ? 'nav-row__twisty nav-row__twisty--open' : 'nav-row__twisty'}
              aria-label={open ? `Collapse ${node.folder.name}` : `Expand ${node.folder.name}`}
              aria-expanded={open}
              onClick={() => toggle(node.folder.id)}
            >
              <Icon name="chevron" size={16} />
            </button>
          ) : (
            <span className="nav-row__twisty" />
          )}
          <button
            type="button"
            className={isActive(s) ? 'nav-item nav-item--active' : 'nav-item'}
            aria-current={isActive(s) ? 'page' : undefined}
            onClick={() => onNavigate(s)}
          >
            <span style={{ color: node.folder.color }}>
              <Icon name="folder" size={20} />
            </span>
            <span className="nav-item__label">{node.folder.name}</span>
          </button>
        </div>
        {open && node.children.length > 0 && <ul className="nav-list">{node.children.map(renderNode)}</ul>}
      </li>
    );
  };

  const home: LibrarySection = { kind: 'folder', folderId: null };
  const recents: LibrarySection = { kind: 'recents' };
  const files: LibrarySection = { kind: 'files' };
  const fileCount = documents.filter((d) => d.kind !== 'notebook').length;

  return (
    <nav className="sidebar" aria-label="Library navigation">
      <div className="sidebar__brand">NoteForge</div>
      <ul className="nav-list">
        <li>
          <button
            type="button"
            className={isActive(home) ? 'nav-item nav-item--active' : 'nav-item'}
            aria-current={isActive(home) ? 'page' : undefined}
            onClick={() => onNavigate(home)}
          >
            <Icon name="library" size={20} />
            <span className="nav-item__label">Library</span>
          </button>
        </li>
        <li>
          <button
            type="button"
            className={isActive(recents) ? 'nav-item nav-item--active' : 'nav-item'}
            aria-current={isActive(recents) ? 'page' : undefined}
            onClick={() => onNavigate(recents)}
          >
            <Icon name="clock" size={20} />
            <span className="nav-item__label">Recents</span>
          </button>
        </li>
        <li>
          <button
            type="button"
            className={isActive(files) ? 'nav-item nav-item--active' : 'nav-item'}
            aria-current={isActive(files) ? 'page' : undefined}
            onClick={() => onNavigate(files)}
          >
            <Icon name="files" size={20} />
            <span className="nav-item__label">Files</span>
            {fileCount > 0 && <span className="nav-item__count">{fileCount}</span>}
          </button>
        </li>
      </ul>

      <div className="sidebar__heading">
        <span>Folders</span>
        <button type="button" className="icon-btn icon-btn--small" aria-label="New folder" onClick={onNewFolder}>
          <Icon name="plus" size={18} />
        </button>
      </div>
      {tree.length === 0 ? (
        <p className="sidebar__empty">No folders yet</p>
      ) : (
        <ul className="nav-list">{tree.map(renderNode)}</ul>
      )}

      {tags.length > 0 && (
        <>
          <div className="sidebar__heading">
            <span>Tags</span>
          </div>
          <ul className="nav-list">
            {tags.map(({ tag, count }) => {
              const s: LibrarySection = { kind: 'tag', tag };
              return (
                <li key={tag}>
                  <button
                    type="button"
                    className={isActive(s) ? 'nav-item nav-item--active' : 'nav-item'}
                    aria-current={isActive(s) ? 'page' : undefined}
                    onClick={() => onNavigate(s)}
                  >
                    <Icon name="tag" size={18} />
                    <span className="nav-item__label">{tag}</span>
                    <span className="nav-item__count">{count}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}

      <div className="sidebar__heading">
        <span>Backup</span>
      </div>
      <BackupSection documentCount={documents.length} />

      {storage && (
        <div className="sidebar__storage">
          {ratio !== null && (
            <div className={ratio > 0.8 ? 'storage-bar storage-bar--warn' : 'storage-bar'} aria-hidden="true">
              <span style={{ width: `${Math.max(2, ratio * 100)}%` }} />
            </div>
          )}
          <p>
            {formatBytes(storage.usage)} used
            {storage.quota > 0 ? ` of ${formatBytes(storage.quota)}` : ''}
          </p>
          {ratio !== null && ratio > 0.8 && <p className="sidebar__warn">Storage is nearly full.</p>}
          {!storage.persisted && !isStandalone() && (
            <p className="sidebar__hint">
              Tip: add NoteForge to your Home Screen (Share › Add to Home Screen) so Safari keeps your notes safely.
            </p>
          )}
        </div>
      )}
    </nav>
  );
}

export function sameSection(a: LibrarySection, b: LibrarySection): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'folder' && b.kind === 'folder') return a.folderId === b.folderId;
  if (a.kind === 'tag' && b.kind === 'tag') return a.tag === b.tag;
  return true;
}
