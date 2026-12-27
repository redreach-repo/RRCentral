/** Builds the service history PDF for one person in the browser (see serviceHistoryPdf.ts). */
import { format } from 'date-fns'
import { db } from './db'
import { fetchContractPdf } from './clientPoFile'
import { termsOf, type ContractPerson, type PersonTerms } from './contractPersonnel'
import { contractCaption, typeLabel, type ServiceContract } from './serviceContracts'
import { serviceHistoryRows } from './serviceHistory'
import { serviceHistoryFilename, serviceHistoryPdf, type ContractAnnexPage } from './serviceHistoryPdf'
import { loadServiceHistoryData, pdfToAnnexPages } from './serviceHistoryStore'
import { companyNameOf } from './companyIdentity'

/** The signed contract from Google Drive, as annex pages; throws with the reason when it cannot. */
export async function contractAnnexFromDrive(contractId: string): Promise<ContractAnnexPage[]> {
  const file = await fetchContractPdf(contractId)
  return pdfToAnnexPages(file.bytes)
}

export async function contractAnnexFromFile(file: File): Promise<ContractAnnexPage[]> {
  if (file.type && file.type !== 'application/pdf') throw new Error('Choose the signed contract as a PDF')
  return pdfToAnnexPages(new Uint8Array(await file.arrayBuffer()))
}

export async function buildServiceHistory(opts: {
  contract: ServiceContract
  person: ContractPerson
  terms: PersonTerms[]
  settings: Record<string, string>
  userEmail: string
  /** null: made without the signed contract (the PDF says so). */
  annex: ContractAnnexPage[] | null
}): Promise<{ blob: Blob; filename: string; invoiceCount: number }> {
  const { contract, person, settings } = opts
  const [{ invoices, lines, payments }, clientRes] = await Promise.all([
    loadServiceHistoryData(contract.id),
    db.from('clients').select('company_name, address').eq('id', contract.client_id).maybeSingle(),
  ])
  const client = (clientRes.data || { company_name: '', address: '' }) as {
    company_name: string
    address: string
  }
  const rows = serviceHistoryRows(person, invoices, lines, payments)
  const pdf = serviceHistoryPdf({
    company: {
      name: companyNameOf(settings),
      address: settings.address || '',
      trn: settings.trn || '',
      email: settings.email || '',
      phone: settings.phone || '',
    },
    person,
    terms: termsOf(person.id, opts.terms),
    contract: {
      caption: contractCaption(contract),
      number: contract.contract_number || contract.title,
      typeLabel: typeLabel(contract.contract_type),
      title: contract.title,
      contractDate: contract.contract_date,
      startDate: contract.start_date,
      endDate: contract.end_date,
      ourSignatory: contract.our_signatory,
      ourSignedOn: contract.our_signed_on,
      clientSignatory: contract.client_signatory,
      clientSignedOn: contract.client_signed_on,
    },
    client: {
      name: client.company_name || '',
      licenceNo: contract.client_licence_no || '',
      address: client.address || '',
    },
    rows,
    annex: opts.annex || [],
    annexNote: opts.annex?.length
      ? `The signed contract follows as an annex (${opts.annex.length} page${opts.annex.length === 1 ? '' : 's'}).`
      : 'The signed contract is not attached to this copy.',
    generatedOn: format(new Date(), 'yyyy-MM-dd'),
    generatedBy: opts.userEmail,
  })
  return {
    blob: pdf.output('blob'),
    filename: serviceHistoryFilename(person.full_legal_name, contract.contract_number),
    invoiceCount: new Set(rows.map((r) => r.ref)).size,
  }
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
