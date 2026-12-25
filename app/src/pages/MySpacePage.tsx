import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import PageHeader from '../components/PageHeader'
import ClaimsTab from '../components/myspace/ClaimsTab'
import DocumentsTab from '../components/myspace/DocumentsTab'
import OvertimeTab from '../components/myspace/OvertimeTab'
import PayslipsTab from '../components/myspace/PayslipsTab'
import PeopleTab from '../components/myspace/PeopleTab'
import PoliciesTab from '../components/myspace/PoliciesTab'
import ProfileTab from '../components/myspace/ProfileTab'
import TimeOffTab from '../components/myspace/TimeOffTab'
import TimesheetTab from '../components/myspace/TimesheetTab'
import { Notice, chip } from '../components/myspace/shared'
import { errorMessage } from '../lib/errors'
import type { MyProfile } from '../lib/mySpace'
import { MySpaceSetupNeeded, loadMyProfile } from '../lib/mySpaceStore'

/**
 * My Space (HighMast Phase 3A): each employee's own HR records, requests and
 * claims. Every read goes through rr_my_* database functions that only return
 * the signed in person's own rows; nobody sees another person's pay, bank or
 * ID numbers here.
 */

const TABS = [
  { id: 'profile', label: 'My profile', needsEmployee: true },
  { id: 'documents', label: 'My documents', needsEmployee: true },
  { id: 'time-off', label: 'My time off', needsEmployee: true },
  { id: 'overtime', label: 'Overtime', needsEmployee: true },
  { id: 'payslips', label: 'My payslips', needsEmployee: true },
  { id: 'claims', label: 'Expense claims', needsEmployee: true },
  { id: 'timesheet', label: 'Timesheet', needsEmployee: false },
  { id: 'people', label: 'Directory and org chart', needsEmployee: false },
  { id: 'policies', label: 'Policies', needsEmployee: false },
] as const

type TabId = (typeof TABS)[number]['id']

export default function MySpacePage() {
  const [params, setParams] = useSearchParams()
  const requested = params.get('tab') as TabId | null
  const tab: TabId = TABS.some((t) => t.id === requested) ? (requested as TabId) : 'profile'
  const [profile, setProfile] = useState<MyProfile | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'setup' | 'error'>('loading')
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    try {
      setProfile(await loadMyProfile())
      setState('ready')
    } catch (e) {
      if (e instanceof MySpaceSetupNeeded) {
        setState('setup')
      } else {
        setError(errorMessage(e, 'Could not load My Space'))
        setState('error')
      }
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  const employeeId = profile?.employee_id || ''
  const current = TABS.find((t) => t.id === tab) ?? TABS[0]

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <PageHeader title="My Space" subtitle="Your profile, documents, time off, payslips, claims and timesheet in one place." />
      {state === 'setup' ? (
        <Notice tone="warn">My Space is waiting for its database update. Ask an admin to run the Phase 3 SQL, then reload this page.</Notice>
      ) : null}
      {state === 'error' ? <Notice tone="danger">{error}</Notice> : null}
      {state === 'ready' ? (
        <>
          <div role="tablist" aria-label="My Space sections" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                style={chip(tab === t.id)}
                onClick={() => setParams(t.id === 'profile' ? {} : { tab: t.id }, { replace: true })}
              >
                {t.label}
              </button>
            ))}
          </div>
          {current.needsEmployee && !employeeId ? (
            <Notice>
              Your sign in is not linked to an employee record yet, so there is nothing to show here. Ask HR to link your login on your People record.
            </Notice>
          ) : (
            <div role="tabpanel">
              {tab === 'profile' && profile ? <ProfileTab profile={profile} onSaved={setProfile} /> : null}
              {tab === 'documents' ? <DocumentsTab employeeId={employeeId} /> : null}
              {tab === 'time-off' ? <TimeOffTab employeeId={employeeId} /> : null}
              {tab === 'overtime' ? <OvertimeTab employeeId={employeeId} /> : null}
              {tab === 'payslips' ? <PayslipsTab /> : null}
              {tab === 'claims' ? <ClaimsTab employeeId={employeeId} /> : null}
              {tab === 'timesheet' ? <TimesheetTab /> : null}
              {tab === 'people' ? <PeopleTab /> : null}
              {tab === 'policies' ? <PoliciesTab /> : null}
            </div>
          )}
        </>
      ) : null}
      {state === 'loading' ? <Notice>Loading...</Notice> : null}
    </div>
  )
}
