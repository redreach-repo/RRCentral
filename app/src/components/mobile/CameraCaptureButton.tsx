import { useRef, type CSSProperties } from 'react'
import { Camera } from 'lucide-react'
import { usePhoneShell } from '../../hooks/useMediaQuery'

type Props = {
  onFile: (file: File) => void
  label?: string
  disabled?: boolean
  style?: CSSProperties
  /** Show on desktop too (default: phones and tablets only, where there is a camera to hand). */
  always?: boolean
}

/** Opens the rear camera on phones (accept image, capture environment). */
export default function CameraCaptureButton({ onFile, label = 'Take photo', disabled, style, always }: Props) {
  const phone = usePhoneShell()
  const input = useRef<HTMLInputElement>(null)
  if (!phone && !always) return null
  return (
    <>
      <button
        type="button"
        disabled={disabled}
        onClick={() => input.current?.click()}
        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 44, ...style }}
      >
        <Camera size={16} aria-hidden />
        {label}
      </button>
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        aria-hidden
        tabIndex={-1}
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) onFile(f)
        }}
      />
    </>
  )
}
