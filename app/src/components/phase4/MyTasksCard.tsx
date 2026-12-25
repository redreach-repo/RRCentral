import { useCallback, useEffect, useState } from 'react'
import { ListTodo } from 'lucide-react'
import { meta, smallBtn } from '../myspace/shared'
import { useToast } from '../../contexts/ToastContext'
import { db } from '../../lib/db'
import { isSupabaseConfigured } from '../../lib/supabaseConfig'
import { cardStyle } from '../../lib/uiStyles'

type Task = { id: string; title: string; due_on: string | null; source: string }

/** Personal follow-up tasks (Phase 4D), for example from a Telegram meeting note. */
export default function MyTasksCard() {
  const { showToast } = useToast()
  const [rows, setRows] = useState<Task[]>([])

  const load = useCallback(async () => {
    if (!isSupabaseConfigured()) return
    const { data, error } = await db.from('hm_tasks').select('id, title, due_on, source').is('done_at', null).order('due_on', { ascending: true, nullsFirst: false }).limit(50)
    if (!error) setRows((data || []) as Task[])
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function done(id: string) {
    const { error } = await db.from('hm_tasks').update({ done_at: new Date().toISOString() }).eq('id', id)
    if (error) return showToast(error.message, 'error')
    setRows((r) => r.filter((t) => t.id !== id))
  }

  if (!rows.length) return null
  const today = new Date().toISOString().slice(0, 10)
  return (
    <section aria-label="My tasks" style={{ ...cardStyle, display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <ListTodo size={18} aria-hidden />
        <strong>My tasks</strong>
      </div>
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>
        {rows.map((t) => (
          <li key={t.id} style={{ display: 'flex', gap: 10, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <span style={{ fontSize: 14 }}>
              {t.title}
              <span style={{ ...meta, marginInlineStart: 8, color: t.due_on && t.due_on < today ? 'var(--danger)' : undefined }}>
                {t.due_on ? `due ${new Date(t.due_on).toLocaleDateString('en-GB')}` : ''}
                {t.source !== 'app' ? ` · from ${t.source}` : ''}
              </span>
            </span>
            <button type="button" style={smallBtn} onClick={() => void done(t.id)}>
              Done
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
