import {
  useState,
  useEffect,
  useCallback,
  useRef,
  lazy,
  Suspense,
} from "react";
import {
  Routes,
  Route,
  Navigate,
  useNavigate,
  useLocation,
} from "react-router-dom";
import { Toaster, toast } from "sonner";
import type { Overview } from "../../../packages/shared/src/types";
import { api, fetchOverview } from "./lib/api";
import { currentMonth } from "./lib/utils";
import { Shell } from "./components/Shell";
import { LoadingSkeleton, EmptyState } from "./components/common";
import { Button } from "./components/ui/button";
import { Editor, type EditorState } from "./components/Editors";
import { Dashboard } from "./pages/Dashboard";
import { BudgetPage } from "./pages/Budget";
import { EnviarPage } from "./pages/Enviar";
import { TransactionsPage } from "./pages/TransactionsPage";
import { AccountsPage, CardsPage, InvoicesPage } from "./pages/AccountsCards";
import { PlanningPage, CalendarPage } from "./pages/PlanningCalendar";
import { CategoriesPage, ReportsPage } from "./pages/CategoriesReports";
import { SettingsPage, LoginPage } from "./pages/SettingsLogin";
import { PlanPage, FeatureGate } from "./pages/Plan";
import { HomePage } from "./pages/Home";
const AdminPage = lazy(() =>
  import("./pages/Admin").then((m) => ({ default: m.AdminPage })),
);
const FinancialHealthPage = lazy(() => import("./pages/FinancialHealth"));
/** App instalado na tela inicial: abre no login (ou no sistema), nunca na Home. */
const isInstalledApp = () =>
  window.matchMedia?.("(display-mode: standalone)").matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;
export default function App() {
  const [data, setData] = useState<Overview | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [month, setMonth] = useState(currentMonth()),
    [theme, setTheme] = useState(
      () => localStorage.getItem("ng-theme") || "dark",
    ),
    [search, setSearch] = useState(""),
    [editor, setEditor] = useState<EditorState>(null);
  const navigate = useNavigate();
  const location = useLocation();
  useEffect(() => {
    const requested = new URLSearchParams(location.search).get("month");
    if (
      location.pathname === "/faturas" &&
      requested &&
      /^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(requested)
    )
      setMonth(requested);
  }, [location.pathname, location.search]);
  const requestVersion = useRef(0);
  useEffect(() => {
    document.documentElement.className = theme;
    localStorage.setItem("ng-theme", theme);
  }, [theme]);
  const refresh = useCallback(async () => {
    const version = ++requestVersion.current;
    const result = await fetchOverview(month);
    if (version !== requestVersion.current) return;
    setData(result);
    setError("");
  }, [month]);
  useEffect(() => {
    refresh()
      .catch((e) => {
        if (e.status !== 401) setError(e.message);
      })
      .finally(() => setLoading(false));
  }, [refresh]);
  const authenticated = !!data;
  useEffect(() => {
    if (!authenticated) return;
    const update = () => {
      if (document.visibilityState === "visible")
        void refresh().catch(() => {});
    };
    window.addEventListener("focus", update);
    const timer = window.setInterval(update, 30000);
    return () => {
      window.removeEventListener("focus", update);
      window.clearInterval(timer);
    };
  }, [authenticated, refresh]);
  async function logout() {
    try {
      await api("/auth/logout", { method: "POST" });
    } catch (e) {
      if ((e as { status?: number }).status !== 401)
        toast.error((e as Error).message);
    } finally {
      requestVersion.current++;
      setData(null);
      navigate("/");
    }
  }
  const edit = (item: Overview["transactions"][number]) =>
      setEditor({ kind: "transaction", item }),
    newTransaction = () => setEditor({ kind: "transaction" }),
    pay = (item: Overview["invoices"][number]) =>
      setEditor({ kind: "pay", item });
  const common = { data: data!, month, setMonth };
  return (
    <>
      <Toaster
        richColors
        theme={theme === "light" ? "light" : "dark"}
        position="top-center"
      />
      {loading ? (
        <div className="initial-loading">
          <LoadingSkeleton />
        </div>
      ) : !data ? (
        error ? (
          <div className="login-page">
            <EmptyState
              text={error}
              action={
                <Button
                  onClick={() => {
                    setLoading(true);
                    refresh()
                      .catch((e) => setError(e.message))
                      .finally(() => setLoading(false));
                  }}
                >
                  Tentar novamente
                </Button>
              }
            />
          </div>
        ) : location.pathname === "/" &&
          !location.search.includes("convite=") &&
          !isInstalledApp() ? (
          <HomePage />
        ) : (
          <LoginPage
            key={location.pathname}
            onLogin={refresh}
            initialMode={location.pathname === "/cadastro" ? "signup" : "login"}
            showHomeLink={!isInstalledApp()}
          />
        )
      ) : (
        <Shell
          data={data}
          theme={theme}
          setTheme={setTheme}
          onSearch={setSearch}
          onLogout={logout}
          onNotifications={() => navigate("/planejamento")}
        >
          <Routes>
            <Route
              path="/saude-financeira"
              element={
                <FeatureGate data={data} feature="financialHealth">
                  <Suspense fallback={<LoadingSkeleton />}>
                    <FinancialHealthPage {...common} onNew={newTransaction} />
                  </Suspense>
                </FeatureGate>
              }
            />
            <Route path="/" element={<BudgetPage {...common} />} />
            <Route
              path="/enviar"
              element={<EnviarPage data={data} refresh={refresh} />}
            />
            <Route path="/entrar" element={<Navigate to="/" replace />} />
            <Route path="/cadastro" element={<Navigate to="/" replace />} />
            <Route
              path="/painel"
              element={
                <Dashboard
                  {...common}
                  onNew={newTransaction}
                  onEdit={edit}
                  onNotifications={() => navigate("/planejamento")}
                />
              }
            />
            <Route
              path="/transacoes"
              element={
                <TransactionsPage
                  {...common}
                  search={search}
                  setSearch={setSearch}
                  onEdit={edit}
                  onNew={newTransaction}
                />
              }
            />
            <Route
              path="/contas"
              element={
                <AccountsPage
                  data={data}
                  onEdit={(item) => setEditor({ kind: "account", item })}
                />
              }
            />
            <Route
              path="/cartoes"
              element={
                <CardsPage
                  refresh={refresh}
                  data={data}
                  onEdit={(item) => setEditor({ kind: "card", item })}
                  onBenefit={(item, type) =>
                    setEditor({ kind: "benefit", item, type })
                  }
                />
              }
            />
            <Route
              path="/faturas"
              element={<InvoicesPage {...common} onPay={pay} onEdit={edit} />}
            />
            <Route
              path="/planejamento"
              element={
                <FeatureGate data={data} feature="planning">
                  <PlanningPage
                    {...common}
                    onNew={newTransaction}
                    onEdit={edit}
                    onPay={pay}
                    refresh={refresh}
                  />
                </FeatureGate>
              }
            />
            <Route
              path="/calendario"
              element={
                <FeatureGate data={data} feature="planning">
                  <CalendarPage {...common} onEdit={edit} onPay={pay} />
                </FeatureGate>
              }
            />
            <Route
              path="/relatorios"
              element={
                <FeatureGate data={data} feature="reports">
                  <ReportsPage {...common} />
                </FeatureGate>
              }
            />
            <Route path="/plano" element={<PlanPage refresh={refresh} />} />
            {data.user.role === "ADMIN" && (
              <Route
                path="/admin"
                element={
                  <Suspense fallback={<LoadingSkeleton />}>
                    <AdminPage />
                  </Suspense>
                }
              />
            )}
            <Route
              path="/categorias"
              element={
                <CategoriesPage
                  data={data}
                  onEdit={(item) => setEditor({ kind: "category", item })}
                  refresh={refresh}
                />
              }
            />
            <Route
              path="/configuracoes"
              element={
                <SettingsPage
                  data={data}
                  theme={theme}
                  setTheme={setTheme}
                  onLogout={logout}
                  refresh={refresh}
                />
              }
            />
            <Route
              path="*"
              element={
                <EmptyState
                  text="Página não encontrada."
                  action={
                    <Button onClick={() => navigate("/")}>
                      Voltar ao início
                    </Button>
                  }
                />
              }
            />
          </Routes>
          {editor && (
            <Editor
              key={editor.kind + editor.item?.id}
              state={editor}
              data={data}
              close={() => setEditor(null)}
              refresh={refresh}
            />
          )}
        </Shell>
      )}
    </>
  );
}
