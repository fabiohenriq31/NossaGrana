import {
  useState,
  useEffect,
  useLayoutEffect,
  useCallback,
  useRef,
  lazy,
  Suspense,
} from "react";
import { useNavigate, useLocation } from "react-router-dom";
import type { Overview } from "../../../packages/shared/src/types";
import { api, fetchOverview } from "./lib/api";
import { entryView, isReturning, markVisit } from "./lib/entry";
import { currentMonth } from "./lib/utils";
import { LoadingSkeleton } from "./components/LoadingSkeleton";
import { HomePage } from "./pages/Home";
// a Home abre sozinha; login e app chegam em arquivos separados
const loadApp = () => import("./SignedApp"),
  loadLogin = () => import("./pages/SettingsLogin"),
  SignedApp = lazy(loadApp),
  LoginPage = lazy(() => loadLogin().then((m) => ({ default: m.LoginPage }))),
  EntryError = lazy(() => import("./pages/EntryError")),
  Toaster = lazy(() => import("sonner").then((m) => ({ default: m.Toaster })));
/** App instalado na tela inicial: abre no login (ou no sistema), nunca na Home. */
const isInstalledApp = () =>
  window.matchMedia?.("(display-mode: standalone)").matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;
// lido uma vez, antes de o tema ser salvo
const returningAtStart = isReturning(localStorage);
if (returningAtStart) void loadApp().catch(() => {});
export default function App() {
  const [data, setData] = useState<Overview | null>(null),
    [loading, setLoading] = useState(true),
    [returning, setReturning] = useState(returningAtStart),
    [entered, setEntered] = useState(false),
    [error, setError] = useState(""),
    [month, setMonth] = useState(currentMonth()),
    [theme, setTheme] = useState(
      () => localStorage.getItem("ng-theme") || "dark",
    );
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
  useLayoutEffect(() => {
    document.documentElement.className = theme;
    localStorage.setItem("ng-theme", theme);
  }, [theme]);
  const remember = useCallback((signedIn: boolean) => {
    markVisit(localStorage, signedIn);
    setReturning(signedIn);
  }, []);
  const refresh = useCallback(async () => {
    const version = ++requestVersion.current;
    const result = await fetchOverview(month);
    if (version !== requestVersion.current) return;
    setData(result);
    setEntered(true);
    remember(true);
    setError("");
  }, [month, remember]);
  const check = useCallback(
    () =>
      refresh()
        .catch((e) => {
          if (e.status === 401) {
            setError("");
            remember(false);
          } else
            setError(
              e.status
                ? e.message
                : "Sem conexão com o servidor. Confira a internet e tente de novo.",
            );
        })
        .finally(() => setLoading(false)),
    [refresh, remember],
  );
  useEffect(() => {
    void check();
  }, [check]);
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
        void import("sonner").then(({ toast }) =>
          toast.error((e as Error).message),
        );
    } finally {
      requestVersion.current++;
      remember(false);
      setData(null);
      navigate("/");
    }
  }
  const view = entryView({
    signedIn: authenticated,
    checking: loading,
    failed: !!error,
    returning,
    path: location.pathname,
    search: location.search,
    installed: isInstalledApp(),
  });
  // adianta a próxima tela quando a atual já está pronta
  useEffect(() => {
    if (view !== "home" && view !== "login") return;
    const id = window.setTimeout(
      () => void (view === "home" ? loadLogin : loadApp)().catch(() => {}),
      2500,
    );
    return () => clearTimeout(id);
  }, [view]);
  const skeleton = (
    <div className="initial-loading">
      <LoadingSkeleton />
    </div>
  );
  return (
    <>
      {(entered || view !== "home") && (
        <Suspense fallback={null}>
          <Toaster
            richColors
            theme={theme === "light" ? "light" : "dark"}
            position="top-center"
          />
        </Suspense>
      )}
      <Suspense fallback={skeleton}>
        {view === "home" ? (
          <HomePage theme={theme} setTheme={setTheme} />
        ) : view === "loading" ? (
          skeleton
        ) : view === "error" ? (
          <EntryError
            text={error}
            retry={() => {
              setLoading(true);
              void check();
            }}
          />
        ) : view === "login" || !data ? (
          <LoginPage
            key={location.pathname}
            onLogin={refresh}
            initialMode={location.pathname === "/cadastro" ? "signup" : "login"}
            showHomeLink={!isInstalledApp()}
          />
        ) : (
          <SignedApp
            data={data}
            month={month}
            setMonth={setMonth}
            theme={theme}
            setTheme={setTheme}
            refresh={refresh}
            logout={logout}
          />
        )}
      </Suspense>
    </>
  );
}
