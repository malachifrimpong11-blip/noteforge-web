import { useState } from 'react';
import { normalizeTag } from '../../storage/documents';
import { Icon } from '../../ui/Icon';
import { Modal } from '../../ui/Modal';

interface TagsDialogProps {
  title: string;
  tags: string[];
  /** Every tag in the library, offered as suggestions. */
  knownTags: string[];
  onSave: (tags: string[]) => void;
  onClose: () => void;
}

export function TagsDialog({ title, tags: initial, knownTags, onSave, onClose }: TagsDialogProps) {
  const [tags, setTags] = useState<string[]>(initial);
  const [draft, setDraft] = useState('');

  const add = (raw: string) => {
    setTags(mergeTags(tags, raw));
    setDraft('');
  };

  // Typing, pasting or dictating "a, b, c" commits every complete part; the text
  // after the last comma stays in the field.
  const onDraftChange = (value: string) => {
    const parts = value.split(',');
    const rest = parts.pop() ?? '';
    if (parts.length > 0) setTags(mergeTags(tags, parts.join(',')));
    setDraft(rest);
  };

  const suggestions = knownTags.filter((t) => !tags.includes(t) && t.includes(normalizeTag(draft)));

  return (
    <Modal
      title={`Tags for “${title}”`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => onSave(mergeTags(tags, draft))}
          >
            Save
          </button>
        </>
      }
    >
      <div className="chips" aria-label="Current tags">
        {tags.length === 0 && <span className="muted">No tags yet</span>}
        {tags.map((t) => (
          <span key={t} className="chip">
            {t}
            <button
              type="button"
              className="chip__remove"
              aria-label={`Remove tag ${t}`}
              onClick={() => setTags(tags.filter((x) => x !== t))}
            >
              <Icon name="close" size={14} />
            </button>
          </span>
        ))}
      </div>
      <label className="field">
        <span className="field__label">Add a tag</span>
        <input
          className="input"
          value={draft}
          placeholder="e.g. biology"
          onChange={(e) => onDraftChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              if (draft.trim()) add(draft);
            }
          }}
          data-autofocus
        />
      </label>
      {suggestions.length > 0 && (
        <div className="chips" aria-label="Suggested tags">
          {suggestions.slice(0, 12).map((t) => (
            <button key={t} type="button" className="chip chip--suggest" onClick={() => add(t)}>
              + {t}
            </button>
          ))}
        </div>
      )}
    </Modal>
  );
}

/** Adds every comma-separated tag in `raw` to `tags`, normalized and without duplicates. */
export function mergeTags(tags: readonly string[], raw: string): string[] {
  const out = [...tags];
  for (const part of raw.split(',')) {
    const tag = normalizeTag(part);
    if (tag && !out.includes(tag)) out.push(tag);
  }
  return out;
}
