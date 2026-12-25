import { useState, type ReactNode } from 'react'
import SideSheet from '../SideSheet'

export type MobileCardItem = {
  id: string
  title: string
  meta?: string
  /** Right-aligned figure: money or a date. */
  figure?: string
  status?: ReactNode
  /** Label/value pairs shown in the slide-up preview. */
  details?: { label: string; value: ReactNode }[]
  actions?: ReactNode
}

/** Scannable cards with a slide-up preview. Used where a page is built for phones first. */
export default function MobileCardList({ items, empty, previewTitle }: { items: MobileCardItem[]; empty?: ReactNode; previewTitle?: string }) {
  const [openId, setOpenId] = useState<string | null>(null)
  const current = items.find((i) => i.id === openId) || null
  if (!items.length) return <>{empty || null}</>
  return (
    <>
      <ul className="hm-cards">
        {items.map((item) => (
          <li key={item.id} className="hm-card">
            <div style={{ minWidth: 0 }}>
              <button type="button" className="hm-card-title" onClick={() => setOpenId(item.id)} aria-haspopup="dialog">
                {item.title}
              </button>
              {item.meta ? <div className="hm-card-meta">{item.meta}</div> : null}
            </div>
            <div style={{ display: 'grid', justifyItems: 'end', gap: 4 }}>
              {item.figure ? <div className="hm-card-figure">{item.figure}</div> : null}
              {item.status}
            </div>
            {item.actions ? <div className="hm-card-actions">{item.actions}</div> : null}
          </li>
        ))}
      </ul>
      <SideSheet open={Boolean(current)} onClose={() => setOpenId(null)} title={current?.title || previewTitle || 'Details'}>
        {current ? (
          <div style={{ display: 'grid', gap: 12 }}>
            <dl style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.4fr)', gap: '8px 12px', margin: 0 }}>
              {(current.details || []).map((d) => (
                <div key={d.label} style={{ display: 'contents' }}>
                  <dt style={{ color: 'var(--text-muted)', fontSize: 14 }}>{d.label}</dt>
                  <dd style={{ margin: 0, overflowWrap: 'anywhere' }}>{d.value}</dd>
                </div>
              ))}
            </dl>
            {current.actions ? <div className="hm-card-actions" data-submit-bar>{current.actions}</div> : null}
          </div>
        ) : null}
      </SideSheet>
    </>
  )
}
