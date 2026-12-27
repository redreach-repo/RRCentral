import { Suspense } from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  Bell,
  CheckCheck,
  LayoutDashboard,
  Menu,
  MoreHorizontal,
  Plus,
  Sparkles,
  Target,
  UserRound,
  Search,
  Timer,
  X,
  LogOut,
  ChevronDown,
  Moon,
  Sun,
  Monitor,
  Star,
} from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useSettings } from '../contexts/SettingsContext'
import { useTenant } from '../contexts/TenantContext'
import { useTheme } from '../contexts/ThemeContext'
import { useI18n } from '../contexts/I18nContext'
import { PRODUCT, productAssetUrls } from '../lib/product'
import type { ThemeMode } from '../lib/themeMode'
import { useFollowUpReminders } from '../hooks/useFollowUpReminders'
import { useContractBillingSync } from '../hooks/useContractBillingSync'
import { useFridayHoursReminder } from '../hooks/useFridayHoursReminder'
import { useRunningTimer } from '../hooks/useRunningTimer'
import { elapsedLabel } from '../lib/timeTracking'
import { useRecurringDeductionsSync } from '../hooks/useRecurringDeductionsSync'
import { usePhoneShell } from '../hooks/useMediaQuery'
import { can, roleAtLeast } from '../lib/permissions'
import { navItemKey, navModuleKey, navSectionKey, translateNavLabel } from '../lib/navI18n'
import { isPageHidden } from '../lib/hiddenPages'
import {
  APP_MODULES,
  itemMatchesPath,
  moduleIdForPath,
  pathAllowed,
  titleForPath,
  visibleAppModules,
} from '../modules/nav'
import { useToast } from '../contexts/ToastContext'
import { CSV_EXPORT_BLOCKED_EVENT, CSV_EXPORT_BLOCKED_MESSAGE } from '../lib/exportPolicy'
import NoAccessPage from './NoAccessPage'
import CompanyMark from './CompanyMark'
import { resolveLogoUrl } from '../lib/brand'
import CommandPalette from './CommandPalette'
import DemoPresenterChrome from './DemoPresenterChrome'
import ErrorBoundary from './ErrorBoundary'
import RouteAnnouncer from './RouteAnnouncer'
import { isDemoBuild } from '../lib/demo/demoMode'
import { rememberRecentPath } from '../lib/recentPages'
import QuickActionSheet from './mobile/QuickActionSheet'
import CopilotDrawer from './copilot/CopilotDrawer'
import DemoTenantBanner from './phase4/DemoTenantBanner'
import OfflineBanner from './mobile/OfflineBanner'
import { openCopilot, phoneTabsFor, quickActionsFor, type PhoneTabId } from '../lib/mobileShell'
import { watchTables } from '../lib/mobileCards'
import { matchesNavQuery, navSearchText, readPins, togglePin, writePins } from '../lib/navPins'
import type { ModuleManifest, ModuleNavItem } from '../modules/registry'
import styles from './Layout.module.css'
import '../styles/mobile.css'

const highmastAssets = productAssetUrls(import.meta.env.BASE_URL)
const THEME_CYCLE: ThemeMode[] = ['system', 'light', 'dark']

const NAV_SECTION_KEY = 'rrcentral_nav_section'

/** Tile colour per sidebar group and Home link (macOS style icon tiles). */
const GROUP_TONE: Record<string, string> = {
  connect: 'blue',
  sales: 'red',
  care: 'teal',
  ops: 'orange',
  contracts: 'indigo',
  finance: 'green',
  people: 'purple',
  admin: 'grey',
}
const TOP_LINK_TONES = ['indigo', 'teal', 'orange', 'purple', 'blue', 'green']

/** Shortcut hint for the search field: the Command key on Apple devices. */
const SHORTCUT_HINT =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent)
    ? '\u2318K'
    : 'Ctrl K'

/** Phase 4A phone bar icons (labels and routes come from lib/mobileShell.ts). */
const PHONE_TAB_ICONS: Record<Exclude<PhoneTabId, 'more'>, typeof LayoutDashboard> = {
  home: LayoutDashboard,
  'sales-desk': Target,
  inbox: CheckCheck,
  'my-space': UserRound,
}

function isPhonePrimaryActive(pathname: string, to: string, end?: boolean): boolean {
  if (end) return pathname === to
  return pathname === to || pathname.startsWith(`${to}/`)
}

function readSavedSection(): string | null {
  try {
    return localStorage.getItem(NAV_SECTION_KEY)
  } catch {
    return null
  }
}

function writeSavedSection(id: string) {
  try {
    localStorage.setItem(NAV_SECTION_KEY, id)
  } catch {
    /* ignore */
  }
}

export default function Layout() {
  const { user, userRole, membershipRole, signOut, isLocalMode, salesLocked, hiddenPages } = useAuth()
  const { settings } = useSettings()
  const { showToast } = useToast()
  const {
    companies,
    activeCompanyId,
    setActiveCompanyId,
    activeCompany,
    businessUnits,
    activeBusinessUnitId,
    setActiveBusinessUnitId,
    activeBusinessUnit,
  } = useTenant()
  const { mode, setMode } = useTheme()
  const { t } = useI18n()
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const companyLabel =
    activeBusinessUnit?.name ||
    activeCompany?.name ||
    settings.companyName ||
    settings.brand ||
    PRODUCT.name
  // Only the default company uses the logo from Settings (or the Red Reach
  // logo); other companies have no logo yet, so they get an initials tile.
  const markName = activeCompany?.name || settings.companyName || settings.brand || PRODUCT.name
  const markLogo =
    !activeCompany || activeCompany.is_default ? resolveLogoUrl(settings.logoUrl, markName) : null
  const [commandOpen, setCommandOpen] = useState(false)
  const location = useLocation()
  const navigate = useNavigate()
  const phoneShell = usePhoneShell()
  const reminders = useFollowUpReminders(user?.email)
  const { timer, now } = useRunningTimer(user?.email)
  useFridayHoursReminder(Boolean(user) && userRole !== 'viewer', reminders.permission)
  // Both write company money (contract invoices, expenses): never for a locked Sales user.
  useContractBillingSync(Boolean(user) && can(userRole, 'delivery.contracts') && !salesLocked)
  useRecurringDeductionsSync(Boolean(user) && roleAtLeast(userRole, 'sales') && !salesLocked)
  const routeAllowed = useMemo(
    () => (to: string) =>
      (userRole === 'admin' || !isPageHidden(to, hiddenPages)) &&
      pathAllowed(to, userRole, settings, salesLocked, undefined, hiddenPages),
    [userRole, hiddenPages, settings, salesLocked],
  )
  const phoneNav = useMemo(
    () => phoneTabsFor(routeAllowed).map((t) => ({ ...t, icon: PHONE_TAB_ICONS[t.id as Exclude<PhoneTabId, 'more'>] })),
    [routeAllowed],
  )
  const quickActions = useMemo(() => quickActionsFor(userRole, routeAllowed), [userRole, routeAllowed])
  const [quickOpen, setQuickOpen] = useState(false)
  const mainRef = useRef<HTMLElement>(null)
  // Phone card layout for wide tables (styles/mobile.css applies it under 768px only).
  useEffect(() => {
    const root = mainRef.current
    if (!phoneShell || !root) return
    return watchTables(root)
  }, [phoneShell])

  const visibleGroups = useMemo(
    () => visibleAppModules(userRole, settings, undefined, undefined, salesLocked, hiddenPages),
    [userRole, settings, salesLocked, hiddenPages],
  )
  // The Sales lock and pages an admin hid block typed addresses; otherwise today's behaviour.
  const pageAllowed =
    (!salesLocked && hiddenPages.length === 0) ||
    pathAllowed(location.pathname, userRole, settings, salesLocked, undefined, hiddenPages)

  useEffect(() => {
    const onBlocked = (e: Event) => {
      const message = (e as CustomEvent<{ message?: string }>).detail?.message
      showToast(message || CSV_EXPORT_BLOCKED_MESSAGE, 'error')
    }
    window.addEventListener(CSV_EXPORT_BLOCKED_EVENT, onBlocked)
    return () => window.removeEventListener(CSV_EXPORT_BLOCKED_EVENT, onBlocked)
  }, [showToast])

  const pathSection = moduleIdForPath(location.pathname)
  // One group open at a time, so the sidebar never turns into a long list.
  const [openGroupId, setOpenGroupId] = useState<string | null>(() => {
    const fromPath = moduleIdForPath(location.pathname)
    if (APP_MODULES.some((g) => g.id === fromPath && !g.flat)) return fromPath
    const saved = readSavedSection()
    return saved && APP_MODULES.some((g) => g.id === saved && !g.flat) ? saved : null
  })

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setCommandOpen((open) => !open)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    rememberRecentPath(location.pathname)
  }, [location.pathname])

  useEffect(() => {
    if (!APP_MODULES.some((g) => g.id === pathSection && !g.flat)) return
    writeSavedSection(pathSection)
    setOpenGroupId(pathSection)
  }, [pathSection])

  // Pinned pages (this browser only) and the sidebar's own "Find a page" box.
  const [pins, setPins] = useState<string[]>(() => readPins())
  const [navQuery, setNavQuery] = useState('')
  function onTogglePin(to: string) {
    setPins((prev) => {
      const next = togglePin(prev, to)
      writePins(next)
      return next
    })
  }
  const itemLabel = (item: ModuleNavItem) => translateNavLabel(t, navItemKey(item.to), item.label)
  const groupLabelOf = (group: ModuleManifest) => translateNavLabel(t, navModuleKey(group.id), group.label)
  const allNavItems = visibleGroups.flatMap((group) => group.items.map((item) => ({ item, group })))
  const pinnedItems = pins
    .map((to) => allNavItems.find((x) => x.item.to === to && !x.group.flat))
    .filter((x): x is { item: ModuleNavItem; group: ModuleManifest } => Boolean(x))
  const navResults = navQuery.trim()
    ? allNavItems.filter(({ item, group }) =>
        matchesNavQuery(
          navSearchText(
            itemLabel(item),
            item.label,
            groupLabelOf(group),
            group.label,
            item.section,
            item.section ? translateNavLabel(t, navSectionKey(item.section), item.section) : undefined,
          ),
          navQuery,
        ),
      )
    : []

  function renderNavRow(item: ModuleNavItem, opts: { hint?: string; pinnable?: boolean } = {}) {
    const ItemIcon = item.icon
    const label = itemLabel(item)
    const pinned = pins.includes(item.to)
    return (
      <div className={styles.navRow}>
        <NavLink
          to={item.to}
          end={item.end}
          className={({ isActive }) =>
            `${styles.navItem} ${opts.pinnable === false ? '' : styles.navItemPinnable} ${isActive ? styles.navItemActive : ''}`
          }
          onClick={() => {
            setSidebarOpen(false)
            setNavQuery('')
          }}
        >
          <ItemIcon size={15} strokeWidth={1.75} />
          <span className={styles.navItemText}>
            <span>{label}</span>
            {opts.hint ? <span className={styles.navItemHint}>{opts.hint}</span> : null}
          </span>
          {item.to === '/follow-ups' && reminders.due > 0 && (
            <span className={styles.navBadge} aria-label={`${reminders.due} due`}>
              {reminders.due > 99 ? '99+' : reminders.due}
            </span>
          )}
        </NavLink>
        {opts.pinnable === false ? null : (
          <button
            type="button"
            className={styles.pinBtn}
            data-pinned={pinned || undefined}
            aria-pressed={pinned}
            aria-label={pinned ? `${t('shell.unpin')}: ${label}` : `${t('shell.pin')}: ${label}`}
            title={pinned ? t('shell.unpin') : t('shell.pin')}
            onClick={() => onTogglePin(item.to)}
          >
            <Star size={13} strokeWidth={2} fill={pinned ? 'currentColor' : 'none'} aria-hidden />
          </button>
        )}
      </div>
    )
  }

  function toggleSection(id: string) {
    setOpenGroupId((prev) => (prev === id ? null : id))
    writeSavedSection(id)
  }

  function openReminders() {
    if (reminders.permission === 'default') void reminders.enableNotifications()
    navigate('/follow-ups')
  }

  const pageTitle = (() => {
    if (location.pathname.startsWith('/settings')) {
      return can(userRole, 'settings.manage') ? 'Settings' : 'Account'
    }
    return titleForPath(location.pathname) || companyLabel
  })()

  const hideTopbarTitle =
    [
      '/app',
      '/crm',
      '/deals',
      '/sales',
      '/ctrm',
      '/quotations',
      '/quote-followup',
      '/invoices',
      '/receivables',
      '/client-pos',
      '/delivery-notes',
      '/samples',
      '/follow-ups',
      '/customer-files',
      '/expenses',
      '/vendors',
      '/supplier-advances',
      '/service-contracts',
      '/payments',
      '/catalog',
      '/domains',
      '/templates',
      '/inventory',
      '/support',
      '/reports',
      '/app/wanders',
      '/products',
      '/delivery-settings',
      '/build-templates',
      '/mrr',
      '/insights',
      '/client-health',
      '/client-reports',
      '/client-updates',
      '/duplicates',
      '/audit-log',
      '/deletion-log',
      '/app-errors',
      '/system-check',
    ].includes(location.pathname) || location.pathname.startsWith('/accounts')

  const primaryActive = phoneNav.some((item) =>
    isPhonePrimaryActive(location.pathname, item.to, item.end),
  )

  return (
    <div className={`${styles.shell} ${phoneShell ? styles.shellPhone : ''}`}>
      <a href="#main-content" className="rr-skip-link">
        Skip to main content
      </a>
      <RouteAnnouncer />
      {isLocalMode && (
        <div className={styles.localBanner} role="alert">
          <strong>Local mode.</strong> CRM data stays in Supabase - this browser is empty until you{' '}
          <Link to="/settings#connect-supabase" style={{ color: 'inherit', textDecoration: 'underline' }}>
            Connect Supabase
          </Link>{' '}
          (URL <code>https://pszjylxrpvlumldtptrr.supabase.co</code> + anon key), then{' '}
          <Link to="/settings#google-drive" style={{ color: 'inherit', textDecoration: 'underline' }}>
            Google Drive
          </Link>
          .
        </div>
      )}
      {sidebarOpen && (
        <button
          type="button"
          className={styles.overlay}
          aria-label="Close menu"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <aside className={`${styles.sidebar} ${sidebarOpen ? styles.sidebarOpen : ''}`}>
        <div className={styles.sideBrand}>
          <CompanyMark name={markName} logoUrl={markLogo} className={styles.sideLogo} />
          <button
            type="button"
            className={styles.closeBtn}
            aria-label={t('shell.closeSidebar')}
            onClick={() => setSidebarOpen(false)}
          >
            <X size={18} />
          </button>
        </div>

        <div className={styles.sideFind} role="search">
          <Search size={15} strokeWidth={2} aria-hidden className={styles.sideFindIcon} />
          <input
            type="search"
            className={styles.sideFindInput}
            placeholder={t('shell.findPage')}
            aria-label={t('shell.findPage')}
            value={navQuery}
            onChange={(e) => setNavQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setNavQuery('')
              if (e.key === 'Enter' && navResults[0]) {
                e.preventDefault()
                navigate(navResults[0].item.to)
                setNavQuery('')
                setSidebarOpen(false)
              }
            }}
          />
        </div>

        <nav className={styles.sideNav} aria-label={t('shell.mainNav')}>
          {navQuery.trim() ? (
            <div className={styles.sideResults}>
              <div className={styles.panelSectionLabel} aria-live="polite">
                {navResults.length === 1
                  ? t('shell.onePageFound')
                  : navResults.length
                  ? t('shell.pagesFound').replace('{n}', String(navResults.length))
                  : t('shell.noPageFound')}
              </div>
              {navResults.map(({ item, group }) => (
                <div key={`${item.to}-${item.label}`}>
                  {renderNavRow(item, { hint: group.flat ? undefined : groupLabelOf(group), pinnable: !group.flat })}
                </div>
              ))}
            </div>
          ) : null}
          {navQuery.trim() ? null : visibleGroups.map((group) => {
            if (group.flat) {
              return (
                <div key={group.id} className={styles.sideTopLinks}>
                  {group.items.map((item, idx) => {
                    const ItemIcon = item.icon
                    return (
                      <NavLink
                        key={`${item.to}-${item.label}`}
                        to={item.to}
                        end={item.end}
                        className={({ isActive }) =>
                          `${styles.navItem} ${styles.topLink} ${isActive ? styles.navItemActive : ''}`
                        }
                        onClick={() => setSidebarOpen(false)}
                      >
                        <span className={styles.tile} data-tone={TOP_LINK_TONES[idx % TOP_LINK_TONES.length]} aria-hidden>
                          <ItemIcon size={14} strokeWidth={2} />
                        </span>
                        <span>{itemLabel(item)}</span>
                      </NavLink>
                    )
                  })}
                  <div className={styles.pinnedBlock}>
                    <div className={styles.panelSectionLabel}>{t('shell.pinned')}</div>
                    {pinnedItems.length ? (
                      pinnedItems.map(({ item, group: g }) => (
                        <div key={`pin-${item.to}`}>{renderNavRow(item, { hint: groupLabelOf(g) })}</div>
                      ))
                    ) : (
                      <p className={styles.pinHint}>
                        <Star size={12} strokeWidth={2} aria-hidden /> {t('shell.pinHint')}
                      </p>
                    )}
                  </div>
                </div>
              )
            }
            const Icon = group.icon
            const open = openGroupId === group.id
            const activeItem = group.items.find((item) => itemMatchesPath(location.pathname, item))
            const groupActive = Boolean(activeItem)
            const groupLabel = groupLabelOf(group)
            const hasDue = !open && group.items.some((i) => i.to === '/follow-ups') && reminders.due > 0
            return (
              <div key={group.id} className={styles.sideGroup}>
                <button
                  type="button"
                  className={`${styles.sideGroupBtn} ${groupActive ? styles.sideGroupBtnActive : ''} ${open ? styles.sideGroupBtnOpen : ''}`}
                  aria-expanded={open}
                  aria-controls={`side-group-${group.id}`}
                  onClick={() => toggleSection(group.id)}
                >
                  <span className={styles.tile} data-tone={GROUP_TONE[group.id] || 'grey'} aria-hidden>
                    <Icon size={14} strokeWidth={2} />
                  </span>
                  <span className={styles.sideGroupLabel}>
                    <span>{groupLabel}</span>
                    {!open && activeItem ? (
                      <span className={styles.sideGroupHere}>
                        {t('shell.youAreHere')}: {itemLabel(activeItem)}
                      </span>
                    ) : null}
                  </span>
                  {hasDue ? (
                    <span className={styles.navBadge} aria-label={`${reminders.due} due`}>
                      {reminders.due > 99 ? '99+' : reminders.due}
                    </span>
                  ) : null}
                  <ChevronDown
                    size={15}
                    className={`${styles.sideChevron} ${open ? styles.sideChevronOpen : ''}`}
                    aria-hidden
                  />
                </button>
                {open ? (
                  <div className={styles.sideItems} id={`side-group-${group.id}`}>
                    {group.items.map((item, idx, items) => {
                      const prevSection = idx > 0 ? items[idx - 1]?.section : undefined
                      const showSection = Boolean(item.section && item.section !== prevSection)
                      const sectionLabel = item.section
                        ? translateNavLabel(t, navSectionKey(item.section), item.section)
                        : ''
                      return (
                        <div key={`${item.to}-${item.label}`}>
                          {showSection ? (
                            <div className={styles.panelSectionLabel}>{sectionLabel}</div>
                          ) : null}
                          {renderNavRow(item)}
                        </div>
                      )
                    })}
                  </div>
                ) : null}
              </div>
            )
          })}
        </nav>
        <Link
          to="/about-product"
          className={styles.sideFooter}
          title={t('page.about.title')}
          aria-label={t('page.about.openAbout')}
          onClick={() => setSidebarOpen(false)}
        >
          <img
            src={highmastAssets.symbolReverse}
            alt=""
            width={16}
            height={20}
            className={styles.sideFooterMark}
          />
          <span className={styles.sideFooterLabel}>{PRODUCT.name}</span>
        </Link>
      </aside>

      <div className={styles.main}>
        <header className={styles.topbar}>
          <button
            type="button"
            className={styles.menuBtn}
            aria-label={t('shell.openMenu')}
            onClick={() => setSidebarOpen(true)}
          >
            <Menu size={20} aria-hidden />
          </button>

          <div className={styles.topbarCopy} aria-label={pageTitle}>
            <p className={styles.topbarEyebrow}>{companyLabel}</p>
            {hideTopbarTitle ? null : <h1 className={styles.title}>{pageTitle}</h1>}
          </div>

          <button
            type="button"
            className={styles.searchField}
            onClick={() => setCommandOpen(true)}
            aria-keyshortcuts="Control+K Meta+K"
            title={`${t('shell.jumpTo')} (${SHORTCUT_HINT})`}
          >
            <Search size={15} strokeWidth={2} aria-hidden />
            <span className={styles.searchFieldLabel}>{t('shell.jumpToPlaceholder')}</span>
            <kbd className={styles.searchFieldKbd} aria-hidden>
              {SHORTCUT_HINT}
            </kbd>
          </button>

          <div className={styles.topbarRight}>
            {timer ? (
              <NavLink
                to={`/accounts/${timer.accountId}`}
                className={styles.timerChip}
                title={`Timer running on ${timer.accountName}. Open the client to stop it.`}
                aria-label={`Timer running on ${timer.accountName}, ${elapsedLabel(timer.startedAt, now)}`}
              >
                <Timer size={15} aria-hidden />
                <span className={styles.timerChipName}>{timer.accountName}</span>
                <span className="rr-num">{elapsedLabel(timer.startedAt, now)}</span>
              </NavLink>
            ) : null}
            {userRole !== 'viewer' ? (
              <button
                type="button"
                className={styles.iconBtn}
                onClick={() => openCopilot('ask')}
                title="HighMast Copilot (Ctrl or Cmd + J)"
                aria-label="Open HighMast Copilot"
                aria-keyshortcuts="Control+J Meta+J"
              >
                <Sparkles size={17} strokeWidth={1.85} aria-hidden />
              </button>
            ) : null}
            <button
              type="button"
              className={styles.iconBtn}
              onClick={openReminders}
              title={
                reminders.due
                  ? `${reminders.counts.overdue} overdue, ${reminders.counts.today} due today (${reminders.counts.mine} yours)` +
                    (reminders.permission === 'default' ? ' - click to enable desktop reminders' : '')
                  : reminders.permission === 'default'
                    ? 'Enable desktop reminders for due follow-ups'
                    : 'No follow-ups due'
              }
              aria-label={`Follow-up reminders: ${reminders.due} due`}
            >
              <Bell size={17} strokeWidth={1.85} aria-hidden />
              {reminders.due > 0 && <span className={`${styles.reminderCount} rr-num`}>{reminders.due}</span>}
            </button>
            <button
              type="button"
              className={styles.iconBtn}
              onClick={() => {
                const i = THEME_CYCLE.indexOf(mode)
                setMode(THEME_CYCLE[(i + 1) % THEME_CYCLE.length])
              }}
              title={`${t('shell.colourMode')}: ${mode}`}
              aria-label={`${t('shell.colourMode')} ${mode}. Click to change.`}
            >
              {mode === 'light' ? (
                <Sun size={17} strokeWidth={1.85} aria-hidden />
              ) : mode === 'dark' ? (
                <Moon size={17} strokeWidth={1.85} aria-hidden />
              ) : (
                <Monitor size={17} strokeWidth={1.85} aria-hidden />
              )}
            </button>
            {companies.length > 0 || businessUnits.length > 0 ? (
              <div className={styles.switchers}>
                {companies.length > 0 ? (
                  <label className={styles.companySwitcher}>
                    <span className="rr-sr-only">{t('shell.company')}</span>
                    <select
                      className={styles.companySelect}
                      value={activeCompanyId || ''}
                      onChange={(e) => setActiveCompanyId(e.target.value)}
                      aria-label={t('shell.company')}
                      title={activeCompany?.legal_name || activeCompany?.name || t('shell.company')}
                    >
                      {companies.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
                {businessUnits.length > 0 ? (
                  <label className={styles.companySwitcher}>
                    <span className="rr-sr-only">{t('shell.businessUnit')}</span>
                    <select
                      className={styles.companySelect}
                      value={activeBusinessUnitId || ''}
                      onChange={(e) => setActiveBusinessUnitId(e.target.value || null)}
                      aria-label={t('shell.businessUnit')}
                      title={activeBusinessUnit?.name || t('shell.businessUnitAll')}
                    >
                      <option value="">{t('shell.businessUnitAll')}</option>
                      {businessUnits.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.code} · {u.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
              </div>
            ) : null}
            <div className={styles.account}>
              <span className={styles.avatar} aria-hidden>
                {(user?.email || '?').slice(0, 1).toUpperCase()}
              </span>
              <span className={styles.userEmail}>{user?.email}</span>
              <button
                type="button"
                className={styles.signOutBtn}
                onClick={() => void signOut()}
                aria-label={t('shell.signOut')}
                title={t('shell.signOut')}
              >
                <LogOut size={16} strokeWidth={1.85} aria-hidden />
                <span className={styles.signOutLabel}>{t('shell.signOut')}</span>
              </button>
            </div>
          </div>
        </header>

        <OfflineBanner />
        <CopilotDrawer />
        <DemoTenantBanner />
        <main id="main-content" ref={mainRef} className={`${styles.content} hm-app-main`} tabIndex={-1}>
          <ErrorBoundary key={location.pathname}>
            <CommandPalette open={commandOpen} onClose={() => setCommandOpen(false)} />
            <Suspense fallback={null}>{pageAllowed ? <Outlet /> : <NoAccessPage />}</Suspense>
          </ErrorBoundary>
        </main>

        {phoneShell ? (
          <nav className={styles.bottomNav} aria-label="Primary">
            {phoneNav.map(({ to, label, icon: Icon, end }) => {
              const active = isPhonePrimaryActive(location.pathname, to, end)
              return (
                <NavLink
                  key={to}
                  to={to}
                  end={end}
                  className={`${styles.bottomNavItem} ${active ? styles.bottomNavItemActive : ''}`}
                >
                  <span className={styles.bottomNavIconWrap}>
                    <Icon size={22} strokeWidth={active ? 2.25 : 1.75} />
                    {to === '/sales-desk' && reminders.due > 0 ? (
                      <span className={styles.bottomNavBadge} aria-hidden>
                        {reminders.due > 99 ? '99+' : reminders.due}
                      </span>
                    ) : null}
                  </span>
                  <span className={styles.bottomNavLabel}>{label}</span>
                </NavLink>
              )
            })}
            <button
              type="button"
              className={`${styles.bottomNavItem} ${!primaryActive ? styles.bottomNavItemActive : ''}`}
              onClick={() => setSidebarOpen(true)}
              aria-label="More pages"
              aria-expanded={sidebarOpen}
            >
              <span className={styles.bottomNavIconWrap}>
                <MoreHorizontal size={22} strokeWidth={!primaryActive ? 2.25 : 1.75} />
              </span>
              <span className={styles.bottomNavLabel}>More</span>
            </button>
          </nav>
        ) : null}
        {phoneShell && quickActions.length ? (
          <>
            <button
              type="button"
              className="hm-fab"
              aria-label="Quick actions"
              aria-haspopup="dialog"
              aria-expanded={quickOpen}
              onClick={() => setQuickOpen(true)}
            >
              <Plus size={26} strokeWidth={2.25} aria-hidden />
            </button>
            <QuickActionSheet open={quickOpen} onClose={() => setQuickOpen(false)} actions={quickActions} />
          </>
        ) : null}
      </div>
      {isDemoBuild() ? <DemoPresenterChrome membershipRole={membershipRole} /> : null}
    </div>
  )
}
