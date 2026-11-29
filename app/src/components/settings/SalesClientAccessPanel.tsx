import { useEffect, useMemo, useState } from 'react'
import { useToast } from '../../contexts/ToastContext'
import { errorMessage } from '../../lib/errors'
import {
  clientLabel,
  grantClient,
  grantableClients,
  listClientGrants,
  listClientOptions,
  removeClientGrant,
  type ClientGrant,
  type ClientOption,
} from '../../lib/salesClientAccessStore'
import { buttonPrimaryStyle, buttonSecondaryStyle, colors, inputStyle, labelStyle, selectStyle } from '../../lib/uiStyles'

/**
 * Settings, Users, edit a Sales user: existing clients the admin opens to them.
 * A granted client counts as theirs (its quotes, invoices, delivery notes, POs,
 * leads and account). Saves at once; the database checks it is an admin.
 */
export default function SalesClientAccessPanel({ userId }: { userId: string }) {
  const { showToast } = useToast()
  const [grants, setGrants] = useState<ClientGrant[]>([])
  const [clients, setClients] = useState<ClientOption[]>([])
  const [missingTable, setMissingTable] = useState(false)
  const [search, setSearch] = useState('')
  const [pick, setPick] = useState('')
  const [busy, setBusy] = useState(false)

  async function reload() {
    const r = await listClientGrants(userId)
    setGrants(r.grants)
    setMissingTable(r.missingTable)
  }

  useEffect(() => {
    let live = true
    Promise.all([listClientGrants(userId), listClientOptions().catch(() => [] as ClientOption[])])
      .then(([r, c]) => {
        if (!live) return
        setGrants(r.grants)
        setMissingTable(r.missingTable)
        setClients(c)
      })
      .catch((err) => showToast(errorMessage(err, 'Could not load client access'), 'error'))
    return () => {
      live = false
    }
  }, [userId, showToast])

  const options = useMemo(() => grantableClients(clients, grants, search), [clients, grants, search])

  async function add() {
    if (!pick) return
    setBusy(true)
    try {
      await grantClient(userId, pick)
      setPick('')
      await reload()
      showToast('Client opened to this Sales user', 'success')
    } catch (err) {
      showToast(errorMessage(err, 'Could not give access'), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function remove(id: string) {
    setBusy(true)
    try {
      await removeClientGrant(id)
      await reload()
      showToast('Access removed', 'success')
    } catch (err) {
      showToast(errorMessage(err, 'Could not remove access'), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <fieldset style={{ border: `1px solid ${colors.border}`, borderRadius: 8, padding: 12, margin: '0 0 14px' }}>
      <legend style={{ ...labelStyle, padding: '0 4px' }}>Existing clients this Sales user may work on</legend>
      <p style={{ color: colors.muted, fontSize: 12, margin: '0 0 10px', lineHeight: 1.45 }}>
        They see each client you add here as their own: its quotes, invoices, delivery notes, POs, payments, leads
        and account, and they can make new quotes and invoices for it. Saved at once and kept in the audit log.
      </p>
      {missingTable ? (
        <p role="status" style={{ color: colors.warn, fontSize: 12, margin: 0 }}>
          Run sales-client-access.sql in Supabase first.
        </p>
      ) : (
        <>
          {grants.length === 0 ? (
            <p style={{ fontSize: 13, color: colors.muted, margin: '0 0 8px' }}>No existing clients opened yet.</p>
          ) : (
            <ul style={{ margin: '0 0 8px', paddingLeft: 18, fontSize: 13 }}>
              {grants.map((g) => (
                <li key={g.id} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <span>{clientLabel(clients, g.client_id)}</span>
                  <button type="button" style={buttonSecondaryStyle} disabled={busy} onClick={() => void remove(g.id)}>
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div style={{ display: 'flex', gap: 8, alignItems: 'end', flexWrap: 'wrap' }}>
            <label style={{ ...labelStyle, minWidth: 140, flex: '1 1 140px' }}>
              Find a client
              <input style={inputStyle} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name or short name" />
            </label>
            <label style={{ ...labelStyle, minWidth: 180, flex: '2 1 180px' }}>
              Client
              <select style={selectStyle} value={pick} onChange={(e) => setPick(e.target.value)}>
                <option value="">Choose…</option>
                {options.map((c) => (
                  <option key={c.id} value={c.id}>
                    {clientLabel(clients, c.id)}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" style={buttonPrimaryStyle} disabled={busy || !pick} onClick={() => void add()}>
              Give access
            </button>
          </div>
        </>
      )}
    </fieldset>
  )
}
