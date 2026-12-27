import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import styles from './handover.module.css'

export type SignaturePadHandle = {
  clear: () => void
  isEmpty: () => boolean
  /** Compact PNG (about 5 to 15 KB): strokes redrawn on a 600px wide white canvas. */
  toBlob: () => Promise<Blob>
}

type Point = { x: number; y: number; p: number }
type Stroke = Point[]

type Props = {
  onChange?: (empty: boolean) => void
  label?: string
  minHeight?: number
}

const EXPORT_WIDTH = 600

/**
 * Finger signature pad. Pointer Events with touch-action: none, so iOS Safari
 * and Android Chrome never scroll or bounce while signing. Strokes are kept as
 * points (0..1 of the pad), so turning the phone redraws them crisply at the
 * new size, and the pad is drawn at the screen's pixel density.
 */
const TouchSignaturePad = forwardRef<SignaturePadHandle, Props>(function TouchSignaturePad({ onChange, label = 'Sign here', minHeight }, ref) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const strokes = useRef<Stroke[]>([])
  const active = useRef<{ id: number; stroke: Stroke } | null>(null)
  const [empty, setEmpty] = useState(true)

  const draw = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const w = canvas.width
    const h = canvas.height
    ctx.clearRect(0, 0, w, h)
    paint(ctx, strokes.current, w, h, window.devicePixelRatio || 1)
  }, [])

  const resize = useCallback(() => {
    const canvas = canvasRef.current
    const wrap = wrapRef.current
    if (!canvas || !wrap) return
    const dpr = Math.min(3, window.devicePixelRatio || 1)
    const rect = wrap.getBoundingClientRect()
    canvas.width = Math.max(1, Math.floor(rect.width * dpr))
    canvas.height = Math.max(1, Math.floor(rect.height * dpr))
    draw()
  }, [draw])

  useEffect(() => {
    resize()
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => resize()) : null
    if (ro && wrapRef.current) ro.observe(wrapRef.current)
    window.addEventListener('orientationchange', resize)
    return () => {
      ro?.disconnect()
      window.removeEventListener('orientationchange', resize)
    }
  }, [resize])

  const setEmptyState = useCallback(
    (v: boolean) => {
      setEmpty(v)
      onChange?.(v)
    },
    [onChange],
  )

  function point(e: React.PointerEvent<HTMLCanvasElement>): Point {
    const r = e.currentTarget.getBoundingClientRect()
    return {
      x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
      y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)),
      p: e.pointerType === 'pen' && e.pressure > 0 ? e.pressure : 0.5,
    }
  }

  useImperativeHandle(ref, () => ({
    clear() {
      strokes.current = []
      active.current = null
      draw()
      setEmptyState(true)
    },
    isEmpty: () => strokes.current.every((s) => s.length < 2),
    toBlob: () =>
      new Promise<Blob>((resolve, reject) => {
        const wrap = wrapRef.current
        const ratio = wrap ? wrap.clientHeight / Math.max(1, wrap.clientWidth) : 0.4
        const c = document.createElement('canvas')
        c.width = EXPORT_WIDTH
        c.height = Math.max(160, Math.min(420, Math.floor(EXPORT_WIDTH * ratio)))
        const ctx = c.getContext('2d')
        if (!ctx) return reject(new Error('No canvas'))
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, c.width, c.height)
        paint(ctx, strokes.current, c.width, c.height, 1)
        c.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not save the signature'))), 'image/png')
      }),
  }))

  return (
    <div ref={wrapRef} className={styles.padWrap} style={minHeight ? { minHeight } : undefined}>
      <canvas
        ref={canvasRef}
        className={styles.pad}
        role="img"
        aria-label={`${label}. Draw your signature with your finger.`}
        onPointerDown={(e) => {
          if (active.current) return
          e.preventDefault()
          e.currentTarget.setPointerCapture(e.pointerId)
          const s: Stroke = [point(e)]
          strokes.current.push(s)
          active.current = { id: e.pointerId, stroke: s }
          draw()
        }}
        onPointerMove={(e) => {
          if (!active.current || active.current.id !== e.pointerId) return
          e.preventDefault()
          const events = typeof e.nativeEvent.getCoalescedEvents === 'function' ? e.nativeEvent.getCoalescedEvents() : []
          if (events.length > 1) {
            const r = e.currentTarget.getBoundingClientRect()
            for (const ce of events) {
              active.current.stroke.push({
                x: Math.min(1, Math.max(0, (ce.clientX - r.left) / r.width)),
                y: Math.min(1, Math.max(0, (ce.clientY - r.top) / r.height)),
                p: 0.5,
              })
            }
          } else {
            active.current.stroke.push(point(e))
          }
          draw()
          if (empty && active.current.stroke.length > 2) setEmptyState(false)
        }}
        onPointerUp={(e) => {
          if (active.current?.id !== e.pointerId) return
          active.current = null
          const isEmpty = strokes.current.every((s) => s.length < 2)
          if (isEmpty !== empty) setEmptyState(isEmpty)
        }}
        onPointerCancel={() => {
          active.current = null
        }}
      />
      {empty ? <div className={styles.padHint}>{label}</div> : null}
      <div className={styles.padLine} aria-hidden />
    </div>
  )
})

/** Smooth strokes: quadratic curves through midpoints, width from the pad size. */
function paint(ctx: CanvasRenderingContext2D, list: Stroke[], w: number, h: number, dpr: number) {
  const base = Math.max(1.6 * Math.min(dpr, 2), Math.min(w, h * 2.5) / 260)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = '#111827'
  ctx.fillStyle = '#111827'
  for (const s of list) {
    if (!s.length) continue
    ctx.lineWidth = base * (0.7 + (s[0].p || 0.5) * 0.6)
    if (s.length === 1) {
      ctx.beginPath()
      ctx.arc(s[0].x * w, s[0].y * h, ctx.lineWidth / 2, 0, Math.PI * 2)
      ctx.fill()
      continue
    }
    ctx.beginPath()
    ctx.moveTo(s[0].x * w, s[0].y * h)
    for (let i = 1; i < s.length - 1; i++) {
      const mx = ((s[i].x + s[i + 1].x) / 2) * w
      const my = ((s[i].y + s[i + 1].y) / 2) * h
      ctx.quadraticCurveTo(s[i].x * w, s[i].y * h, mx, my)
    }
    const last = s[s.length - 1]
    ctx.lineTo(last.x * w, last.y * h)
    ctx.stroke()
  }
}

export default TouchSignaturePad
