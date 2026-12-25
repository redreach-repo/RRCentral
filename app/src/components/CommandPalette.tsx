import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { Search } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useI18n } from '../contexts/I18nContext'
import { useSettings } from '../contexts/SettingsContext'
import { commandPaletteItems, orderCommandPaletteRows } from '../lib/commandPalette'
import { readRecentPaths } from '../lib/recentPages'
import { trapTabKey } from '../lib/focusTrap'
import styles from './CommandPalette.module.css'

type Props = {
  open: boolean
  onClose: () => void
}

export default function CommandPalette({ open, onClose }: Props) {
  const { userRole, salesLocked, hiddenPages } = useAuth()
  const { settings } = useSettings()
  const { t } = useI18n()
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [recent, setRecent] = useState<string[]>([])
  const inputRef = useRef<HTMLInputElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const previouslyFocused = useRef<HTMLElement | null>(null)

  const all = useMemo(
    () => commandPaletteItems(userRole, settings, t, salesLocked, hiddenPages),
    [userRole, settings, t, salesLocked, hiddenPages],
  )
  const items = useMemo(() => orderCommandPaletteRows(all, recent, query, t('shell.recent')), [all, recent, query, t])

  // Latest onClose in a ref so a new inline callback from the parent does not
  // re-run the open effect (which resets the search and refocuses the input).
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    if (!open) return
    previouslyFocused.current = document.activeElement as HTMLElement | null
    setQuery('')
    setActive(0)
    setRecent(readRecentPaths())
    const t = window.setTimeout(() => inputRef.current?.focus(), 20)
    const onDocKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onCloseRef.current()
        return
      }
      if (panelRef.current) trapTabKey(e, panelRef.current)
    }
    document.addEventListener('keydown', onDocKey)
    return () => {
      window.clearTimeout(t)
      document.removeEventListener('keydown', onDocKey)
      previouslyFocused.current?.focus?.()
    }
  }, [open])

  useEffect(() => {
    setActive(0)
  }, [query])

  if (!open) return null

  function go(to: string) {
    onClose()
    navigate(to)
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((i) => Math.min(i + 1, Math.max(items.length - 1, 0)))
      return
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((i) => Math.max(i - 1, 0))
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      const hit = items[active]
      if (hit) go(hit.to)
    }
  }

  // Portalled to the body so the scrim covers the whole app, sidebar included.
  return createPortal(
    <div className={styles.overlay} role="presentation" onMouseDown={onClose}>
      <div
        ref={panelRef}
        className={styles.panel}
        role="dialog"
        aria-modal="true"
        aria-label={t('shell.jumpTo')}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <div className={styles.searchRow}>
          <Search size={16} strokeWidth={2} aria-hidden />
          <input
            ref={inputRef}
            className={styles.input}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('shell.jumpToPlaceholder')}
            aria-label={t('shell.jumpToPlaceholder')}
            aria-autocomplete="list"
            aria-controls="rr-command-list"
            aria-activedescendant={items[active] ? `rr-command-opt-${active}` : undefined}
          />
          <kbd className={styles.kbd}>Esc</kbd>
        </div>
        <ul id="rr-command-list" className={styles.list} role="listbox" aria-label={t('shell.jumpTo')}>
          {items.length === 0 ? (
            <li className={styles.empty} role="presentation">No matching pages</li>
          ) : (
            items.map((item, i) => (
              <li key={`${item.section}-${item.to}`} role="presentation">
                {i === 0 || items[i - 1]?.section !== item.section ? (
                  <div className={styles.section} aria-hidden>
                    {item.section}
                  </div>
                ) : null}
                <button
                  id={`rr-command-opt-${i}`}
                  type="button"
                  role="option"
                  aria-selected={i === active}
                  className={i === active ? styles.optionActive : styles.option}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => go(item.to)}
                >
                  <span className={styles.optionLabel}>{item.label}</span>
                  {item.section !== item.group ? <span className={styles.optionGroup}>{item.group}</span> : null}
                </button>
              </li>
            ))
          )}
        </ul>
      </div>
    </div>,
    document.body,
  )
}
