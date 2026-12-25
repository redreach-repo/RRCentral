import { z } from 'zod'
import { DIVISIONS } from './config'

/** Sales collateral library (HighMast Phase 2E). */
export type CollateralCategory =
  | 'brochure'
  | 'case_study'
  | 'presentation'
  | 'price_list'
  | 'company_profile'
  | 'datasheet'
  | 'certificate'
  | 'video'
  | 'other'

export const COLLATERAL_CATEGORIES: { id: CollateralCategory; label: string }[] = [
  { id: 'brochure', label: 'Brochure' },
  { id: 'case_study', label: 'Case study' },
  { id: 'presentation', label: 'Presentation' },
  { id: 'price_list', label: 'Price list' },
  { id: 'company_profile', label: 'Company profile' },
  { id: 'datasheet', label: 'Datasheet' },
  { id: 'certificate', label: 'Certificate' },
  { id: 'video', label: 'Video' },
  { id: 'other', label: 'Other' },
]

export type SalesCollateral = {
  id: string
  tenant_id?: string
  title: string
  category: CollateralCategory
  divisions: string[]
  tags: string[]
  file_url: string
  description: string
  review_on: string | null
  created_by: string
  created_at: string
  updated_at: string
  deleted_at: string | null
}

export function collateralCategoryLabel(c: string): string {
  return COLLATERAL_CATEGORIES.find((x) => x.id === c)?.label || c
}

export function divisionLabel(code: string): string {
  const d = DIVISIONS.find((x) => x.code === code)
  return d ? d.brand : code
}

export function parseTags(raw: string): string[] {
  return [...new Set(raw.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 20)
}

const schema = z.object({
  title: z.string().trim().min(1, 'Give it a title.').max(200, 'Keep the title under 200 characters.'),
  category: z.enum(COLLATERAL_CATEGORIES.map((c) => c.id) as [CollateralCategory, ...CollateralCategory[]]),
  divisions: z.array(z.string()).max(20),
  tags: z.string(),
  file_url: z
    .string()
    .trim()
    .refine((v) => v === '' || /^https:\/\//i.test(v), 'Paste an https link (Google Drive or similar).'),
  description: z.string().max(2000, 'Keep the description under 2,000 characters.'),
  review_on: z
    .string()
    .refine((v) => v === '' || /^\d{4}-\d{2}-\d{2}$/.test(v), 'The review date is not a date.'),
})

export type CollateralForm = z.input<typeof schema>

export function emptyCollateralForm(): CollateralForm {
  return { title: '', category: 'brochure', divisions: [], tags: '', file_url: '', description: '', review_on: '' }
}

export function parseCollateralForm(
  f: CollateralForm,
): { ok: true; row: Pick<SalesCollateral, 'title' | 'category' | 'divisions' | 'tags' | 'file_url' | 'description' | 'review_on'> } | { ok: false; error: string } {
  const r = schema.safeParse(f)
  if (!r.success) return { ok: false, error: r.error.issues[0]?.message || 'Check the form.' }
  return {
    ok: true,
    row: {
      title: r.data.title,
      category: r.data.category,
      divisions: r.data.divisions.filter((d) => DIVISIONS.some((x) => x.code === d)),
      tags: parseTags(r.data.tags),
      file_url: r.data.file_url,
      description: r.data.description.trim(),
      review_on: r.data.review_on || null,
    },
  }
}

/** Search box + category + division filter. */
export function filterCollateral(
  rows: SalesCollateral[],
  f: { q?: string; category?: string; division?: string },
): SalesCollateral[] {
  const q = (f.q || '').trim().toLowerCase()
  return rows.filter((r) => {
    if (f.category && r.category !== f.category) return false
    if (f.division && !r.divisions.includes(f.division)) return false
    if (!q) return true
    return [r.title, r.description, ...r.tags].some((t) => t.toLowerCase().includes(q))
  })
}
