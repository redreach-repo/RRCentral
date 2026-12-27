/**
 * App sidebar module manifests (M1). Layout renders these; edit here, not in Layout.tsx.
 */
import {
  FileUp,
  Activity,
  Plug,
  MessageCircle,
  Archive,
  Banknote,
  BarChart3,
  BookOpen,
  Boxes,
  Briefcase,
  Bug,
  Building2,
  CalendarClock,
  CalendarDays,
  ClipboardList,
  Clock,
  DraftingCompass,
  HardHat,
  Contact,
  CopyCheck,
  FileBarChart,
  FileSignature,
  FileText,
  FolderOpen,
  Gauge,
  Globe,
  HandCoins,
  Handshake,
  HeartPulse,
  Inbox,
  CheckCheck,
  KeyRound,
  Layers,
  LayoutDashboard,
  Megaphone,
  LayoutTemplate,
  LifeBuoy,
  MessageSquareWarning,
  Package,
  FlaskConical,
  Palette,
  PhoneCall,
  Plane,
  Receipt,
  Hourglass,
  MessagesSquare,
  ScrollText,
  Send,
  Settings,
  ShieldCheck,
  Target,
  TrendingUp,
  Truck,
  Users,
  Wallet,
  Wrench,
  CreditCard,
  UserRound,
  ListChecks,
} from 'lucide-react'
import { WorshipHubIcon } from '../components/worshiphub/WorshipHubIcon'
import { shouldHidePipelineDetailNavItem } from '../lib/pipelineDetailNav'
import { roleAtLeast } from '../lib/permissions'
import { isPageHidden } from '../lib/hiddenPages'
import type { UserRole } from '../lib/types'
import { modulesEnabled, parseModuleFlags, type ModuleManifest, type ModuleNavItem } from './registry'
import { EXTENSION_MODULES } from './extensions'
import { mergeExtensionNav } from './extensions/collect'

/**
 * Sidebar, regrouped Dec 2026 by job: Home links at the top, then Clients and
 * inbox, Sales, Client care, Delivery and projects, Contracts, Money, People
 * and HR, Settings and admin.
 * Every page lives in exactly one group (nav.test.ts checks this).
 *
 * The Settings > Modules switches still work page by page: each link carries
 * the `flag` of the switch that used to hide it (sales, documents, clients,
 * delivery, ops, finance, hr, payroll, marketing, saasBilling, industryPacks),
 * and a group with no links left disappears on its own.
 */
const CORE_MODULES: ModuleManifest[] = [
  {
    id: 'overview',
    label: 'Home',
    icon: LayoutDashboard,
    /** Plain links at the top, no group heading. */
    flat: true,
    items: [
      { to: '/app', label: 'Dashboard', icon: LayoutDashboard, end: true, flag: 'overview' },
      { to: '/my-space', label: 'My Space', icon: UserRound, flag: 'overview' },
      { to: '/inbox', label: 'Approvals and tasks', icon: CheckCheck, flag: 'overview' },
      { to: '/guide', label: 'Guide', icon: BookOpen, flag: 'overview' },
    ],
  },
  {
    /** Who you work with: mail, follow-ups and client records. Mail joins from modules/extensions/mail. */
    id: 'connect',
    label: 'Clients and inbox',
    icon: Inbox,
    items: [
      { to: '/follow-ups', label: 'Follow-ups and calendar', icon: CalendarClock, flag: 'sales' },
      { to: '/accounts', label: 'Clients and contacts', icon: Contact, forStaff: true, flag: 'clients' },
      { to: '/clients', label: 'Client records', icon: Building2, flag: 'documents' },
      { to: '/whatsapp', label: 'WhatsApp inbox', icon: MessageCircle, forStaff: true, flag: 'clients' },
    ],
  },
  {
    id: 'sales',
    label: 'Sales',
    icon: TrendingUp,
    items: [
      { to: '/quick-add', label: 'Quick add', icon: PhoneCall, minRole: 'sales', section: 'Work', flag: 'sales' },
      { to: '/sales-desk', label: 'Sales Desk', icon: Target, minRole: 'sales', section: 'Work', flag: 'sales' },
      { to: '/deals', label: 'Pipeline', icon: Briefcase, forStaff: true, section: 'Work', flag: 'sales' },
      { to: '/crm', label: 'My Day', icon: Users, section: 'Work', flag: 'sales' },
      { to: '/sales', label: 'AI CRM detail', icon: TrendingUp, minRole: 'sales', section: 'Work', flag: 'sales' },
      { to: '/ctrm', label: 'CTRM detail', icon: Handshake, minRole: 'sales', section: 'Work', flag: 'sales' },
      { to: '/quotations', label: 'Quotations', icon: FileText, section: 'Quotes and orders', flag: 'documents' },
      { to: '/quote-followup', label: 'Quote follow-up', icon: MessagesSquare, section: 'Quotes and orders', flag: 'documents' },
      { to: '/client-pos', label: 'Client POs', icon: ClipboardList, section: 'Quotes and orders', flag: 'documents' },
      { to: '/marketing', label: 'Campaigns', icon: Megaphone, minRole: 'manager', section: 'Marketing', flag: 'marketing' },
    ],
  },
  {
    /** Looking after existing clients. Uniform sizes joins from modules/extensions/client-uniforms. */
    id: 'care',
    label: 'Client care',
    icon: LifeBuoy,
    items: [
      { to: '/support', label: 'Support tickets', icon: LifeBuoy, forStaff: true, flag: 'clients' },
      { to: '/ctrm-issues', label: 'CTRM issues', icon: MessageSquareWarning, forStaff: true, flag: 'clients' },
      { to: '/client-health', label: 'Client health', icon: HeartPulse, forStaff: true, flag: 'clients' },
      { to: '/client-reports', label: 'Monthly reports', icon: FileBarChart, forStaff: true, flag: 'clients' },
      { to: '/client-updates', label: 'Weekly updates', icon: Send, forStaff: true, flag: 'clients' },
    ],
  },
  {
    id: 'ops',
    label: 'Delivery and projects',
    icon: Wrench,
    items: [
      { to: '/products', label: 'WorshipHub', icon: WorshipHubIcon, forStaff: true, section: 'Delivery', flag: 'delivery' },
      { to: '/delivery-settings', label: 'Packages', icon: Package, minRole: 'manager', section: 'Delivery', flag: 'delivery' },
      { to: '/build-templates', label: 'Build templates', icon: ClipboardList, forStaff: true, section: 'Delivery', flag: 'delivery' },
      { to: '/delivery-notes', label: 'Delivery notes', icon: Truck, section: 'Delivery', flag: 'documents' },
      { to: '/samples', label: 'Samples', icon: FlaskConical, minRole: 'sales', section: 'Delivery', flag: 'documents' },
      { to: '/projects', label: 'Projects', icon: Briefcase, minRole: 'sales', section: 'Projects', flag: 'ops' },
      { to: '/construction-sites', label: 'Sites', icon: HardHat, minRole: 'manager', section: 'Projects', flag: 'ops' },
      { to: '/eng-register', label: 'Eng register', icon: DraftingCompass, minRole: 'manager', section: 'Projects', flag: 'ops' },
      { to: '/app/wanders', label: 'Wanders', icon: Plane, section: 'Projects', flag: 'ops' },
      { to: '/catalog', label: 'Catalog', icon: Package, section: 'Stock and buying', flag: 'ops', money: true },
      { to: '/inventory', label: 'Inventory', icon: Boxes, section: 'Stock and buying', flag: 'ops', money: true },
      { to: '/purchase-orders', label: 'Purchase orders', icon: Truck, section: 'Stock and buying', flag: 'ops', money: true },
      { to: '/templates', label: 'Templates', icon: LayoutTemplate, section: 'Web and files', flag: 'ops' },
      { to: '/domains', label: 'Domains', icon: Globe, section: 'Web and files', flag: 'ops' },
      { to: '/customer-files', label: 'Google Drive', icon: FolderOpen, section: 'Web and files', flag: 'documents' },
    ],
  },
  {
    /** Agreements, templates and the contract vault. */
    id: 'contracts',
    label: 'Contracts',
    icon: FileSignature,
    items: [
      { to: '/agreements', label: 'Agreements', icon: FileSignature, forStaff: true, flag: 'delivery' },
      { to: '/vault', label: 'Vault and renewals', icon: Archive, minRole: 'sales', flag: 'delivery' },
      { to: '/obligations', label: 'Obligations', icon: ClipboardList, forStaff: true, flag: 'delivery' },
      { to: '/agreement-template', label: 'Agreement template', icon: ScrollText, forStaff: true, flag: 'delivery' },
      { to: '/nda-template', label: 'NDA template', icon: FileSignature, forStaff: true, flag: 'delivery' },
      { to: '/clause-library', label: 'Clause library', icon: ScrollText, forStaff: true, flag: 'delivery' },
    ],
  },
  {
    id: 'finance',
    label: 'Money',
    icon: Banknote,
    items: [
      { to: '/invoices', label: 'Invoices', icon: Receipt, section: 'Money in', flag: 'documents' },
      { to: '/service-contracts', label: 'Service contracts', icon: FileSignature, section: 'Money in', flag: 'documents', money: true },
      { to: '/receivables', label: 'Aging and chasing', icon: Hourglass, section: 'Money in', flag: 'documents', money: true },
      { to: '/payments', label: 'Payments', icon: Banknote, section: 'Money in', flag: 'finance', money: true },
      { to: '/expenses', label: 'Expenses', icon: Wallet, section: 'Money out', flag: 'finance', money: true },
      { to: '/vendors', label: 'Vendors', icon: Building2, section: 'Money out', flag: 'finance', money: true },
      { to: '/supplier-advances', label: 'Supplier advances', icon: HandCoins, section: 'Money out', flag: 'finance', money: true },
      { to: '/ledger', label: 'Ledger', icon: BookOpen, minRole: 'manager', section: 'Books and reports', flag: 'finance', money: true },
      { to: '/reports', label: 'Reports', icon: BarChart3, section: 'Books and reports', flag: 'finance', money: true },
      { to: '/mrr', label: 'MRR', icon: TrendingUp, minRole: 'manager', section: 'Books and reports', flag: 'finance', money: true },
      { to: '/insights', label: 'Utilisation', icon: Gauge, minRole: 'manager', section: 'Books and reports', flag: 'finance', money: true },
      { to: '/planning-goals', label: 'Goals', icon: Target, minRole: 'manager', section: 'Books and reports', flag: 'finance', money: true },
    ],
  },
  {
    /** Staff records, leave, time and pay (managers and admins). */
    id: 'people',
    label: 'People and HR',
    icon: Users,
    items: [
      { to: '/hr/people', label: 'Staff records', icon: Users, minRole: 'manager', flag: 'hr' },
      { to: '/hr/requests', label: 'Team requests', icon: ListChecks, minRole: 'manager', flag: 'hr' },
      { to: '/hr/leave', label: 'Leave', icon: CalendarDays, minRole: 'manager', flag: 'hr' },
      { to: '/hr/attendance', label: 'Attendance', icon: Clock, minRole: 'manager', flag: 'hr' },
      { to: '/payroll', label: 'Payroll runs', icon: Wallet, minRole: 'manager', flag: 'payroll' },
    ],
  },
  {
    /** Company settings and system tools. AI connector joins System from its extension. */
    id: 'admin',
    label: 'Settings and admin',
    icon: Settings,
    items: [
      {
        to: '/settings#account',
        label: 'My account',
        icon: KeyRound,
        roles: ['manager', 'sales', 'staff', 'viewer'],
        forStaff: true,
        section: 'Company',
      },
      { to: '/settings', label: 'Settings', icon: Settings, minRole: 'admin', section: 'Company' },
      { to: '/settings/integrations', label: 'Integrations', icon: Plug, minRole: 'admin', section: 'Company' },
      { to: '/settings/import', label: 'Import data', icon: FileUp, minRole: 'manager', section: 'Company' },
      { to: '/approvals', label: 'Approvals', icon: ShieldCheck, minRole: 'manager', section: 'Company' },
      // AI approvals joins Company from modules/extensions/ai-approvals.
      { to: '/theme-studio', label: 'Theme studio', icon: Palette, minRole: 'admin', section: 'Company' },
      { to: '/saas-billing', label: 'HighMast plan', icon: CreditCard, minRole: 'admin', section: 'Company', flag: 'saasBilling' },
      { to: '/industry-packs', label: 'Industry packs', icon: Layers, minRole: 'admin', section: 'Company', flag: 'industryPacks' },
      { to: '/country-packs', label: 'Country packs', icon: Globe, minRole: 'admin', section: 'Company', flag: 'industryPacks' },
      { to: '/public-api', label: 'API and webhooks', icon: KeyRound, minRole: 'admin', section: 'System' },
      { to: '/audit-log', label: 'Audit and compliance', icon: ShieldCheck, minRole: 'admin', section: 'System' },
      { to: '/deletion-log', label: 'Deletion log', icon: ShieldCheck, minRole: 'manager', section: 'System' },
      { to: '/dsr', label: 'Data requests', icon: ShieldCheck, minRole: 'admin', section: 'System' },
      { to: '/duplicates', label: 'Duplicates', icon: CopyCheck, minRole: 'manager', section: 'System', flag: 'finance' },
      { to: '/app-errors', label: 'App errors', icon: Bug, minRole: 'admin', section: 'System' },
      { to: '/system-check', label: 'System check', icon: Activity, minRole: 'admin', section: 'System' },
    ],
  },
]

/** Core groups, then gap plan modules from modules/extensions (docs/MODULE_BUILD_PLAN.md). */
export const APP_MODULES: ModuleManifest[] = mergeExtensionNav(CORE_MODULES, EXTENSION_MODULES)

/** Topbar titles that differ from the short nav label (longer / more specific). */
const PATH_TITLE_OVERRIDES: { match: (path: string) => boolean; title: string }[] = [
  { match: (p) => p.startsWith('/delivery-settings'), title: 'Packages and rates' },
  { match: (p) => p.startsWith('/agreement-template'), title: 'Agreement template' },
  { match: (p) => p.startsWith('/clause-library'), title: 'Clause library' },
  { match: (p) => p.startsWith('/vault'), title: 'Vault and renewals' },
  { match: (p) => p.startsWith('/obligations'), title: 'Obligations board' },
  { match: (p) => p.startsWith('/agreements'), title: 'Agreements' },
  { match: (p) => p.startsWith('/mrr'), title: 'Monthly recurring revenue' },
  { match: (p) => p.startsWith('/insights'), title: 'Utilisation and profit' },
  { match: (p) => p.startsWith('/about-product'), title: 'About' },
  { match: (p) => p.startsWith('/follow-ups'), title: 'Follow-ups' },
  { match: (p) => p.startsWith('/accounts'), title: 'Accounts' },
]

function navItemPath(to: string): string {
  return to.split('#')[0] || to
}

export function itemMatchesPath(pathname: string, item: ModuleNavItem): boolean {
  const base = navItemPath(item.to)
  if (item.end) return pathname === base
  return pathname === base || pathname.startsWith(`${base}/`)
}

/** Module id whose items cover this path (default sales). */
export function moduleIdForPath(pathname: string, modules: ModuleManifest[] = APP_MODULES): string {
  for (const group of modules) {
    if (group.items.some((item) => itemMatchesPath(pathname, item))) return group.id
  }
  return 'sales'
}

/** Document title / topbar string for the current path. */
export function titleForPath(pathname: string, modules: ModuleManifest[] = APP_MODULES): string | null {
  for (const over of PATH_TITLE_OVERRIDES) {
    if (over.match(pathname)) return over.title
  }
  // Longer paths first so /delivery-settings wins over /delivery-notes-style prefixes when shared.
  const items = modules
    .flatMap((m) => m.items)
    .slice()
    .sort((a, b) => navItemPath(b.to).length - navItemPath(a.to).length)
  for (const item of items) {
    if (itemMatchesPath(pathname, item)) return item.label
  }
  return null
}

export function enabledAppModules(flags: Record<string, boolean> = {}): ModuleManifest[] {
  return modulesEnabled(APP_MODULES, flags)
}

/** Whether a nav item is shown for this role (mirrors Layout / Cmd+K). */
export function navItemVisible(
  item: ModuleNavItem,
  userRole: UserRole,
  settings: Record<string, string | undefined> = {},
  salesLocked = false,
  hiddenPages: readonly string[] = [],
): boolean {
  if (userRole === 'staff' && !item.forStaff) return false
  // Pages an admin hid from this person (Settings, Users). Admins see every page.
  if (userRole !== 'admin' && isPageHidden(item.to, hiddenPages)) return false
  if (item.money && salesLocked) return false
  // Soft-hide must run before minRole — /sales and /ctrm both set minRole: sales.
  if (shouldHidePipelineDetailNavItem(item.to, settings, userRole)) return false
  if (item.roles) return item.roles.includes(userRole)
  if (item.minRole) return roleAtLeast(userRole, item.minRole)
  return true
}

/**
 * Modules after feature flags, with items filtered by role / settings.
 * Empty modules are dropped. Used by Layout and the command palette.
 */
export function visibleAppModules(
  userRole: UserRole,
  settings: Record<string, string | undefined> = {},
  flags?: Record<string, boolean>,
  modules: ModuleManifest[] = APP_MODULES,
  salesLocked = false,
  hiddenPages: readonly string[] = [],
): ModuleManifest[] {
  const resolvedFlags = flags ?? parseModuleFlags(settings)
  return modulesEnabled(modules, resolvedFlags)
    .map((group) => ({
      ...group,
      items: group.items.filter(
        (item) => (!item.flag || resolvedFlags[item.flag] !== false) && navItemVisible(item, userRole, settings, salesLocked, hiddenPages),
      ),
    }))
    .filter((group) => group.items.length > 0)
}

/**
 * Whether this person may open a page by its address (typed or bookmarked).
 * A page that is a sidebar link is allowed when at least one of its links is
 * visible to them (by role, the Sales lock and the pages an admin hid from
 * them; Settings > Modules switches only hide links). Pages that are no sidebar link (detail pages, forms) are allowed:
 * the database decides what they show.
 */
export function pathAllowed(
  pathname: string,
  userRole: UserRole,
  settings: Record<string, string | undefined> = {},
  salesLocked = false,
  modules: ModuleManifest[] = APP_MODULES,
  hiddenPages: readonly string[] = [],
): boolean {
  const path = pathname.replace(/\/+$/, '') || '/'
  const matches = modules.flatMap((m) => m.items).filter((i) => {
    const base = i.to.split('#')[0] || '/'
    return base === path || (base !== '/' && path.startsWith(`${base}/`))
  })
  if (matches.length === 0) return true
  return matches.some((i) => navItemVisible(i, userRole, settings, salesLocked, hiddenPages))
}
