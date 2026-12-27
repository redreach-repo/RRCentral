/**
 * What the Import Data hub can bring in, and the fields of each. Aliases are
 * the column names people commonly use (English, plus a few Arabic words
 * common in UAE spreadsheets), so most files map with no clicks.
 */

export type ImportTargetId = 'clients' | 'contacts' | 'products' | 'deals'
export type FieldType = 'text' | 'email' | 'phone' | 'number' | 'date' | 'url'

export type ImportField = {
  key: string
  label: string
  type: FieldType
  required?: boolean
  aliases: string[]
}

export type ImportTarget = {
  id: ImportTargetId
  label: string
  description: string
  table: 'clients' | 'products' | 'crm'
  fields: ImportField[]
  /** Example row for the downloadable template. */
  example: Record<string, string>
}

const COMPANY_ALIASES = ['company', 'company name', 'client', 'client name', 'customer', 'customer name', 'organisation', 'organization', 'account', 'account name', 'business name', 'firm', 'party', 'الشركة', 'اسم الشركة']
const CONTACT_ALIASES = ['contact', 'contact name', 'contact person', 'primary contact', 'name', 'full name', 'person', 'attention', 'attn', 'الاسم']
const EMAIL_ALIASES = ['email', 'e-mail', 'email address', 'mail', 'contact email', 'work email', 'البريد']
const MOBILE_ALIASES = ['mobile', 'mobile number', 'mobile no', 'cell', 'cell phone', 'whatsapp', 'whatsapp number', 'phone', 'phone number', 'tel', 'telephone', 'contact number', 'الهاتف', 'الجوال']
const NOTES_ALIASES = ['notes', 'note', 'remarks', 'comments', 'comment', 'description', 'details', 'ملاحظات']

export const IMPORT_TARGETS: ImportTarget[] = [
  {
    id: 'clients',
    label: 'Clients',
    description: 'Companies you sell to, with their main contact, TRN and address.',
    table: 'clients',
    fields: [
      { key: 'company_name', label: 'Company name', type: 'text', required: true, aliases: COMPANY_ALIASES },
      { key: 'primary_contact', label: 'Primary contact', type: 'text', aliases: CONTACT_ALIASES },
      { key: 'email', label: 'Email', type: 'email', aliases: EMAIL_ALIASES },
      { key: 'mobile', label: 'Mobile', type: 'phone', aliases: MOBILE_ALIASES },
      { key: 'office', label: 'Office phone', type: 'phone', aliases: ['office', 'office phone', 'office number', 'landline', 'land line', 'fax'] },
      { key: 'address', label: 'Address', type: 'text', aliases: ['address', 'location', 'city', 'emirate', 'billing address', 'street', 'po box', 'العنوان'] },
      { key: 'trn', label: 'TRN', type: 'text', aliases: ['trn', 'tax registration number', 'vat number', 'vat no', 'vat reg', 'tax number', 'tax id', 'trn number'] },
      { key: 'website', label: 'Website', type: 'url', aliases: ['website', 'web', 'url', 'site', 'domain'] },
      { key: 'company_owner', label: 'Business owner', type: 'text', aliases: ['owner', 'company owner', 'proprietor', 'business owner', 'md', 'managing director', 'ceo'] },
      { key: 'notes', label: 'Notes', type: 'text', aliases: NOTES_ALIASES },
    ],
    example: { company_name: 'Blue Dune Trading LLC', primary_contact: 'Sara Khan', email: 'sara@bluedune.ae', mobile: '+971 50 123 4567', office: '+971 4 123 4567', address: 'Office 12, Al Quoz, Dubai', trn: '100123456700003', website: 'bluedune.ae', company_owner: 'Omar Khan', notes: 'Pays in 30 days' },
  },
  {
    id: 'contacts',
    label: 'Contacts',
    description: 'People at your clients. Each is added to the client with the same company name (the client is created if missing).',
    table: 'clients',
    fields: [
      { key: 'company_name', label: 'Company name', type: 'text', required: true, aliases: COMPANY_ALIASES },
      { key: 'name', label: 'Contact name', type: 'text', required: true, aliases: CONTACT_ALIASES },
      { key: 'email', label: 'Email', type: 'email', aliases: EMAIL_ALIASES },
      { key: 'phone', label: 'Phone', type: 'phone', aliases: MOBILE_ALIASES },
      { key: 'role', label: 'Job title', type: 'text', aliases: ['role', 'title', 'job title', 'position', 'designation', 'department', 'المسمى'] },
    ],
    example: { company_name: 'Blue Dune Trading LLC', name: 'Ahmed Ali', email: 'ahmed@bluedune.ae', phone: '+971 55 765 4321', role: 'Procurement manager' },
  },
  {
    id: 'products',
    label: 'Catalog and products',
    description: 'What you sell: SKU, name, price, cost and unit.',
    table: 'products',
    fields: [
      { key: 'name', label: 'Product name', type: 'text', required: true, aliases: ['name', 'product', 'product name', 'item', 'item name', 'description', 'item description', 'service', 'المنتج'] },
      { key: 'sku', label: 'SKU or code', type: 'text', aliases: ['sku', 'code', 'item code', 'product code', 'part number', 'part no', 'ref', 'reference', 'barcode'] },
      { key: 'unit_price', label: 'Selling price', type: 'number', aliases: ['price', 'unit price', 'selling price', 'sale price', 'rate', 'list price', 'amount', 'السعر'] },
      { key: 'unit_cost', label: 'Cost', type: 'number', aliases: ['cost', 'unit cost', 'purchase price', 'buying price', 'cost price'] },
      { key: 'unit', label: 'Unit', type: 'text', aliases: ['unit', 'uom', 'unit of measure', 'units'] },
      { key: 'stock_on_hand', label: 'Stock on hand', type: 'number', aliases: ['stock', 'qty', 'quantity', 'on hand', 'stock on hand', 'inventory', 'available'] },
      { key: 'notes', label: 'Notes', type: 'text', aliases: ['notes', 'remarks', 'comments', 'specs', 'specification'] },
    ],
    example: { name: 'Polo shirt, navy, 220 gsm', sku: 'POLO-NVY-220', unit_price: '45.00', unit_cost: '22.50', unit: 'pcs', stock_on_hand: '120', notes: 'Embroidery extra' },
  },
  {
    id: 'deals',
    label: 'Open deals and leads',
    description: 'Your pipeline: who, what stage, the next step and when to follow up.',
    table: 'crm',
    fields: [
      { key: 'company_name', label: 'Company name', type: 'text', required: true, aliases: [...COMPANY_ALIASES, 'lead', 'prospect', 'deal', 'opportunity'] },
      { key: 'primary_contact', label: 'Contact', type: 'text', aliases: CONTACT_ALIASES },
      { key: 'email_phone', label: 'Email', type: 'email', aliases: EMAIL_ALIASES },
      { key: 'mobile_number', label: 'Mobile', type: 'phone', aliases: MOBILE_ALIASES },
      { key: 'pipeline_stage', label: 'Stage', type: 'text', aliases: ['stage', 'status', 'pipeline stage', 'deal stage', 'phase'] },
      { key: 'next_action', label: 'Next step', type: 'text', aliases: ['next step', 'next action', 'action', 'to do', 'todo', 'next'] },
      { key: 'follow_up_date', label: 'Follow-up date', type: 'date', aliases: ['follow up', 'follow up date', 'followup', 'next date', 'due', 'due date', 'reminder', 'close date', 'expected close'] },
      { key: 'owner', label: 'Salesperson', type: 'text', aliases: ['owner', 'salesperson', 'sales person', 'rep', 'sales rep', 'assigned to', 'account manager'] },
      { key: 'notes', label: 'Notes', type: 'text', aliases: [...NOTES_ALIASES, 'value', 'deal value', 'amount'] },
    ],
    example: { company_name: 'Green Cement Industries', primary_contact: 'Rami Haddad', email_phone: 'rami@greencement.ae', mobile_number: '+971 52 000 1122', pipeline_stage: 'Quoted', next_action: 'Call about revised price', follow_up_date: '2027-01-10', owner: 'Jacob', notes: 'Approx 25,000 AED' },
  },
]

export function importTarget(id: ImportTargetId): ImportTarget {
  return IMPORT_TARGETS.find((t) => t.id === id) as ImportTarget
}
