import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { EXTENSION_MODULES } from './modules/extensions'
import { AuthProvider, useAuth } from './contexts/AuthContext'
import { SettingsProvider } from './contexts/SettingsContext'
import { ToastProvider } from './contexts/ToastContext'
import { TenantProvider } from './contexts/TenantContext'
import { ThemeProvider } from './contexts/ThemeContext'
import { I18nProvider } from './contexts/I18nContext'
import Layout from './components/Layout'
import ProtectedRoute from './components/ProtectedRoute'
import LoginPage from './pages/LoginPage'
import NotFoundPage from './pages/NotFoundPage'
import LegalPage from './pages/LegalPage'
import { LEGAL_PAGES } from './legal/legalContent'
import ResetPasswordPage from './pages/ResetPasswordPage'
import ShopLayout from './shop/ShopLayout'
import ShopHomePage from './shop/pages/ShopHomePage'
import ShopListingPage from './shop/pages/ShopListingPage'
import ProductPage from './shop/pages/ProductPage'
import CartPage from './shop/pages/CartPage'
import WishlistPage from './shop/pages/WishlistPage'
import OrderSuccessPage from './shop/pages/OrderSuccessPage'
import OrderCancelPage from './shop/pages/OrderCancelPage'

// Each page is its own download, so visitors (the shop especially) fetch only what they open.
const GuidePage = lazy(() => import('./pages/GuidePage'))
const AboutProductPage = lazy(() => import('./pages/AboutProductPage'))
const HrPeoplePage = lazy(() => import('./pages/HrPeoplePage'))
const HrLeavePage = lazy(() => import('./pages/HrLeavePage'))
const HrAttendancePage = lazy(() => import('./pages/HrAttendancePage'))
const ConstructionSitesPage = lazy(() => import('./pages/ConstructionSitesPage'))
const PlanningGoalsPage = lazy(() => import('./pages/PlanningGoalsPage'))
const EngFoundationPage = lazy(() => import('./pages/EngFoundationPage'))
const LedgerPage = lazy(() => import('./pages/LedgerPage'))
const PayrollPage = lazy(() => import('./pages/PayrollPage'))
const MarketingPage = lazy(() => import('./pages/MarketingPage'))
const SaasBillingPage = lazy(() => import('./pages/SaasBillingPage'))
const IndustryPacksPage = lazy(() => import('./pages/IndustryPacksPage'))
const WorkspaceSetupPage = lazy(() => import('./pages/WorkspaceSetupPage'))
const CountryPacksPage = lazy(() => import('./pages/CountryPacksPage'))
const PurchaseOrdersPage = lazy(() => import('./pages/PurchaseOrdersPage'))
const ProjectsPage = lazy(() => import('./pages/ProjectsPage'))
const ClientPosPage = lazy(() => import('./pages/ClientPosPage'))
const ApprovalsPage = lazy(() => import('./pages/ApprovalsPage'))
const DsrPage = lazy(() => import('./pages/DsrPage'))
const PublicApiPage = lazy(() => import('./pages/PublicApiPage'))
const ThemeStudioPage = lazy(() => import('./pages/ThemeStudioPage'))
const DashboardPage = lazy(() => import('./pages/DashboardPage'))
const AccountsPage = lazy(() => import('./pages/AccountsPage'))
const AccountDetailPage = lazy(() => import('./pages/AccountDetailPage'))
const ClientReportPage = lazy(() => import('./pages/ClientReportPage'))
const ClientReportsPage = lazy(() => import('./pages/ClientReportsPage'))
const DuplicatesPage = lazy(() => import('./pages/DuplicatesPage'))
const ClientPage = lazy(() => import('./pages/ClientPage'))
const ClientsPage = lazy(() => import('./pages/ClientsPage'))
const CtrmIssuesPage = lazy(() => import('./pages/CtrmIssuesPage'))
const ClientUpdatesPage = lazy(() => import('./pages/ClientUpdatesPage'))
const FitSheetPage = lazy(() => import('./pages/FitSheetPage'))
const InvoiceReceiptPage = lazy(() => import('./pages/InvoiceReceiptPage'))
const QuickAddPage = lazy(() => import('./pages/QuickAddPage'))
const DeliverySettingsPage = lazy(() => import('./pages/DeliverySettingsPage'))
const BuildTemplatesPage = lazy(() => import('./pages/BuildTemplatesPage'))
const AgreementTemplatePage = lazy(() => import('./pages/AgreementTemplatePage'))
const NdaTemplatePage = lazy(() => import('./pages/NdaTemplatePage'))
const ClauseLibraryPage = lazy(() => import('./pages/ClauseLibraryPage'))
const ObligationsBoardPage = lazy(() => import('./pages/ObligationsBoardPage'))
const AgreementsPage = lazy(() => import('./pages/AgreementsPage'))
const AgreementDetailPage = lazy(() => import('./pages/AgreementDetailPage'))
const LegalSignPage = lazy(() => import('./pages/LegalSignPage'))
const ClientHealthPage = lazy(() => import('./pages/ClientHealthPage'))
const MrrPage = lazy(() => import('./pages/MrrPage'))
const AppErrorsPage = lazy(() => import('./pages/AppErrorsPage'))
const SystemCheckPage = lazy(() => import('./pages/SystemCheckPage'))
const InsightsPage = lazy(() => import('./pages/InsightsPage'))
const SupportPage = lazy(() => import('./pages/SupportPage'))
const TicketPage = lazy(() => import('./pages/TicketPage'))
const CtrmPage = lazy(() => import('./pages/CtrmPage'))
const SalesPipelinePage = lazy(() => import('./pages/SalesPipelinePage'))
const MyDealsPage = lazy(() => import('./pages/MyDealsPage'))
const CtrmSummaryPage = lazy(() => import('./pages/CtrmSummaryPage'))
const ProductsPage = lazy(() => import('./pages/ProductsPage'))
const CrmPage = lazy(() => import('./pages/CrmPage'))
const FollowupsPage = lazy(() => import('./pages/FollowupsPage'))
const QuotationsPage = lazy(() => import('./pages/QuotationsPage'))
const InvoicesPage = lazy(() => import('./pages/InvoicesPage'))
const ArAgingPage = lazy(() => import('./pages/ArAgingPage'))
const QuoteFollowUpPage = lazy(() => import('./pages/QuoteFollowUpPage'))
const DeliveryNotesPage = lazy(() => import('./pages/DeliveryNotesPage'))
const CatalogPage = lazy(() => import('./pages/CatalogPage'))
const InventoryPage = lazy(() => import('./pages/InventoryPage'))
const PaymentsPage = lazy(() => import('./pages/PaymentsPage'))
const WandersPage = lazy(() => import('./pages/WandersPage'))
const TemplatesPage = lazy(() => import('./pages/TemplatesPage'))
const ReportsPage = lazy(() => import('./pages/ReportsPage'))
const ExpensesPage = lazy(() => import('./pages/ExpensesPage'))
const VendorsPage = lazy(() => import('./pages/VendorsPage'))
const SupplierAdvancesPage = lazy(() => import('./pages/SupplierAdvancesPage'))
const ServiceContractsPage = lazy(() => import('./pages/ServiceContractsPage'))
const VaultPage = lazy(() => import('./pages/VaultPage'))
const MySpacePage = lazy(() => import('./pages/MySpacePage'))
const TeamRequestsPage = lazy(() => import('./pages/TeamRequestsPage'))
const SalesDeskPage = lazy(() => import('./pages/SalesDeskPage'))
const ApprovalsInboxPage = lazy(() => import('./pages/ApprovalsInboxPage'))
const AiKeysPage = lazy(() => import('./pages/phase4/AiKeysPage'))
const WhatsAppSettingsPage = lazy(() => import('./pages/phase4/WhatsAppSettingsPage'))
const WhatsAppInboxPage = lazy(() => import('./pages/phase4/WhatsAppInboxPage'))
const TelegramSettingsPage = lazy(() => import('./pages/phase4/TelegramSettingsPage'))
const TaxSettingsPage = lazy(() => import('./pages/phase4/TaxSettingsPage'))
const IntegrationsHubPage = lazy(() => import('./pages/phase4/IntegrationsHubPage'))
const DomainsPage = lazy(() => import('./pages/DomainsPage'))
const CustomerFilesPage = lazy(() => import('./pages/CustomerFilesPage'))
const SettingsPage = lazy(() => import('./pages/SettingsPage'))
const AuditLogPage = lazy(() => import('./pages/AuditLogPage'))
const DeletionLogPage = lazy(() => import('./pages/DeletionLogPage'))
const DocumentPage = lazy(() => import('./pages/DocumentPage'))
const ClientPortalPage = lazy(() => import('./pages/ClientPortalPage'))
const QuoteAcceptPage = lazy(() => import('./pages/QuoteAcceptPage'))
const ClientSharePage = lazy(() => import('./pages/ClientSharePage'))
const DropOffPage = lazy(() => import('./pages/DropOffPage'))
const MagicReceiptPage = lazy(() => import('./pages/MagicReceiptPage'))
const SamplesPage = lazy(() => import('./pages/SamplesPage'))
const DeliverSignPage = lazy(() => import('./pages/DeliverSignPage'))
const RegisterInterestPage = lazy(() => import('./pages/onboarding/RegisterInterestPage'))
const TenantSetupPage = lazy(() => import('./pages/onboarding/TenantSetupPage'))
const TenantRequestsPage = lazy(() => import('./pages/platform/TenantRequestsPage'))
const ImportDataPage = lazy(() => import('./pages/import/ImportDataPage'))

/** Staff (VA, freelancers) only work on their accounts, so their home is the account list. */
function HomeRoute() {
  const { userRole } = useAuth()
  if (userRole === 'staff') return <Navigate to="/accounts" replace />
  return <DashboardPage />
}

/**
 * Central is CRM-first. Marketing pages live on www.redreach.ae (WordPress),
 * not inside this SPA. Tee Tribe shop stays available under /shop.
 */
export default function App() {
  return (
    <AuthProvider>
      <ThemeProvider>
      <I18nProvider>
      <SettingsProvider>
        <TenantProvider>
        <ToastProvider>
          <Suspense fallback={null}>
          <Routes>
            <Route path="/" element={<Navigate to="/login" replace />} />
            <Route element={<ShopLayout />}>
              <Route path="shop" element={<ShopHomePage />} />
              <Route path="shop/c/:category" element={<ShopListingPage />} />
              <Route path="shop/search" element={<ShopListingPage />} />
              <Route path="shop/sale" element={<ShopListingPage saleOnly />} />
              <Route path="shop/p/:slug" element={<ProductPage />} />
              <Route path="shop/cart" element={<CartPage />} />
              <Route path="shop/wishlist" element={<WishlistPage />} />
              <Route path="shop/order/success" element={<OrderSuccessPage />} />
              <Route path="shop/order/cancel" element={<OrderCancelPage />} />
            </Route>
            <Route path="teetribe" element={<Navigate to="/shop" replace />} />
            <Route path="/login" element={<LoginPage />} />
            {/* Public legal pages, no sign-in (static copies are built too, see vite.config.ts). */}
            {LEGAL_PAGES.map((pg) => (
              <Route key={pg.path} path={`/${pg.path}`} element={<LegalPage page={pg} />} />
            ))}
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            <Route path="/workspace-setup" element={<WorkspaceSetupPage />} />
            <Route path="/register-interest" element={<RegisterInterestPage />} />
            <Route path="/request-access" element={<RegisterInterestPage />} />
            <Route path="/setup/:token" element={<TenantSetupPage />} />
            {/* Clients open this from a private link; no sign in. */}
            <Route path="/portal" element={<ClientPortalPage />} />
            <Route path="/accept" element={<QuoteAcceptPage />} />
            {/* One-Link client page: signed, expiring link scoped to one client and project; no sign in. */}
            <Route path="/share" element={<ClientSharePage />} />
            <Route path="/sign" element={<LegalSignPage />} />
            <Route path="/dropoff" element={<DropOffPage />} />
            <Route path="/receipt" element={<MagicReceiptPage />} />
            {/* AI connector PDF renderer only: signs in with a 2 minute read-only render login from the link. */}
            <Route path="/render-pdf/:type/:id" element={<DocumentPage renderMode />} />
            <Route
              path="/ctrm/summary"
              element={
                <ProtectedRoute>
                  <CtrmSummaryPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/accounts/:id/report"
              element={
                <ProtectedRoute>
                  <ClientReportPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/accounts/:id/fit-sheet"
              element={
                <ProtectedRoute>
                  <FitSheetPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/document/receipt/:id"
              element={
                <ProtectedRoute>
                  <InvoiceReceiptPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/document/:type/:id"
              element={
                <ProtectedRoute>
                  <DocumentPage />
                </ProtectedRoute>
              }
            />
            <Route
              element={
                <ProtectedRoute>
                  <Layout />
                </ProtectedRoute>
              }
            >
              <Route path="app" element={<HomeRoute />} />
              <Route path="guide" element={<GuidePage />} />
              <Route path="about-product" element={<AboutProductPage />} />
              <Route path="hr/people" element={<HrPeoplePage />} />
              <Route path="hr/leave" element={<HrLeavePage />} />
              <Route path="hr/attendance" element={<HrAttendancePage />} />
              <Route path="ledger" element={<LedgerPage />} />
              <Route path="payroll" element={<PayrollPage />} />
              <Route path="marketing" element={<MarketingPage />} />
              <Route path="saas-billing" element={<SaasBillingPage />} />
              <Route path="industry-packs" element={<IndustryPacksPage />} />
              <Route path="country-packs" element={<CountryPacksPage />} />
              <Route path="purchase-orders" element={<PurchaseOrdersPage />} />
              <Route path="projects" element={<ProjectsPage />} />
              <Route path="construction-sites" element={<ConstructionSitesPage />} />
              <Route path="eng-register" element={<EngFoundationPage />} />
              <Route path="client-pos" element={<ClientPosPage />} />
              <Route path="planning-goals" element={<PlanningGoalsPage />} />
              <Route path="approvals" element={<ApprovalsPage />} />
              <Route path="public-api" element={<PublicApiPage />} />
              <Route path="theme-studio" element={<ThemeStudioPage />} />
              <Route path="accounts" element={<AccountsPage />} />
              <Route path="accounts/:id" element={<AccountDetailPage />} />
              <Route path="delivery-settings" element={<DeliverySettingsPage />} />
              <Route path="build-templates" element={<BuildTemplatesPage />} />
              <Route path="agreement-template" element={<AgreementTemplatePage />} />
              <Route path="nda-template" element={<NdaTemplatePage />} />
              <Route path="clause-library" element={<ClauseLibraryPage />} />
              <Route path="obligations" element={<ObligationsBoardPage />} />
              <Route path="agreements" element={<AgreementsPage />} />
              <Route path="agreements/:id" element={<AgreementDetailPage />} />
              <Route path="client-health" element={<ClientHealthPage />} />
              <Route path="client-reports" element={<ClientReportsPage />} />
              <Route path="mrr" element={<MrrPage />} />
              <Route path="duplicates" element={<DuplicatesPage />} />
              <Route path="clients" element={<ClientsPage />} />
              <Route path="clients/:id" element={<ClientPage />} />
              <Route path="quick-add" element={<QuickAddPage />} />
              <Route path="insights" element={<InsightsPage />} />
              <Route path="support" element={<SupportPage />} />
              <Route path="support/:id" element={<TicketPage />} />
              <Route path="ctrm" element={<CtrmPage />} />
              <Route path="ctrm-issues" element={<CtrmIssuesPage />} />
              <Route path="client-updates" element={<ClientUpdatesPage />} />
              <Route path="sales" element={<SalesPipelinePage />} />
              <Route path="deals" element={<MyDealsPage />} />
              <Route path="products" element={<ProductsPage />} />
              <Route path="app/wanders" element={<WandersPage />} />
              <Route path="crm" element={<CrmPage />} />
              <Route path="follow-ups" element={<FollowupsPage />} />
              <Route path="quotations" element={<QuotationsPage />} />
              <Route path="invoices" element={<InvoicesPage />} />
              <Route path="receivables" element={<ArAgingPage />} />
              <Route path="quote-followup" element={<QuoteFollowUpPage />} />
              <Route path="delivery-notes" element={<DeliveryNotesPage />} />
              <Route path="samples" element={<SamplesPage />} />
              <Route path="field/deliver/:id" element={<DeliverSignPage />} />
              <Route path="customer-files" element={<CustomerFilesPage />} />
              <Route path="catalog" element={<CatalogPage />} />
              <Route path="inventory" element={<InventoryPage />} />
              <Route path="payments" element={<PaymentsPage />} />
              <Route path="templates" element={<TemplatesPage />} />
              <Route path="reports" element={<ReportsPage />} />
              <Route path="expenses" element={<ExpensesPage />} />
              <Route path="vendors" element={<VendorsPage />} />
              <Route path="supplier-advances" element={<SupplierAdvancesPage />} />
              <Route path="service-contracts" element={<ServiceContractsPage />} />
              <Route path="vault" element={<VaultPage />} />
              <Route path="my-space" element={<MySpacePage />} />
              <Route path="hr/requests" element={<TeamRequestsPage />} />
              <Route path="sales-desk" element={<SalesDeskPage />} />
              <Route path="inbox" element={<ApprovalsInboxPage />} />
              <Route path="domains" element={<DomainsPage />} />
              <Route path="settings" element={<SettingsPage />} />
              <Route path="settings/ai" element={<AiKeysPage />} />
              <Route path="settings/whatsapp" element={<WhatsAppSettingsPage />} />
              <Route path="settings/telegram" element={<TelegramSettingsPage />} />
              <Route path="settings/tax" element={<TaxSettingsPage />} />
              <Route path="settings/integrations" element={<IntegrationsHubPage />} />
              <Route path="settings/import" element={<ImportDataPage />} />
              <Route path="platform/tenant-requests" element={<TenantRequestsPage />} />
              <Route path="whatsapp" element={<WhatsAppInboxPage />} />
              <Route path="audit-log" element={<AuditLogPage />} />
              <Route path="deletion-log" element={<DeletionLogPage />} />
              <Route path="dsr" element={<DsrPage />} />
              <Route path="app-errors" element={<AppErrorsPage />} />
              <Route path="system-check" element={<SystemCheckPage />} />
              {/* Gap plan modules (docs/MODULE_BUILD_PLAN.md): one folder each under modules/extensions. */}
              {EXTENSION_MODULES.flatMap((ext) => ext.routes).map((route) => (
                <Route
                  key={route.path}
                  path={route.path.replace(/^\/+/, '')}
                  element={<Suspense fallback={null}>{route.element}</Suspense>}
                />
              ))}
            </Route>
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
          </Suspense>
        </ToastProvider>
        </TenantProvider>
      </SettingsProvider>
      </I18nProvider>
      </ThemeProvider>
    </AuthProvider>
  )
}
