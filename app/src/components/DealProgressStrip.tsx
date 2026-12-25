import type { DealStep } from '../lib/dealProgress'
import { colors } from '../lib/uiStyles'

export default function DealProgressStrip({ steps }: { steps: DealStep[] }) {
  return (
    <div
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        gap: 6,
        alignItems: 'center',
        margin: '0 0 10px',
      }}
      aria-label="Deal progress"
    >
      {steps.map((step, i) => (
        <div key={step.id} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {i > 0 ? (
            <span style={{ color: 'var(--text-muted)', fontSize: 12 }} aria-hidden>
              →
            </span>
          ) : null}
          <span
            title={step.detail || step.label}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              padding: '4px 9px',
              borderRadius: 999,
              fontSize: 11,
              fontWeight: 600,
              letterSpacing: '0.02em',
              background: step.done ? 'var(--fill-accent)' : 'var(--fill-hover)',
              border: '1px solid transparent',
              color: step.done ? colors.text : colors.muted,
            }}
          >
            <span
              aria-hidden
              style={{
                width: 7,
                height: 7,
                borderRadius: '50%',
                background: step.done ? colors.accent : 'var(--border-strong)',
              }}
            />
            {step.label}
          </span>
        </div>
      ))}
    </div>
  )
}
