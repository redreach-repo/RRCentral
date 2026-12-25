import type { CSSProperties } from 'react'

export type EditorSection = 'basics' | 'lines' | 'terms' | 'notes'

const SECTIONS: { id: EditorSection; label: string }[] = [
  { id: 'basics', label: 'Basics' },
  { id: 'lines', label: 'Lines' },
  { id: 'terms', label: 'Terms' },
  { id: 'notes', label: 'Notes' },
]

function barStyle(count: number): CSSProperties {
  return {
    display: 'grid',
    gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))`,
    gap: 2,
    marginBottom: 16,
    padding: 3,
    borderRadius: 'var(--radius-pill, 999px)',
    background: 'var(--fill-selected)',
  }
}

function tabStyle(active: boolean): CSSProperties {
  return {
    appearance: 'none',
    background: active ? 'var(--surface-overlay, var(--card))' : 'transparent',
    border: '1px solid transparent',
    boxShadow: active ? 'var(--elevation-low)' : 'none',
    color: 'var(--text)',
    borderRadius: 'var(--radius-pill, 999px)',
    padding: '7px 6px',
    font: 'inherit',
    fontSize: 13,
    fontWeight: active ? 650 : 500,
    cursor: 'pointer',
    textAlign: 'center',
    minWidth: 0,
  }
}

type Props = {
  value: EditorSection
  onChange: (next: EditorSection) => void
  /** Hide empty tabs (e.g. invoice Terms only has payment) */
  sections?: EditorSection[]
}

export default function EditorSectionTabs({ value, onChange, sections }: Props) {
  const list = sections
    ? SECTIONS.filter((s) => sections.includes(s.id))
    : SECTIONS

  return (
    <div style={barStyle(list.length)} role="tablist" aria-label="Editor sections">
      {list.map((s) => (
        <button
          key={s.id}
          type="button"
          role="tab"
          aria-selected={value === s.id}
          style={tabStyle(value === s.id)}
          onClick={() => onChange(s.id)}
        >
          {s.label}
        </button>
      ))}
    </div>
  )
}

/** Keep inputs mounted so focus/state survive tab switches. */
export function editorPanelStyle(active: boolean): CSSProperties {
  return active ? {} : { display: 'none' }
}
