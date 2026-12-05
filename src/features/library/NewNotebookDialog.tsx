import { useState } from 'react';
import { COVER_COLORS } from '../../models/defaults';
import type { LayoutMode, Orientation, PageTemplate, PaperSize } from '../../models/types';
import type { CreateNotebookInput } from '../../storage';
import { Modal } from '../../ui/Modal';

interface NewNotebookDialogProps {
  initialTags?: string[];
  onCreate: (input: CreateNotebookInput) => void;
  onClose: () => void;
}

const TEMPLATES: { value: PageTemplate; label: string }[] = [
  { value: 'blank', label: 'Blank' },
  { value: 'lined', label: 'Lined' },
  { value: 'grid', label: 'Grid' },
  { value: 'dot-grid', label: 'Dots' },
];

export function NewNotebookDialog({ initialTags = [], onCreate, onClose }: NewNotebookDialogProps) {
  const [title, setTitle] = useState('');
  const [coverColor, setCoverColor] = useState<string>(COVER_COLORS[0]);
  const [size, setSize] = useState<PaperSize>('letter');
  const [orientation, setOrientation] = useState<Orientation>('portrait');
  const [template, setTemplate] = useState<PageTemplate>('lined');
  const [layout, setLayout] = useState<LayoutMode>('paged');

  const submit = () =>
    onCreate({
      title: title.trim() || 'Untitled',
      coverColor,
      paper: { size, orientation },
      template,
      layout,
      tags: initialTags,
    });

  return (
    <Modal
      title="New notebook"
      onClose={onClose}
      onSubmit={submit}
      width={520}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn">
            Create
          </button>
        </>
      }
    >
      <label className="field">
        <span className="field__label">Title</span>
        <input
          className="input"
          value={title}
          placeholder="Untitled"
          onChange={(e) => setTitle(e.target.value)}
          maxLength={200}
          data-autofocus
        />
      </label>

      <fieldset className="field">
        <legend className="field__label">Cover</legend>
        <div className="swatches">
          {COVER_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              className={c === coverColor ? 'swatch-btn swatch-btn--active' : 'swatch-btn'}
              style={{ background: c }}
              aria-label={`Cover colour ${c}`}
              aria-pressed={c === coverColor}
              onClick={() => setCoverColor(c)}
            />
          ))}
        </div>
      </fieldset>

      <fieldset className="field">
        <legend className="field__label">Paper template</legend>
        <div className="template-picker">
          {TEMPLATES.map((t) => (
            <button
              key={t.value}
              type="button"
              className={t.value === template ? 'template-opt template-opt--active' : 'template-opt'}
              aria-pressed={t.value === template}
              onClick={() => setTemplate(t.value)}
            >
              <span className={`template-preview template-preview--${t.value}`} />
              {t.label}
            </button>
          ))}
        </div>
      </fieldset>

      <div className="field-row">
        <Segmented
          label="Size"
          value={size}
          options={[
            ['letter', 'Letter'],
            ['a4', 'A4'],
          ]}
          onChange={setSize}
        />
        <Segmented
          label="Orientation"
          value={orientation}
          options={[
            ['portrait', 'Portrait'],
            ['landscape', 'Landscape'],
          ]}
          onChange={setOrientation}
        />
      </div>
      <Segmented
        label="Scrolling"
        value={layout}
        options={[
          ['paged', 'Paged'],
          ['continuous', 'Continuous'],
        ]}
        onChange={setLayout}
      />
    </Modal>
  );
}

export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
}) {
  return (
    <fieldset className="field">
      <legend className="field__label">{label}</legend>
      <div className="segmented" role="radiogroup" aria-label={label}>
        {options.map(([v, text]) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={v === value}
            className={v === value ? 'segmented__opt segmented__opt--active' : 'segmented__opt'}
            onClick={() => onChange(v)}
          >
            {text}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
