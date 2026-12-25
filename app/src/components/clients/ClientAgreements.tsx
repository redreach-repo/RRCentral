import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import ChainBadges from '../documents/ChainBadges'
import DocumentChainModal from '../documents/DocumentChainModal'
import { agreementName, chainBadges, type ChainStart, type DocumentChain } from '../../lib/documentChain'
import { loadClientAgreements, type ClientAgreements as Data } from '../../lib/clientAgreementsStore'
import { CHAIN_SQL_NOTE } from '../../lib/chainLinksStore'
import { legalDocLabel } from '../../lib/legalDocuments'
import { buttonSecondaryStyle, colors } from '../../lib/uiStyles'

const smallBtn = { ...buttonSecondaryStyle, padding: '4px 10px', fontSize: 12 }
const EMPTY: DocumentChain = { client: '', quotes: [], pos: [], dns: [], invoices: [], payments: [] }

/** Client page: agreements and service contracts, each with its chain badges and the full chain on tap. */
export default function ClientAgreements({ clientId }: { clientId: string }) {
  const [data, setData] = useState<Data | null>(null)
  const [chainStart, setChainStart] = useState<ChainStart | null>(null)

  useEffect(() => {
    let alive = true
    void loadClientAgreements(clientId).then((d) => alive && setData(d))
    return () => {
      alive = false
    }
  }, [clientId])

  if (!data) return <p style={{ color: colors.muted, fontSize: 13 }}>Loading agreements…</p>

  const contractsFor = (agreementId: string) => data.contracts.filter((c) => c.legal_document_id === agreementId)
  const invoicesFor = (contractIds: string[]) => data.invoices.filter((i) => i.service_contract_id && contractIds.includes(i.service_contract_id))
  const agreementChain = (id: string): DocumentChain => {
    const contracts = contractsFor(id)
    return {
      ...EMPTY,
      agreements: data.agreements.filter((a) => a.id === id),
      contracts,
      obligations: data.obligations.filter((o) => o.legal_document_id === id),
      invoices: invoicesFor(contracts.map((c) => c.id)),
    }
  }
  const looseContracts = data.contracts.filter((c) => !c.legal_document_id || !data.agreements.some((a) => a.id === c.legal_document_id))

  return (
    <div style={{ display: 'grid', gap: 10 }}>
      {!data.linked ? <p style={{ color: colors.muted, fontSize: 13, margin: 0 }}>{CHAIN_SQL_NOTE}</p> : null}
      {!data.agreements.length && !data.contracts.length ? (
        <p style={{ color: colors.muted, fontSize: 13, margin: 0 }}>
          No agreements or service contracts for this client yet. Add them from the company&apos;s Contracts tab or{' '}
          <Link to="/service-contracts">Service contracts</Link>.
        </p>
      ) : null}
      {data.agreements.map((a) => (
        <div key={a.id} style={{ border: `1px solid ${colors.border}`, borderRadius: 8, padding: 10, display: 'grid', gap: 6 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 14 }}>{agreementName(a)}</strong>
            <span style={{ color: colors.muted, fontSize: 12 }}>
              {legalDocLabel(a.doc_type)}
              {a.agreement_number ? ` · ${a.title}` : ''}
            </span>
            <button type="button" style={{ ...smallBtn, marginLeft: 'auto' }} onClick={() => setChainStart({ kind: 'agreement', id: a.id })}>
              Chain
            </button>
          </div>
          <ChainBadges badges={chainBadges(agreementChain(a.id))} />
        </div>
      ))}
      {looseContracts.map((c) => (
        <div key={c.id} style={{ border: `1px solid ${colors.border}`, borderRadius: 8, padding: 10, display: 'grid', gap: 6 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 14 }}>{c.contract_number || c.title}</strong>
            <span style={{ color: colors.muted, fontSize: 12 }}>Service contract{c.contract_number ? ` · ${c.title}` : ''}</span>
            <button type="button" style={{ ...smallBtn, marginLeft: 'auto' }} onClick={() => setChainStart({ kind: 'contract', id: c.id })}>
              Chain
            </button>
          </div>
          <ChainBadges badges={chainBadges({ ...EMPTY, contracts: [c], invoices: invoicesFor([c.id]) })} />
        </div>
      ))}
      <DocumentChainModal start={chainStart} title="Revenue chain" onClose={() => setChainStart(null)} />
    </div>
  )
}
