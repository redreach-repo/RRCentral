import styles from './handover.module.css'

type Props = {
  value: number
  onChange: (n: number) => void
  min?: number
  max?: number
  label: string
}

/** Big + / - buttons (48px) for one-thumb quantities. */
export default function QtyStepper({ value, onChange, min = 0, max = 100000, label }: Props) {
  return (
    <div className={styles.stepper} role="group" aria-label={label}>
      <button type="button" className={styles.step} aria-label={`Less ${label}`} disabled={value <= min} onClick={() => onChange(Math.max(min, value - 1))}>
        -
      </button>
      <span className={styles.stepValue} aria-live="polite">{value}</span>
      <button type="button" className={styles.step} aria-label={`More ${label}`} disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))}>
        +
      </button>
    </div>
  )
}
