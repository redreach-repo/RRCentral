import { useRef, useState } from 'react'
import { Mic, MicOff } from 'lucide-react'
import { parseSpokenItems, type ParsedItem } from '../../lib/handover/fieldHandover'
import { aiItemsFromSpeech } from '../../lib/handover/handoverStore'
import { isSupabaseConfigured } from '../../lib/supabaseConfig'
import styles from './handover.module.css'

type Recognition = {
  lang: string
  interimResults: boolean
  continuous: boolean
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  onend: (() => void) | null
  onerror: (() => void) | null
  start: () => void
  stop: () => void
}

function recognitionCtor(): (new () => Recognition) | null {
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition }
  return w.SpeechRecognition || w.webkitSpeechRecognition || null
}

type Props = { onItems: (items: ParsedItem[]) => void }

/**
 * Voice-to-Items: tap the mic and say "3 chef jackets XL, 2 black polos M".
 * The words go to the company's AI provider to become rows (the simple reader
 * is used when no provider is connected). Rows are shown for one-tap confirm.
 * Where the browser has no speech recognition, the keyboard's own mic works
 * in the text box.
 */
export default function VoiceItemsInput({ onItems }: Props) {
  const [text, setText] = useState('')
  const [listening, setListening] = useState(false)
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState<ParsedItem[] | null>(null)
  const rec = useRef<Recognition | null>(null)
  const input = useRef<HTMLInputElement>(null)

  function listen() {
    const Ctor = recognitionCtor()
    if (!Ctor) {
      input.current?.focus()
      return
    }
    if (listening) {
      rec.current?.stop()
      return
    }
    const r = new Ctor()
    r.lang = 'en-AE'
    r.interimResults = false
    r.continuous = false
    r.onresult = (e) => {
      const said = Array.from(e.results).map((x) => x[0]?.transcript || '').join(', ')
      setText((t) => (t ? `${t}, ${said}` : said))
      void read(said)
    }
    r.onend = () => setListening(false)
    r.onerror = () => setListening(false)
    rec.current = r
    setListening(true)
    r.start()
  }

  async function read(words: string) {
    const said = words.trim()
    if (!said) return
    setBusy(true)
    try {
      const items = isSupabaseConfigured() ? (await aiItemsFromSpeech(said)).items : parseSpokenItems(said)
      setPreview(items.length ? items : parseSpokenItems(said))
    } catch {
      setPreview(parseSpokenItems(said))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={styles.stack}>
      <div className={styles.row} style={{ flexWrap: 'nowrap' }}>
        <button
          type="button"
          className={`${styles.big} ${listening ? styles.primary : ''}`}
          style={{ flex: '0 0 auto', minWidth: 56 }}
          onClick={listen}
          aria-label={listening ? 'Stop listening' : 'Say the items'}
          aria-pressed={listening}
        >
          {listening ? <MicOff size={22} /> : <Mic size={22} />}
        </button>
        <input
          ref={input}
          className={styles.input}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              void read(text)
            }
          }}
          placeholder={listening ? 'Listening...' : 'Say or type: 3 chef jackets XL, 2 polos M'}
          enterKeyHint="go"
          aria-label="Items said or typed"
        />
      </div>
      {text.trim() && !preview ? (
        <button type="button" className={styles.big} onClick={() => void read(text)} disabled={busy}>
          {busy ? 'Reading...' : 'Turn into items'}
        </button>
      ) : null}
      {preview ? (
        <div className={styles.notice}>
          <div style={{ fontWeight: 700, marginBottom: 6 }}>{preview.length ? 'Add these items?' : 'No items heard. Try again.'}</div>
          {preview.map((p, i) => (
            <div key={`${p.item_name}-${i}`}>
              {p.qty} x {p.item_name}
            </div>
          ))}
          <div className={styles.row} style={{ marginTop: 10 }}>
            {preview.length ? (
              <button
                type="button"
                className={`${styles.big} ${styles.primary}`}
                onClick={() => {
                  onItems(preview)
                  setPreview(null)
                  setText('')
                }}
              >
                Add {preview.length} item{preview.length === 1 ? '' : 's'}
              </button>
            ) : null}
            <button type="button" className={styles.big} onClick={() => setPreview(null)}>
              Not right
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
