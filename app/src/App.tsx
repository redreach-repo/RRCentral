import { Suspense } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { EXTENSION_MODULES } from './modules/extensions'
import { AuthProvider, useAuth } from './contexts/AuthContext'
import { SettingsProvider } from './contexts/SettingsContext'
import { ToastProvider } from './contexts/ToastContext'
import { TenantProvider } from './contexts/TenantContext'
import { ThemeProvider } from './contexts/ThemeContext'
import { I18nProvider } from './contexts/I18nContext'
import GuidePage from './pages/GuidePage'
import AboutProductPage from './pages/AboutProductPage'
import HrPeoplePage from './pages/HrPeoplePage'
import HrLeavePage from './pages/HrLeavePage'
import HrAttendancePage from './pages/HrAttendancePage'
import ConstructionSitesPage from './pages/ConstructionSitesPage'
import PlanningGoalsPage from './pages/PlanningGoalsPage'
import EngFoundationPage from './pages/EngFoundationPage'
import LedgerPage from './pages/LedgerPage'
import PayrollPage from './pages/PayrollPage'
import MarketingPage from './pages/MarketingPage'
import SaasBillingPage from './pages/SaasBillingPage'
import IndustryPacksPage from './pages/IndustryPacksPage'
import WorkspaceSetupPage from './pages/WorkspaceSetupPage'
import CountryPacksPage from './pages/CountryPacksPage'
import PurchaseOrdersPage from './pages/PurchaseOrdersPage'
import ProjectsPage from './pages/ProjectsPage'
import ClientPosPage from './pages/ClientPosPage'
import ApprovalsPage from './pages/ApprovalsPage'
import DsrPage from './pages/DsrPage'
import PublicApiPage from './pages/PublicApiPage'
import ThemeStudioPage from './pages/ThemeStudioPage'
import Layout from './components/Layout'
import ProtectedRoute from './components/ProtectedRoute'
import LoginPage from './pages/LoginPage'
import NotFoundPage from './pages/NotFoundPage'
import DashboardPage from './pages/DashboardPage'
import ResetPasswordPage from './pages/ResetPasswordPage'
import AccountsPage from './pages/AccountsPage'
import AccountDetailPage from './pages/AccountDetailPage'
import ClientReportPage from './pages/ClientReportPage'
import ClientReportsPage from './pages/ClientReportsPage'
import DuplicatesPage from './pages/DuplicatesPage'
import ClientPage from './pages/ClientPage'
import ClientsPage from './pages/ClientsPage'
import CtrmIssuesPage from './pages/CtrmIssuesPage'
import ClientUpdatesPage from './pages/ClientUpdatesPage'
import FitSheetPage from './pages/FitSheetPage'
import InvoiceReceiptPage from './pages/InvoiceReceiptPage'
import QuickAddPage from './pages/QuickAddPage'
import DeliverySettingsPage from './pages/DeliverySettingsPage'
import BuildTemplatesPage from './pages/BuildTemplatesPage'
import AgreementTemplatePage from './pages/AgreementTemplatePage'
import NdaTemplatePage from './pages/NdaTemplatePage'
import ClauseLibraryPage from './pages/ClauseLibraryPage'
import ObligationsBoardPage from './pages/ObligationsBoardPage'
import LegalSignPage from './pages/LegalSignPage'
import ClientHealthPage from './pages/ClientHealthPage'
import MrrPage from './pages/MrrPage'
import AppErrorsPage from './pages/AppErrorsPage'
import SystemCheckPage from './pages/SystemCheckPage'
import InsightsPage from './pages/InsightsPage'
import SupportPage from './pages/SupportPage'
import TicketPage from './pages/TicketPage'
import CtrmPage from './pages/CtrmPage'
import SalesPipelinePage from './pages/SalesPipelinePage'
import MyDealsPage from './pages/MyDealsPage'
import CtrmSummaryPage from './pages/CtrmSummaryPage'
import ProductsPage from './pages/ProductsPage'
import CrmPage from './pages/CrmPage'
import FollowupsPage from './pages/FollowupsPage'
import QuotationsPage from './pages/QuotationsPage'
import InvoicesPage from './pages/InvoicesPage'
import ArAgingPage from './pages/ArAgingPage'
import QuoteFollowUpPage from './pages/QuoteFollowUpPage'
import DeliveryNotesPage from './pages/DeliveryNotesPage'
import CatalogPage from './pages/CatalogPage'
import InventoryPage from './pages/InventoryPage'
import PaymentsPage from './pages/PaymentsPage'
import WandersPage from './pages/WandersPage'
import TemplatesPage from './pages/TemplatesPage'
import ReportsPage from './pages/ReportsPage'
import ExpensesPage from './pages/ExpensesPage'
import VendorsPage from './pages/VendorsPage'
import SupplierAdvancesPage from './pages/SupplierAdvancesPage'
import ServiceContractsPage from './pages/ServiceContractsPage'
import DomainsPage from './pages/DomainsPage'
import CustomerFilesPage from './pages/CustomerFilesPage'
import SettingsPage from './pages/SettingsPage'
import AuditLogPage from './pages/AuditLogPage'
import DeletionLogPage from './pages/DeletionLogPage'
import DocumentPage from './pages/DocumentPage'
import ClientPortalPage from './pages/ClientPortalPage'
import QuoteAcceptPage from './pages/QuoteAcceptPage'
import ShopLayout from './shop/ShopLayout'
import ShopHomePage from './shop/pages/ShopHomePage'
import ShopListingPage from './shop/pages/ShopListingPage'
import ProductPage from './shop/pages/ProductPage'
import CartPage from './shop/pages/CartPage'
import WishlistPage from './shop/pages/WishlistPage'
import OrderSuccessPage from './shop/pages/OrderSuccessPage'
import OrderCancelPage from './shop/pages/OrderCancelPage'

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
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            <Route path="/workspace-setup" element={<WorkspaceSetupPage />} />
            {/* Clients open this from a private link; no sign in. */}
            <Route path="/portal" element={<ClientPortalPage />} />
            <Route path="/accept" element={<QuoteAcceptPage />} />
            <Route path="/sign" element={<LegalSignPage />} />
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
              <Route path="domains" element={<DomainsPage />} />
              <Route path="settings" element={<SettingsPage />} />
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
        </ToastProvider>
        </TenantProvider>
      </SettingsProvider>
      </I18nProvider>
      </ThemeProvider>
    </AuthProvider>
  )
}
