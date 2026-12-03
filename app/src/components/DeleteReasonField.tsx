import { fieldStyle, inputStyle, labelStyle } from '../lib/uiStyles'

/** Required free-text reason when archiving (soft-deleting) an invoice or quotation. */
export default function DeleteReasonField({
  id = 'deletion-reason',
  value,
  onChange,
  disabled,
  placeholder = 'e.g. Duplicate draft, wrong client, created by mistake…',
}: {
  id?: string
  value: string
  onChange: (next: string) => void
  disabled?: boolean
  placeholder?: string
}) {
  return (
    <div style={{ ...fieldStyle, marginTop: 14, marginBottom: 0 }}>
      <label style={labelStyle} htmlFor={id}>
        Why is this being deleted? *
      </label>
      <textarea
        id={id}
        style={{ ...inputStyle, minHeight: 72, resize: 'vertical' }}
        value={value}
        disabled={disabled}
        placeholder={placeholder}
        maxLength={500}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  )
}
