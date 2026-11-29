/**
 * The service history PDF for one nominated person: who they are, the contract
 * they were assigned under, the dated terms, and every invoice line that billed
 * them (from serviceHistoryRows, so it matches the invoices exactly). The signed
 * contract follows as an annex, page by page. No passport number.
 */
import { jsPDF } from 'jspdf'
import { engagementText, type ContractPerson, type PersonTerms } from './contractPersonnel'
import { historyTotals, type HistoryRow } from './serviceHistory'
import { longDate, periodRangeLabel } from './serviceContracts'

const RED: [number, number, number] = [0xcb, 0x29, 0x2c]
const ORANGE: [number, number, number] = [0xec, 0x93, 0x4a]
const INK: [number, number, number] = [20, 20, 20]
const MUTED: [number, number, number] = [105, 105, 105]
const LINE: [number, number, number] = [215, 215, 215]

export type ContractAnnexPage = {
  dataUrl: string
  width: number
  height: number
}

export type ServiceHistoryInput = {
  company: {
    name: string
    address: string
    trn: string
    email: string
    phone: string
  }
  person: Pick<ContractPerson, 'full_legal_name' | 'nationality' | 'assignment_start' | 'assignment_end'>
  terms: PersonTerms[]
  contract: {
    caption: string
    number: string
    typeLabel: string
    title: string
    contractDate: string | null
    startDate: string
    endDate: string | null
    ourSignatory: string
    ourSignedOn: string | null
    clientSignatory: string
    clientSignedOn: string | null
  }
  client: { name: string; licenceNo: string; address: string }
  rows: HistoryRow[]
  /** The signed contract, one image per page; empty when it could not be attached. */
  annex: ContractAnnexPage[]
  annexNote: string
  generatedOn: string
  generatedBy: string
}

const money = (n: number) =>
  n.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
const day = (d: string | null | undefined) => (d ? longDate(d) : '')

export function serviceHistoryFilename(name: string, contractNo: string): string {
  const clean = (s: string) =>
    s
      .replace(/[^A-Za-z0-9 _.-]+/g, '')
      .trim()
      .replace(/\s+/g, ' ')
  return `Service history - ${clean(name) || 'person'}${contractNo ? ` - ${clean(contractNo)}` : ''}.pdf`
}

export function serviceHistoryPdf(input: ServiceHistoryInput, compress = true): jsPDF {
  const pdf = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
    compress,
  })
  const W = 297
  const H = 210
  const M = 12
  const width = W - 2 * M
  const bottom = H - 16
  let y = M
  const color = (c: [number, number, number]) => pdf.setTextColor(c[0], c[1], c[2])
  const font = (size: number, style: 'normal' | 'bold' = 'normal') => {
    pdf.setFont('helvetica', style)
    pdf.setFontSize(size)
  }

  // Header band
  pdf.setFillColor(...RED)
  pdf.rect(0, 0, W, 3, 'F')
  pdf.setFillColor(...ORANGE)
  pdf.rect(0, 3, W, 1, 'F')
  y = 12
  font(15, 'bold')
  color(RED)
  pdf.text('SERVICE HISTORY', M, y)
  font(9, 'bold')
  color(INK)
  pdf.text(input.company.name, W - M, y - 3, { align: 'right' })
  font(8)
  color(MUTED)
  const coLines = [
    input.company.address,
    [input.company.email, input.company.phone].filter(Boolean).join(' · '),
    input.company.trn ? `TRN: ${input.company.trn}` : '',
  ]
    .filter(Boolean)
    .flatMap((l) => pdf.splitTextToSize(l, 110) as string[])
  coLines.forEach((l, i) => pdf.text(l, W - M, y + 1 + i * 3.6, { align: 'right' }))
  font(9)
  color(MUTED)
  pdf.text(`Statement of services invoiced under ${input.contract.caption.replace(/^Services under /, '')}`, M, y + 6)
  y = Math.max(y + 12, y + 1 + coLines.length * 3.6 + 4)

  // Two info boxes: person, contract
  const boxW = (width - 6) / 2
  const kv = (x: number, yy: number, pairs: [string, string][]) => {
    let yy2 = yy
    for (const [k, v] of pairs) {
      if (!v) continue
      font(7.5, 'bold')
      color(MUTED)
      pdf.text(k.toUpperCase(), x, yy2)
      font(9)
      color(INK)
      const lines = pdf.splitTextToSize(v, boxW - 42) as string[]
      pdf.text(lines, x + 38, yy2)
      yy2 += Math.max(1, lines.length) * 4 + 1
    }
    return yy2
  }
  const boxTitle = (x: number, t: string) => {
    font(9, 'bold')
    color(RED)
    pdf.text(t, x, y)
    pdf.setDrawColor(...ORANGE)
    pdf.setLineWidth(0.4)
    pdf.line(x, y + 1.2, x + boxW, y + 1.2)
  }
  boxTitle(M, 'Person')
  boxTitle(M + boxW + 6, 'Contract')
  const leftEnd = kv(M, y + 6, [
    ['Full legal name', input.person.full_legal_name],
    ['Nationality', input.person.nationality],
    [
      'Assignment',
      `${day(input.person.assignment_start)} to ${input.person.assignment_end ? day(input.person.assignment_end) : 'present'}`,
    ],
  ])
  const rightEnd = kv(M + boxW + 6, y + 6, [
    ['Contract number', input.contract.number],
    ['Type', input.contract.typeLabel],
    ['Dated', day(input.contract.contractDate)],
    [
      'Term',
      `${day(input.contract.startDate)} to ${input.contract.endDate ? day(input.contract.endDate) : 'open ended'}`,
    ],
    ['Client', input.client.name],
    ['Client licence no.', input.client.licenceNo],
    ['Client address', input.client.address],
    [
      'Signed',
      [
        input.contract.ourSignatory
          ? `${input.contract.ourSignatory} for ${input.company.name}${input.contract.ourSignedOn ? ` on ${day(input.contract.ourSignedOn)}` : ''}`
          : '',
        input.contract.clientSignatory
          ? `${input.contract.clientSignatory} for ${input.client.name}${input.contract.clientSignedOn ? ` on ${day(input.contract.clientSignedOn)}` : ''}`
          : '',
      ]
        .filter(Boolean)
        .join('; '),
    ],
  ])
  y = Math.max(leftEnd, rightEnd) + 3

  const newPage = () => {
    pdf.addPage('a4', 'landscape')
    pdf.setFillColor(...RED)
    pdf.rect(0, 0, W, 2, 'F')
    y = M
  }
  const room = (needed: number) => {
    if (y + needed > bottom) newPage()
  }

  // Role and rate history
  const section = (t: string) => {
    room(14)
    font(9, 'bold')
    color(RED)
    pdf.text(t, M, y)
    pdf.setDrawColor(...ORANGE)
    pdf.line(M, y + 1.2, W - M, y + 1.2)
    y += 5.5
  }
  section('Role and terms (dated; earlier terms are kept, never overwritten)')
  const tCols: [string, number][] = [
    ['From', 34],
    ['To', 34],
    ['Role', 80],
    ['Basis', 45],
    ['Monthly rate', 40],
    ['Nominated', width - 233],
  ]
  const tableHead = (cols: [string, number][], right: Set<number>) => {
    pdf.setFillColor(248, 238, 232)
    pdf.rect(M, y - 3.6, width, 5.2, 'F')
    font(7.5, 'bold')
    color(INK)
    let x = M + 1.5
    cols.forEach(([h, w], i) => {
      pdf.text(h, right.has(i) ? x + w - 3 : x, y, right.has(i) ? { align: 'right' } : undefined)
      x += w
    })
    y += 4.5
  }
  const tableRow = (cols: [string, number][], cells: string[], right: Set<number>, size = 8) => {
    font(size)
    const wrapped = cells.map((c, i) => pdf.splitTextToSize(c || '', cols[i][1] - 3) as string[])
    const h = Math.max(...wrapped.map((w) => w.length)) * 3.5 + 1.5
    if (y + h > bottom) {
      newPage()
      tableHead(cols, right)
      font(size)
    }
    color(INK)
    let x = M + 1.5
    wrapped.forEach((w, i) => {
      pdf.text(w, right.has(i) ? x + cols[i][1] - 3 : x, y, right.has(i) ? { align: 'right' } : undefined)
      x += cols[i][1]
    })
    pdf.setDrawColor(...LINE)
    pdf.setLineWidth(0.2)
    pdf.line(M, y + h - 3.2, W - M, y + h - 3.2)
    y += h
  }
  const tRight = new Set([4])
  tableHead(tCols, tRight)
  for (const t of input.terms) {
    tableRow(
      tCols,
      [
        day(t.effective_from),
        t.effective_to ? day(t.effective_to) : 'present',
        t.role_title,
        engagementText(t),
        `${t.currency} ${money(Number(t.monthly_rate) || 0)}`,
        [t.nomination_date ? day(t.nomination_date) : '', t.nomination_ref].filter(Boolean).join(', '),
      ],
      tRight,
    )
  }
  y += 3

  // Invoices
  section('Invoices issued for this person')
  const iCols: [string, number][] = [
    ['Document', 30],
    ['Date', 25],
    ['Service period', 38],
    ['Role as invoiced', 58],
    ['Excl. VAT', 26],
    ['VAT', 20],
    ['Total', 26],
    ['Payment received (bank ref.)', width - 223],
  ]
  const iRight = new Set([4, 5, 6])
  tableHead(iCols, iRight)
  if (!input.rows.length) {
    font(8)
    color(MUTED)
    pdf.text('No invoices with an RR number bill this person yet.', M + 1.5, y)
    y += 5
  }
  for (const r of input.rows) {
    const doc = r.kind === 'credit_note' ? `${r.ref}\nCredit note on ${r.creditsRef}` : r.ref
    const paid = r.payments.length
      ? r.payments
          .map(
            (p) =>
              `${day(p.date)}, ${r.currency} ${money(p.amount)}${p.bank_reference ? `, ref ${p.bank_reference}` : ''}`,
          )
          .join('\n')
      : r.kind === 'credit_note'
        ? ''
        : 'Not paid yet'
    tableRow(
      iCols,
      [
        doc,
        day(r.date),
        r.periodStart && r.periodEnd ? periodRangeLabel(r.periodStart, r.periodEnd) : '',
        r.role,
        `${r.currency} ${money(r.net)}`,
        money(r.vat),
        money(r.total),
        paid,
      ],
      iRight,
    )
  }
  for (const t of historyTotals(input.rows)) {
    room(6)
    font(8, 'bold')
    color(INK)
    let x = M + 1.5
    const cells = ['Total', '', '', '', `${t.currency} ${money(t.net)}`, money(t.vat), money(t.total), '']
    cells.forEach((c, i) => {
      if (c) pdf.text(c, iRight.has(i) ? x + iCols[i][1] - 3 : x, y, iRight.has(i) ? { align: 'right' } : undefined)
      x += iCols[i][1]
    })
    y += 5
  }
  y += 2
  room(16)
  font(7.5)
  color(MUTED)
  const note = pdf.splitTextToSize(
    `Amounts are exactly as on the tax invoices and credit notes listed, for the lines that bill ${input.person.full_legal_name}. ` +
      `Payments are those received against each invoice as a whole. ${input.annexNote}`,
    width,
  ) as string[]
  pdf.text(note, M, y)
  y += note.length * 3.4 + 2

  // Signed contract annex, one page per contract page, at its own orientation.
  input.annex.forEach((p, i) => {
    const landscape = p.width > p.height
    pdf.addPage('a4', landscape ? 'landscape' : 'portrait')
    const pw = landscape ? 297 : 210
    const ph = landscape ? 210 : 297
    font(7)
    color(MUTED)
    pdf.text(`Annex: signed contract ${input.contract.number}, page ${i + 1} of ${input.annex.length}`, pw / 2, 6, {
      align: 'center',
    })
    const scale = Math.min((pw - 16) / p.width, (ph - 20) / p.height)
    const w = p.width * scale
    const h = p.height * scale
    pdf.addImage(p.dataUrl, 'JPEG', (pw - w) / 2, 9 + (ph - 20 - h) / 2, w, h)
  })

  // Footer on every page
  const pages = pdf.getNumberOfPages()
  for (let i = 1; i <= pages; i++) {
    pdf.setPage(i)
    const pw = pdf.internal.pageSize.getWidth()
    const ph = pdf.internal.pageSize.getHeight()
    font(7)
    color(MUTED)
    pdf.text(
      `${input.company.name} · Service history of ${input.person.full_legal_name} · Prepared ${day(input.generatedOn)}${input.generatedBy ? ` by ${input.generatedBy}` : ''}`,
      8,
      ph - 6,
    )
    pdf.text(`Page ${i} of ${pages}`, pw - 8, ph - 6, { align: 'right' })
  }
  return pdf
}
