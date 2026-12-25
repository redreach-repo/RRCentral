import type { CompanyDocumentCategory } from './types'

/** Company paper categories (pure: also bundled into the daily-digest function). */
export const COMPANY_DOC_CATEGORIES: {
  id: CompanyDocumentCategory
  label: string
  hint: string
}[] = [
  { id: 'trade_license', label: 'Trade licence', hint: 'Commercial / trade licence' },
  { id: 'vat_certificate', label: 'VAT certificate', hint: 'Tax registration certificate' },
  { id: 'chamber_certificate', label: 'Chamber certificate', hint: 'Chamber of commerce' },
  { id: 'insurance', label: 'Insurance', hint: 'Company insurance policies' },
  { id: 'memorandum', label: 'MOA / AOA', hint: 'Memorandum or articles of association' },
  { id: 'other', label: 'Other', hint: 'Other company papers' },
]

export function companyDocCategoryLabel(category: string): string {
  return COMPANY_DOC_CATEGORIES.find((c) => c.id === category)?.label || category
}
