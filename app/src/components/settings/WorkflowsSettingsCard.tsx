import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { Plus } from 'lucide-react'
import Modal from '../Modal'
import SimpleRowActions from '../SimpleRowActions'
import { useAuth } from '../../contexts/AuthContext'
import { useI18n } from '../../contexts/I18nContext'
import { useToast } from '../../contexts/ToastContext'
import { errorMessage } from '../../lib/errors'
import { can } from '../../lib/permissions'
import { parseWorkflowDefinitionForm } from '../../lib/schemas/workflowDefinition'
import {
  buildApprovalStep,
  buildNotifyStep,
  describeWorkflowTrigger,
  listWorkflowDefinitions,
  saveWorkflowDefinition,
  setWorkflowDefinitionActive,
  slugifyWorkflowKey,
  WORKFLOW_PIPELINES,
  WORKFLOW_TRIGGERS,
  workflowStageChoices,
  type WorkflowDefinition,
  type WorkflowTriggerType,
} from '../../lib/workflows'
import { startWorkflowRun } from '../../lib/workflowRunner'
import { CTRM_STAGES } from '../../lib/ctrm'
import { fallbackCrmStageLabels, loadCrmStageKeys } from '../../lib/pipelines'
import { SALES_STAGES } from '../../lib/salesPipeline'
import { csvRowsToObjects, exportListCsv, parseCsv } from '../../lib/listIo'
import {
  buttonPrimaryStyle,
  buttonSecondaryStyle,
  cardStyle,
  colors,
  fieldStyle,
  inputStyle,
  labelStyle,
  sectionTitleStyle,
  selectStyle,
} from '../../lib/uiStyles'

const thStyle: CSSProperties = {
  textAlign: 'left',
  padding: '8px 10px',
  borderBottom: `1px solid ${colors.border}`,
  fontWeight: 600,
  fontSize: 12,
  color: colors.muted,
}
const tdStyle: CSSProperties = {
  padding: '8px 10px',
  borderBottom: `1px solid ${colors.border}`,
  verticalAlign: 'middle',
}

/** Settings → Workflows: approval chains and other automation definitions. */
export default function WorkflowsSettingsCard() {
  const { user, userRole } = useAuth()
  const { t } = useI18n()
  const { showToast } = useToast()
  const manage = can(userRole, 'settings.manage')
  const [rows, setRows] = useState<WorkflowDefinition[]>([])
  const [loading, setLoading] = useState(false)
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<WorkflowDefinition | null>(null)
  const [busy, setBusy] = useState(false)
  const [importing, setImporting] = useState(false)
  const importInputRef = useRef<HTMLInputElement>(null)
  const [actionsId, setActionsId] = useState<string | null>(null)
  const [crmStages, setCrmStages] = useState<string[]>(fallbackCrmStageLabels)
  const [form, setForm] = useState({
    name: '',
    description: '',
    trigger_type: 'stage_enter' as WorkflowTriggerType,
    pipeline_key: 'crm',
    stage_key: 'Won',
    approver_role: 'admin',
    notify_message: 'Approved',
    active: true,
  })

  const knownTriggers = new Set(WORKFLOW_TRIGGERS.map((t) => t.value))

  function parseActiveFlag(raw: string): boolean {
    const v = raw.trim().toLowerCase()
    if (!v) return true
    return !['0', 'false', 'no', 'n', 'off'].includes(v)
  }

  const load = useCallback(async () => {
    setLoading(true)
    try {
      setRows(await listWorkflowDefinitions({ includeInactive: true }))
    } catch {
      setRows([])
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    void loadCrmStageKeys().then(setCrmStages)
  }, [])

  const stageChoices = workflowStageChoices(form.pipeline_key, form.stage_key, {
    crm: crmStages,
    sales: SALES_STAGES,
    ctrm: CTRM_STAGES,
  })
  const pipelineChoices = WORKFLOW_PIPELINES.some((p) => p.value === form.pipeline_key)
    ? WORKFLOW_PIPELINES
    : [{ value: form.pipeline_key, label: `${form.pipeline_key} (unknown pipeline)` }, ...WORKFLOW_PIPELINES]

  function openCreate() {
    setEditing(null)
    setForm({
      name: '',
      description: '',
      trigger_type: 'stage_enter',
      pipeline_key: 'crm',
      stage_key: 'Won',
      approver_role: 'admin',
      notify_message: 'Approved',
      active: true,
    })
    setOpen(true)
  }

  function openEdit(row: WorkflowDefinition) {
    setEditing(row)
    setForm({
      name: row.name,
      description: row.description || '',
      trigger_type: row.trigger_type,
      pipeline_key: String(row.trigger_config?.pipeline_key || 'crm'),
      stage_key: String(row.trigger_config?.stage_key || 'Won'),
      approver_role: String(
        row.steps.find((s) => s.type === 'approval')?.config?.approver_role || 'admin',
      ),
      notify_message: String(
        row.steps.find((s) => s.type === 'notify')?.config?.message || 'Approved',
      ),
      active: row.active,
    })
    setOpen(true)
  }

  async function save() {
    const parsed = parseWorkflowDefinitionForm(form)
    if (!parsed.ok) {
      showToast(parsed.error, 'error')
      return
    }
    setBusy(true)
    try {
      const trigger_config =
        parsed.data.trigger_type === 'stage_enter'
          ? { pipeline_key: parsed.data.pipeline_key, stage_key: parsed.data.stage_key }
          : {}
      const steps = [
        buildApprovalStep({ name: 'Approval', approverRole: parsed.data.approver_role }),
        buildNotifyStep({ name: 'Notify', message: parsed.data.notify_message }),
      ]
      await saveWorkflowDefinition(
        {
          workflow_key: editing?.workflow_key || slugifyWorkflowKey(parsed.data.name),
          name: parsed.data.name,
          description: parsed.data.description,
          trigger_type: parsed.data.trigger_type,
          trigger_config,
          steps,
          active: parsed.data.active,
        },
        editing?.id,
      )
      showToast(editing ? 'Workflow updated' : 'Approval chain added', 'success')
      setOpen(false)
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not save workflow'), 'error')
    } finally {
      setBusy(false)
    }
  }


  async function dryRun(row: WorkflowDefinition) {
    setBusy(true)
    try {
      const run = await startWorkflowRun(row, {
        object_type: 'dry_run',
        record_id: 'dry-run',
        record_label: `Dry-run · ${row.name}`,
        pipeline_key: String(row.trigger_config?.pipeline_key || ''),
        stage_key: String(row.trigger_config?.stage_key || ''),
        actor_email: user?.email || '',
        notifications: [],
        step_log: [],
        webhook_dry_logs: [],
        ask_ai_dry_logs: [],
      })
      const steps = (run.context.step_log || []).map((s) => s.detail || s.status).join('; ')
      const hooks = (run.context.webhook_dry_logs || []).length
      const asks = (run.context.ask_ai_dry_logs || []).length
      showToast(
        `Dry-run ${run.status}${hooks || asks ? ` · ${hooks} webhook / ${asks} ask_ai logged (no outbound)` : ''}${steps ? ` · ${steps}` : ''}`,
        run.status === 'failed' ? 'error' : 'success',
      )
    } catch (e) {
      showToast(errorMessage(e, 'Dry-run failed'), 'error')
    } finally {
      setBusy(false)
      setActionsId(null)
    }
  }

  async function toggleActive(row: WorkflowDefinition) {
    setBusy(true)
    try {
      await setWorkflowDefinitionActive(row.id, !row.active)
      showToast(row.active ? 'Workflow deactivated' : 'Workflow activated', 'success')
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not update workflow'), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function importWorkflowsCsv(file: File) {
    if (!manage) return
    setImporting(true)
    try {
      const text = await file.text()
      const { headers, rows: csvRows } = parseCsv(text)
      if (!headers.length) {
        showToast('CSV has no header row', 'error')
        return
      }
      const objects = csvRowsToObjects(headers, csvRows)
      const byKey = new Map(
        rows.map((r) => [r.workflow_key.trim().toLowerCase(), r] as const),
      )
      let saved = 0
      let skipped = 0
      for (const row of objects) {
        const name = String(row.name || '').trim()
        const workflow_key = (
          String(row.workflow_key || '').trim() || slugifyWorkflowKey(name)
        ).slice(0, 48)
        const triggerRaw = String(row.trigger_type || '').trim() as WorkflowTriggerType
        const description = String(row.description || '').trim()
        const active = parseActiveFlag(String(row.active ?? 'yes'))
        if (!name || !workflow_key || !knownTriggers.has(triggerRaw)) {
          skipped += 1
          continue
        }
        const existing = byKey.get(workflow_key.toLowerCase())
        const trigger_config =
          existing?.trigger_config ||
          (triggerRaw === 'stage_enter'
            ? { pipeline_key: 'crm', stage_key: 'Won' }
            : {})
        const steps =
          existing?.steps?.length
            ? existing.steps
            : [
                buildApprovalStep({ name: 'Approval', approverRole: 'admin' }),
                buildNotifyStep({ name: 'Notify', message: 'Approved' }),
              ]
        const savedRow = await saveWorkflowDefinition(
          {
            workflow_key,
            name,
            description,
            trigger_type: triggerRaw,
            trigger_config,
            steps,
            active,
          },
          existing?.id,
        )
        byKey.set(savedRow.workflow_key.trim().toLowerCase(), savedRow)
        saved += 1
      }
      const skipNote = skipped ? ` · ${skipped} row(s) skipped` : ''
      showToast(`Imported ${saved} workflow(s)${skipNote}`, 'success')
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Workflows CSV import failed'), 'error')
    } finally {
      setImporting(false)
      if (importInputRef.current) importInputRef.current.value = ''
    }
  }

  return (
    <div id="workflows" style={{ ...cardStyle, marginBottom: 20, scrollMarginTop: 72 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <h2 style={{ ...sectionTitleStyle, margin: 0 }}>{t('page.settings.section.workflows')}</h2>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input
            ref={importInputRef}
            type="file"
            accept=".csv,text/csv"
            style={{ display: 'none' }}
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) void importWorkflowsCsv(file)
            }}
          />
          {manage ? (
            <button
              type="button"
              style={buttonSecondaryStyle}
              disabled={importing}
              onClick={() => importInputRef.current?.click()}
            >
              {importing ? 'Importing…' : 'Import CSV'}
            </button>
          ) : null}
          <button
            type="button"
            style={buttonSecondaryStyle}
            disabled={!rows.length}
            onClick={() => {
              exportListCsv(
                'workflows.csv',
                ['name', 'workflow_key', 'trigger_type', 'description', 'active'],
                rows.map((r) => ({
                  name: r.name,
                  workflow_key: r.workflow_key,
                  trigger_type: r.trigger_type,
                  description: r.description || '',
                  active: r.active ? 'yes' : 'no',
                })),
              )
              showToast('Workflows CSV downloaded', 'success')
            }}
          >
            Export CSV
          </button>
          {manage ? (
            <button type="button" style={buttonPrimaryStyle} onClick={openCreate}>
              <Plus size={16} style={{ marginRight: 6 }} />
              Add approval chain
            </button>
          ) : null}
        </div>
      </div>
      <p style={{ margin: '8px 0 14px', fontSize: 13, color: colors.muted, lineHeight: 1.45 }}>
        Define triggers and steps (approval → notify). Dry-run starts a workflow run without outbound
        webhook or ask_ai calls - step logs stay on the run context.
      </p>
      {loading ? (
        <p style={{ margin: 0, fontSize: 13, color: colors.muted }}>Loading…</p>
      ) : rows.length === 0 ? (
        <p style={{ margin: 0, fontSize: 13, color: colors.muted }}>
          No workflows yet. Add an approval chain for a pipeline stage.
        </p>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr>
                <th style={thStyle}>Name</th>
                <th style={thStyle}>Trigger</th>
                <th style={thStyle}>Steps</th>
                <th style={thStyle}>Status</th>
                <th style={thStyle}></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td style={tdStyle}>
                    <div>{row.name}</div>
                    {row.description ? (
                      <div style={{ fontSize: 12, color: colors.muted, marginTop: 2 }}>
                        {row.description}
                      </div>
                    ) : null}
                  </td>
                  <td style={tdStyle}>{describeWorkflowTrigger(row)}</td>
                  <td style={tdStyle}>
                    {row.steps.map((s) => s.name || s.type).join(' → ') || '-'}
                  </td>
                  <td style={tdStyle}>{row.active ? 'Active' : 'Off'}</td>
                  <td style={tdStyle}>
                    {manage ? (
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center', justifyContent: 'flex-end' }}>
                        <button
                          type="button"
                          style={{ ...buttonSecondaryStyle, padding: '4px 8px', fontSize: 12 }}
                          disabled={busy}
                          onClick={() => void dryRun(row)}
                        >
                          Dry-run
                        </button>
                        <SimpleRowActions
                          expanded={actionsId === row.id}
                          onToggle={() => setActionsId((id) => (id === row.id ? null : row.id))}
                          onEdit={() => openEdit(row)}
                          onDelete={() => void toggleActive(row)}
                          deleteLabel={row.active ? 'Deactivate' : 'Activate'}
                        />
                      </div>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal
        open={open}
        title={editing ? 'Edit workflow' : 'Add approval chain'}
        onClose={() => setOpen(false)}
        width={480}
      >
        <div style={{ display: 'grid', gap: 12 }}>
          <div style={fieldStyle}>
            <label style={labelStyle}>Name</label>
            <input
              style={inputStyle}
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              placeholder="CRM won approval"
            />
            {!editing ? (
              <p style={{ margin: '6px 0 0', fontSize: 12, color: colors.muted }}>
                Key will be <code>{slugifyWorkflowKey(form.name) || 'workflow'}</code>
              </p>
            ) : (
              <p style={{ margin: '6px 0 0', fontSize: 12, color: colors.muted }}>
                Key <code>{editing.workflow_key}</code> stays fixed
              </p>
            )}
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle}>Description</label>
            <textarea
              style={{ ...inputStyle, minHeight: 64, resize: 'vertical' }}
              value={form.description}
              onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
            />
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle}>Trigger</label>
            <select
              style={selectStyle}
              value={form.trigger_type}
              onChange={(e) =>
                setForm((f) => ({
                  ...f,
                  trigger_type: e.target.value as WorkflowTriggerType,
                }))
              }
            >
              {WORKFLOW_TRIGGERS.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>
          {form.trigger_type === 'stage_enter' ? (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))', gap: 12 }}>
              <div style={fieldStyle}>
                <label style={labelStyle}>Pipeline</label>
                <select
                  style={selectStyle}
                  value={form.pipeline_key}
                  onChange={(e) => {
                    const pipeline_key = e.target.value
                    const first = workflowStageChoices(pipeline_key, '', {
                      crm: crmStages,
                      sales: SALES_STAGES,
                      ctrm: CTRM_STAGES,
                    })[0]
                    setForm((f) => ({ ...f, pipeline_key, stage_key: first?.value || '' }))
                  }}
                >
                  {pipelineChoices.map((p) => (
                    <option key={p.value} value={p.value}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
              <div style={fieldStyle}>
                <label style={labelStyle}>When a deal enters</label>
                <select
                  style={selectStyle}
                  value={form.stage_key}
                  onChange={(e) => setForm((f) => ({ ...f, stage_key: e.target.value }))}
                >
                  {stageChoices.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          ) : null}
          <div style={fieldStyle}>
            <label style={labelStyle}>Approver role</label>
            <input
              style={inputStyle}
              value={form.approver_role}
              onChange={(e) => setForm((f) => ({ ...f, approver_role: e.target.value }))}
              placeholder="admin"
            />
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle}>Notify message</label>
            <input
              style={inputStyle}
              value={form.notify_message}
              onChange={(e) => setForm((f) => ({ ...f, notify_message: e.target.value }))}
            />
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
            <input
              type="checkbox"
              checked={form.active}
              onChange={(e) => setForm((f) => ({ ...f, active: e.target.checked }))}
            />
            Active
          </label>
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
          <button type="button" style={buttonSecondaryStyle} onClick={() => setOpen(false)}>
            Cancel
          </button>
          <button type="button" style={buttonPrimaryStyle} disabled={busy} onClick={() => void save()}>
            {busy ? 'Saving…' : 'Save workflow'}
          </button>
        </div>
      </Modal>
    </div>
  )
}
