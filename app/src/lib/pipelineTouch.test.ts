import { describe, expect, it } from 'vitest'
import {
  buildDealRows,
  columnCounts,
  crmColumnForStage,
  dealTotalsLine,
  filterDeals,
  nextOpenStage,
  stageOptionsForDeal,
  stagesForPipeline,
  type DealFilters,
  type DealRow,
} from './myDeals'
import { resolveDealStage } from './myDealsCsv'
import { canAddStages, newStageProblem, stageOptionsWithCurrent } from './pipelines'
import { stageWorkflowNote, summarizeStageRuns } from './workflowRunner'
import { workflowStageChoices } from './workflows'

/**
 * Sales pipelines polish (Dec 2026): custom CRM stages on the shared board,
 * one tap moves on touch screens, the stage filter, Stage enter workflows
 * from every board, and the Settings guards for new stages.
 */

const CUSTOM = ['Lead', 'Contacted', 'Site Visit', 'Quoted', 'Negotiation', 'Won', 'Lost']

describe('custom CRM stages on the shared board', () => {
  it('keeps built in stages in their columns', () => {
    expect(crmColumnForStage('Quoted', CUSTOM)).toBe('proposal')
    expect(crmColumnForStage('Won')).toBe('won')
  })

  it('places a custom stage after the built in stage before it', () => {
    expect(crmColumnForStage('Site Visit', CUSTOM)).toBe('talking')
  })

  it('puts an unknown stage in New when nothing comes before it', () => {
    expect(crmColumnForStage('Prospect', ['Prospect', 'Lead'])).toBe('new')
    expect(crmColumnForStage('Orphan')).toBe('new')
  })

  it('builds CRM rows in the custom column', () => {
    const rows = buildDealRows({
      now: new Date('2026-12-26T08:00:00Z'),
      users: [],
      accounts: [],
      crm: [
        {
          id: 'c1',
          company_name: 'Gulf Steel',
          owner: '',
          pipeline_stage: 'Site Visit',
          next_action: 'Visit',
          follow_up_date: '2026-12-28',
          quote_ref: '',
          notes: '',
          updated_at: '2026-12-20T08:00:00Z',
          created_at: '2026-12-01T08:00:00Z',
          account_id: null,
        },
      ],
      salesDeals: [],
      ctrmDeals: [],
      ctrmStageChanges: [],
      commissions: [],
      quotations: [],
      salesDivision: '03',
      canSeeCommission: true,
      crmStages: CUSTOM,
    })
    expect(rows[0].column).toBe('talking')
  })

  it('offers the custom CRM stages, with Won and Lost always last', () => {
    expect(stagesForPipeline('crm', CUSTOM).map((s) => s.value)).toEqual(CUSTOM)
    expect(stagesForPipeline('crm', ['Lead', 'Won', 'Qualified']).map((s) => s.value)).toEqual([
      'Lead',
      'Qualified',
      'Won',
      'Lost',
    ])
    expect(stagesForPipeline('crm').map((s) => s.value)).toEqual(['Lead', 'Contacted', 'Quoted', 'Negotiation', 'Won', 'Lost'])
  })

  it('keeps a switched off stage in the deal picker so it is never shown wrongly', () => {
    const opts = stageOptionsForDeal({ pipeline: 'crm', stage: 'Old Stage', stageLabel: 'Old Stage' }, CUSTOM)
    expect(opts[0]).toEqual({ value: 'Old Stage', label: 'Old Stage' })
    expect(stageOptionsWithCurrent(['Lead', 'Won'], 'Old')).toEqual(['Old', 'Lead', 'Won'])
    expect(stageOptionsWithCurrent(['Lead', 'Won'], 'Lead')).toEqual(['Lead', 'Won'])
  })

  it('reads custom stages in a CSV import', () => {
    expect(resolveDealStage('crm', 'site visit', CUSTOM)).toBe('Site Visit')
    expect(resolveDealStage('crm', 'site visit')).toBeNull()
  })
})

describe('one tap Next on touch screens', () => {
  it('moves to the next open stage of each pipeline', () => {
    expect(nextOpenStage({ pipeline: 'crm', stage: 'Contacted', open: true }, CUSTOM)?.value).toBe('Site Visit')
    expect(nextOpenStage({ pipeline: 'sales', stage: 'lead', open: true })?.value).toBe('discovery_call')
    expect(nextOpenStage({ pipeline: 'ctrm', stage: 'demo_done', open: true })?.label).toBe('Evaluating')
  })

  it('never wins or loses a deal with one tap', () => {
    expect(nextOpenStage({ pipeline: 'crm', stage: 'Negotiation', open: true })).toBeNull()
    expect(nextOpenStage({ pipeline: 'sales', stage: 'quote_sent', open: true })).toBeNull()
    expect(nextOpenStage({ pipeline: 'ctrm', stage: 'signed', open: false })).toBeNull()
  })
})

describe('stage filter, chips and totals', () => {
  const row = (key: string, column: DealRow['column'], open = true) =>
    ({ key, column, open, pipeline: 'crm', owner_user_id: null, source: '', division: '' }) as DealRow
  const all: DealFilters = { owner: 'all', pipeline: 'all', source: 'all', division: 'all', showClosed: true }

  it('filters by board column, and ignores a missing column filter', () => {
    const rows = [row('a', 'new'), row('b', 'proposal'), row('c', 'won', false)]
    expect(filterDeals(rows, { ...all, column: 'proposal' }).map((r) => r.key)).toEqual(['b'])
    expect(filterDeals(rows, { ...all, column: 'all' })).toHaveLength(3)
    expect(filterDeals(rows, all)).toHaveLength(3)
  })

  it('counts deals per column for the chips', () => {
    expect(columnCounts([row('a', 'new'), row('b', 'new'), row('c', 'lost')])).toEqual({
      new: 2,
      talking: 0,
      proposal: 0,
      deciding: 0,
      won: 0,
      lost: 1,
    })
  })

  it('says "no values yet" instead of AED 0.00', () => {
    const fmt = (n: number) => `AED ${n.toFixed(2)}`
    expect(dealTotalsLine({ count: 3, value: 0, weighted: 0 }, fmt)).toBe('3 deals, no values yet.')
    expect(dealTotalsLine({ count: 1, value: 100, weighted: 50 }, fmt)).toBe('1 deal, AED 100.00 in value, AED 50.00 weighted.')
  })
})

describe('Stage enter workflows', () => {
  it('summarises started and waiting runs for the toast', () => {
    const s = summarizeStageRuns([{ status: 'awaiting_approval' }, { status: 'completed' }])
    expect(s).toEqual({ started: 2, waiting: 1, failed: false })
    expect(stageWorkflowNote(s)).toBe(' 1 workflow waiting for approval.')
    expect(stageWorkflowNote({ started: 2, waiting: 0, failed: false })).toBe(' Started 2 workflows.')
    expect(stageWorkflowNote({ started: 0, waiting: 0, failed: false })).toBe('')
    expect(stageWorkflowNote({ started: 0, waiting: 0, failed: true })).toContain('could not start')
  })

  it('offers real stages per pipeline and keeps an old hand typed key', () => {
    const lists = {
      crm: CUSTOM,
      sales: [{ value: 'lead', label: 'Lead' }],
      ctrm: [{ value: 'identified', label: 'Identified' }],
    }
    expect(workflowStageChoices('crm', 'Won', lists).map((c) => c.value)).toEqual(CUSTOM)
    expect(workflowStageChoices('sales', 'lead', lists)).toEqual([{ value: 'lead', label: 'Lead' }])
    expect(workflowStageChoices('ctrm', 'evaluating_old', lists)[0].value).toBe('evaluating_old')
  })
})

describe('Settings > Pipelines guards', () => {
  const existing = [
    { stage_key: 'Lead', label: 'Lead' },
    { stage_key: 'Site Visit', label: 'Site visit' },
  ]

  it('refuses a stage that already exists, by key or name', () => {
    expect(newStageProblem('crm', 'site visit', existing)).toContain('already a "Site visit"')
    expect(newStageProblem('crm', 'LEAD', existing)).toContain('already')
    expect(newStageProblem('crm', '  ', existing)).toBe('Give the stage a name')
    expect(newStageProblem('crm', 'Proposal Review', existing)).toBeNull()
  })

  it('only lets the CRM pipeline take new stages', () => {
    expect(canAddStages('crm')).toBe(true)
    expect(canAddStages('sales')).toBe(false)
    expect(canAddStages('ctrm')).toBe(false)
  })
})
