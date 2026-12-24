import { lazy, Suspense, useState } from "react";
import { Navigate, Route, Routes, useNavigate } from "react-router-dom";
import type { Overview } from "../../../packages/shared/src/types";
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
import { SettingsPage } from "./pages/SettingsLogin";
import { PlanPage, FeatureGate } from "./pages/Plan";
const AdminPage = lazy(() =>
  import("./pages/Admin").then((m) => ({ default: m.AdminPage })),
);
const FinancialHealthPage = lazy(() => import("./pages/FinancialHealth"));

/** Tudo que só existe depois do login. Fica em arquivo separado da Home. */
export default function SignedApp({
  data,
  month,
  setMonth,
  theme,
  setTheme,
  refresh,
  logout,
}: {
  data: Overview;
  month: string;
  setMonth: (month: string) => void;
  theme: string;
  setTheme: (theme: string) => void;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}) {
  const [search, setSearch] = useState(""),
    [editor, setEditor] = useState<EditorState>(null),
    navigate = useNavigate();
  const edit = (item: Overview["transactions"][number]) =>
      setEditor({ kind: "transaction", item }),
    newTransaction = () => setEditor({ kind: "transaction" }),
    pay = (item: Overview["invoices"][number]) =>
      setEditor({ kind: "pay", item });
  const common = { data, month, setMonth };
  return (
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
                <Button onClick={() => navigate("/")}>Voltar ao início</Button>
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
  );
}
