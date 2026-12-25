import { useEffect, useMemo, useState } from 'react'
import { buildOrgTree, type DirectoryPerson, type OrgNode } from '../../lib/mySpace'
import { loadDirectory } from '../../lib/mySpaceStore'
import { inputStyle, tableStyle, tdStyle, thStyle } from '../../lib/uiStyles'
import { Notice, Section, chip, fmtDate, loadErrorText, meta } from './shared'

/** Company directory and a visual org chart, both showing who is away today. No pay, IDs or private birthdays. */
export default function PeopleTab() {
  const [people, setPeople] = useState<DirectoryPerson[]>([])
  const [error, setError] = useState('')
  const [view, setView] = useState<'directory' | 'chart'>('directory')
  const [q, setQ] = useState('')

  useEffect(() => {
    loadDirectory()
      .then((r) => (setPeople(r), setError('')))
      .catch((e) => setError(loadErrorText(e, 'the directory')))
  }, [])

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    if (!s) return people
    return people.filter((p) => [p.full_name, p.job_title, p.department, p.email].some((v) => (v || '').toLowerCase().includes(s)))
  }, [people, q])
  const tree = useMemo(() => buildOrgTree(people), [people])

  return (
    <Section
      title={view === 'directory' ? 'Company directory' : 'Org chart'}
      actions={
        <div style={{ display: 'flex', gap: 6 }} role="tablist" aria-label="People view">
          <button type="button" role="tab" aria-selected={view === 'directory'} style={chip(view === 'directory')} onClick={() => setView('directory')}>
            Directory
          </button>
          <button type="button" role="tab" aria-selected={view === 'chart'} style={chip(view === 'chart')} onClick={() => setView('chart')}>
            Org chart
          </button>
        </div>
      }
    >
      {error ? <Notice tone="warn">{error}</Notice> : null}
      {view === 'directory' ? (
        <>
          <label className="rr-sr-only" htmlFor="dir-search">
            Search people
          </label>
          <input id="dir-search" style={inputStyle} placeholder="Search by name, team or job" value={q} onChange={(e) => setQ(e.target.value)} />
          <div style={{ overflowX: 'auto' }}>
            <table style={tableStyle}>
              <thead>
                <tr>
                  <th style={thStyle}>Name</th>
                  <th style={thStyle}>Job</th>
                  <th style={thStyle}>Team</th>
                  <th style={thStyle}>Email</th>
                  <th style={thStyle}>Today</th>
                  <th style={thStyle}>Birthday</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((p) => (
                  <tr key={p.employee_id}>
                    <td style={tdStyle}>
                      {p.full_name}
                      {p.is_me ? <span style={meta}> (you)</span> : null}
                    </td>
                    <td style={tdStyle}>{p.job_title}</td>
                    <td style={tdStyle}>{p.department}</td>
                    <td style={tdStyle}>{p.email ? <a href={`mailto:${p.email}`}>{p.email}</a> : ''}</td>
                    <td style={tdStyle}>{p.away_today ? <span style={{ color: 'var(--warn)' }}>Away until {fmtDate(p.away_until)}</span> : 'In'}</td>
                    <td style={tdStyle}>{p.birthday_day_month}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }} aria-label="Org chart">
            {tree.map((n) => (
              <OrgBranch key={n.employee_id} node={n} depth={0} />
            ))}
          </ul>
        </div>
      )}
    </Section>
  )
}

function OrgBranch({ node, depth }: { node: OrgNode; depth: number }) {
  return (
    <li style={{ marginLeft: depth ? 20 : 0, borderLeft: depth ? '2px solid var(--border)' : undefined, paddingLeft: depth ? 10 : 0 }}>
      <div
        style={{
          display: 'inline-grid',
          gap: 2,
          border: '1px solid var(--border)',
          borderRadius: 10,
          padding: '6px 10px',
          minWidth: 200,
          outline: node.is_me ? '2px solid var(--accent)' : undefined,
        }}
      >
        <strong>{node.full_name}</strong>
        <span style={meta}>{[node.job_title, node.department].filter(Boolean).join(', ')}</span>
        {node.away_today ? <span style={{ fontSize: 12, color: 'var(--warn)' }}>On leave until {fmtDate(node.away_until)}</span> : null}
      </div>
      {node.reports.length ? (
        <ul style={{ listStyle: 'none', margin: '8px 0 0', padding: 0, display: 'grid', gap: 8 }}>
          {node.reports.map((c) => (
            <OrgBranch key={c.employee_id} node={c} depth={depth + 1} />
          ))}
        </ul>
      ) : null}
    </li>
  )
}
