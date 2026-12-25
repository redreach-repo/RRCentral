import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { useI18n } from '../../contexts/I18nContext'
import { TYPED_SIGNATURE_FONTS } from '../../lib/legalDocuments'
import { buttonSecondaryStyle, colors, inputStyle, labelStyle } from '../../lib/uiStyles'

const PAD_HEIGHT = 140

export type SignatureCaptureValue = {
  method: 'drawn' | 'typed'
  typedFont: string
  signaturePng: string
}

/** Render a typed name in a script font to a PNG data URL (white background). */
function renderTypedSignature(text: string, fontCss: string): string {
  const name = text.trim()
  if (!name || typeof document === 'undefined') return ''
  const canvas = document.createElement('canvas')
  const width = 600
  const height = PAD_HEIGHT * 2
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return ''
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, width, height)
  ctx.fillStyle = '#141414'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'center'
  let size = 96
  ctx.font = `${size}px ${fontCss}`
  while (size > 28 && ctx.measureText(name).width > width - 40) {
    size -= 4
    ctx.font = `${size}px ${fontCss}`
  }
  ctx.fillText(name, width / 2, height / 2)
  return canvas.toDataURL('image/png')
}

function DrawPad({ onChange }: { onChange: (dataUrl: string) => void }) {
  const { t } = useI18n()
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const drawing = useRef(false)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const ratio = Math.max(1, window.devicePixelRatio || 1)
    const w = canvas.clientWidth
    canvas.width = Math.floor(w * ratio)
    canvas.height = Math.floor(PAD_HEIGHT * ratio)
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, w, PAD_HEIGHT)
    ctx.strokeStyle = '#141414'
    ctx.lineWidth = 2
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
  }, [])

  function pos(e: ReactPointerEvent<HTMLCanvasElement>) {
    const r = e.currentTarget.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  function start(e: ReactPointerEvent<HTMLCanvasElement>) {
    e.currentTarget.setPointerCapture(e.pointerId)
    drawing.current = true
    const ctx = canvasRef.current?.getContext('2d')
    if (!ctx) return
    const p = pos(e)
    ctx.beginPath()
    ctx.moveTo(p.x, p.y)
  }

  function move(e: ReactPointerEvent<HTMLCanvasElement>) {
    if (!drawing.current) return
    const ctx = canvasRef.current?.getContext('2d')
    if (!ctx) return
    const p = pos(e)
    ctx.lineTo(p.x, p.y)
    ctx.stroke()
  }

  function end() {
    if (!drawing.current) return
    drawing.current = false
    const canvas = canvasRef.current
    if (canvas) onChange(canvas.toDataURL('image/png'))
  }

  function clear() {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.clientWidth, PAD_HEIGHT)
    onChange('')
  }

  return (
    <div>
      <canvas
        ref={canvasRef}
        aria-label={t('page.legalSign.signature')}
        style={{
          width: '100%',
          height: PAD_HEIGHT,
          border: `1px solid ${colors.border}`,
          borderRadius: 8,
          touchAction: 'none',
          background: '#fff',
          cursor: 'crosshair',
        }}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
      />
      <button type="button" style={{ ...buttonSecondaryStyle, marginTop: 8 }} onClick={clear}>
        {t('page.legalSign.clearSignature')}
      </button>
    </div>
  )
}

/**
 * Drawn or typed signature. Typed names are drawn in a script font and sent as
 * a PNG, so the signed PDF looks the same whichever way was used.
 */
export default function SignatureCapture({
  typedName,
  onChange,
}: {
  /** The signer's full name, used for the typed style. */
  typedName: string
  onChange: (value: SignatureCaptureValue) => void
}) {
  const { t } = useI18n()
  const [method, setMethod] = useState<'drawn' | 'typed'>('drawn')
  const [font, setFont] = useState(TYPED_SIGNATURE_FONTS[0].value)
  const [drawn, setDrawn] = useState('')
  const fontCss = TYPED_SIGNATURE_FONTS.find((f) => f.value === font)?.css || TYPED_SIGNATURE_FONTS[0].css

  useEffect(() => {
    if (method === 'drawn') onChange({ method, typedFont: '', signaturePng: drawn })
    else onChange({ method, typedFont: font, signaturePng: renderTypedSignature(typedName, fontCss) })
    // onChange is a setter from the parent; leaving it out avoids loops with inline callbacks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [method, font, drawn, typedName, fontCss])

  const tab = (active: boolean) => ({
    ...buttonSecondaryStyle,
    background: active ? colors.accent : buttonSecondaryStyle.background,
    color: active ? colors.accentText : buttonSecondaryStyle.color,
  })

  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <div role="radiogroup" aria-label={t('page.legalSign.signature')} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" role="radio" aria-checked={method === 'drawn'} style={tab(method === 'drawn')} onClick={() => setMethod('drawn')}>
          {t('page.legalSign.methodDraw')}
        </button>
        <button type="button" role="radio" aria-checked={method === 'typed'} style={tab(method === 'typed')} onClick={() => setMethod('typed')}>
          {t('page.legalSign.methodType')}
        </button>
      </div>
      {method === 'drawn' ? (
        <DrawPad onChange={setDrawn} />
      ) : (
        <div style={{ display: 'grid', gap: 8 }}>
          <label style={labelStyle} htmlFor="sign-font">
            {t('page.legalSign.typedStyle')}
          </label>
          <select id="sign-font" style={inputStyle} value={font} onChange={(e) => setFont(e.target.value)}>
            {TYPED_SIGNATURE_FONTS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
          <div
            aria-live="polite"
            style={{
              minHeight: PAD_HEIGHT,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: '#fff',
              color: '#141414',
              border: `1px solid ${colors.border}`,
              borderRadius: 8,
              fontFamily: fontCss,
              fontSize: 40,
              padding: '0 12px',
              overflowWrap: 'anywhere',
            }}
          >
            {typedName.trim() || t('page.legalSign.typedHint')}
          </div>
        </div>
      )}
    </div>
  )
}
