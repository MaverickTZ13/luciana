import { useEffect, useState, useCallback, useRef } from "react";
import {
  Bell,
  CalendarDays,
  X,
  ChevronRight,
  CheckCircle2,
  RefreshCw,
  ChevronLeft,
} from "lucide-react";
import { Shell, navigation } from "./components/Shell";
import { Login } from "./features/Access";
import { RoleOverview } from "./features/RoleOverview";
import { Cash } from "./features/Cash";
import { Loans } from "./features/Loans";
import { Reports } from "./features/Reports";
import { Reviews } from "./features/Reviews";
import {
  PaymentReturn,
  type PaymentReturnKind,
} from "./features/PaymentReturn";

import { Modal, FormError } from "./components/ui";
import { BillDetail } from "./features/BillDetail";
import { BillForm, SupplierForm } from "./features/EntityForms";
import { SettingsView } from "./features/SettingsView";
import { PaymentMethodsSettings } from "./features/PaymentMethodsSettings";
import { Suppliers } from "./features/Management";
import { api, send, setCsrf, shortDate, ApiError } from "./lib/api";
import {
  registerNotificationWorker,
  enableDeviceNotifications,
  syncPushSubscription,
  triggerServerPushTest,
  clearDueTodayNotifications,
  claimNotificationSlot,
  markPushEntryNotified,
  notifyDueTodayOnDevice,
  getDeviceNotificationState,
  type DeviceNotificationState,
} from "./lib/device-notifications";
import type { User, Dashboard, Supplier, Bill, Review } from "./types";
type Editor =
  | { type: "bill"; bill?: Bill }
  | { type: "supplier"; supplier?: Supplier };
export function App() {
  const [user, setUser] = useState<User | null>(null),
    [checking, setChecking] = useState(true),
    [demo, setDemo] = useState(false),
    [page, setPage] = useState("summary"),
    [month, setMonth] = useState(
      new Intl.DateTimeFormat("en-CA", {
        timeZone: "America/Lima",
        year: "numeric",
        month: "2-digit",
      })
        .format(new Date())
        .slice(0, 7),
    ),
    [snapshot, setData] = useState<Dashboard | null>(null),
    [suppliers, setSuppliers] = useState<Supplier[]>([]),
    [reviews, setReviews] = useState<Review[]>([]),
    [selected, setSelected] = useState<number | null>(null),
    [editor, setEditor] = useState<Editor | null>(null),
    [error, setError] = useState(""),
    [toast, setToast] = useState(""),
    [notifications, setNotifications] = useState(false),
    [logoutPrompt, setLogoutPrompt] = useState(false),
    [logoutBusy, setLogoutBusy] = useState(false),
    [logoutError, setLogoutError] = useState(""),
    [loginNotice, setLoginNotice] = useState(""),
    [deviceNotifState, setDeviceNotifState] = useState<DeviceNotificationState>(
      () => getDeviceNotificationState(),
    ),
    [paymentReturn, setPaymentReturn] = useState<PaymentReturnKind | null>(
      () => {
        const p = window.location.pathname;
        if (p === "/pago/exito") return "exito";
        if (p === "/pago/fallo") return "fallo";
        if (p === "/pago/pendiente") return "pendiente";
        return null;
      },
    );
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const requestVersion = useRef(0);
  const data = snapshot?.month === month ? snapshot : null;
  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 5500);
  }, []);
  useEffect(() => {
    void registerNotificationWorker();
    const billParam = new URLSearchParams(window.location.search).get("bill");
    if (billParam && /^\d+$/.test(billParam)) {
      setSelected(Number(billParam));
    }
    void Promise.all([
      api<{ user: User; csrf: string }>("/auth/me")
        .then((x) => {
          setCsrf(x.csrf);
          setUser(x.user);
        })
        .catch(() => {}),
      api<{ demo: boolean }>("/public-config")
        .then((x) => setDemo(x.demo))
        .catch(() => {}),
    ]).finally(() => setChecking(false));
    return () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, []);
  useEffect(() => {
    if (!user || deviceNotifState !== "granted") return;
    void syncPushSubscription();
  }, [user, deviceNotifState]);
  const dueTodayRef = useRef<{ bills: Bill[]; today: string }>({
    bills: [],
    today: "",
  });
  useEffect(() => {
    const unpaidToday = (snapshot?.due_today || []).filter(
      (b) =>
        b.status !== "Pagado" &&
        (b.remaining_cents === null || b.remaining_cents > 0),
    );
    dueTodayRef.current = {
      bills: unpaidToday,
      today: snapshot?.today || "",
    };
    if (snapshot && unpaidToday.length === 0) {
      void clearDueTodayNotifications();
      if (user) void markPushEntryNotified(true);
    }
  }, [snapshot, user]);
  const handleEnableDeviceNotifications = useCallback(async () => {
    const result = await enableDeviceNotifications();
    setDeviceNotifState(result.permission);
    if (result.permission === "granted") {
      notify("Notificaciones en este dispositivo activadas.");
      if (snapshot?.due_today?.length) {
        await notifyDueTodayOnDevice(snapshot.due_today, snapshot.today, {
          force: true,
        });
      }
    } else if (result.permission === "denied") {
      notify(
        "El navegador bloqueó las notificaciones. Actívalas desde los permisos del sitio.",
      );
    } else {
      notify("Tu navegador no admite notificaciones de dispositivo.");
    }
  }, [notify, snapshot]);
  const refresh = useCallback(async () => {
    if (!user) return;
    const version = ++requestVersion.current;
    try {
      const [d, s, r] = await Promise.all([
        api<Dashboard>(`/dashboard?month=${month}`),
        api<Supplier[]>("/suppliers"),
        api<Review[]>(`/reviews?month=${month}`).catch(() => []),
      ]);
      if (version !== requestVersion.current) return;
      setData(d);
      setSuppliers(s);
      setReviews(r);
      setError("");
    } catch (e) {
      if (version !== requestVersion.current) return;
      if (e instanceof ApiError && e.status === 401) {
        setUser(null);
        setData(null);
        setCsrf("");
        setPage("summary");
        return;
      }
      if (version === requestVersion.current) setError((e as Error).message);
    }
  }, [user, month]);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const hasDueToday = Boolean(snapshot?.due_today?.length);
  useEffect(() => {
    if (!user || !hasDueToday || deviceNotifState !== "granted") return;
    let active = true;
    const CHECK_EVERY_MS = 60 * 1000;
    const fire = async (isEntry: boolean) => {
      try {
        const slot = await claimNotificationSlot({ entry: isEntry });
        if (!active) return;
        const unpaidToday = (slot.due_today || []).filter(
          (b) =>
            b.status !== "Pagado" &&
            (b.remaining_cents === null || b.remaining_cents > 0),
        );
        dueTodayRef.current = {
          bills: unpaidToday,
          today: slot.today || "",
        };
        if (!unpaidToday.length) {
          await clearDueTodayNotifications();
          void refreshRef.current();
          return;
        }
        if (slot.allowed) {
          await notifyDueTodayOnDevice(unpaidToday, slot.today, {
            force: true,
          });
        }
      } catch {
        // Ignore transient network errors while checking due-today alerts.
      }
    };
    void fire(true);
    const timer = setInterval(() => void fire(false), CHECK_EVERY_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [user?.id, hasDueToday, deviceNotifState]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    if (!user || selected !== null || editor) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 20000);
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [user, selected, editor, refresh]);
  function changeMonth(step: number) {
    const [year, m] = month.split("-").map(Number);
    const next = new Date(Date.UTC(year, m - 1 + step, 1))
      .toISOString()
      .slice(0, 7);
    if (next >= "1900-01" && next <= "2099-12") setMonth(next);
  }
  const onNavigate = (id: string) => {
    if (!user || !navigation(user).some((n) => n.id === id)) return;
    setPage(id);
    setNotifications(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const saved = (newMonth?: string) => {
    setEditor(null);
    if (newMonth && newMonth !== month) setMonth(newMonth);
    else void refresh();
    notify("Cambios guardados.");
  };
  async function logout() {
    setLogoutBusy(true);
    setLogoutError("");
    try {
      await send("/auth/logout", {});
      requestVersion.current++;
      setUser(null);
      setData(null);
      setCsrf("");
      setPage("summary");
      setLogoutPrompt(false);
      setLoginNotice("Sesión cerrada correctamente.");
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        setUser(null);
        setData(null);
        setLogoutPrompt(false);
        setLoginNotice("Tu sesión ya estaba cerrada.");
      } else setLogoutError((e as Error).message);
    } finally {
      setLogoutBusy(false);
    }
  }
  if (checking)
    return (
      <div className="loading-screen">
        Luciana<span>Cargando tu espacio…</span>
      </div>
    );
  if (paymentReturn)
    return (
      <PaymentReturn
        kind={paymentReturn}
        user={user}
        onDone={(billId) => {
          window.history.replaceState({}, "", "/");
          setPaymentReturn(null);
          if (billId) setSelected(billId);
          void refresh();
        }}
      />
    );
  if (!user)
    return (
      <Login
        onLogin={(u) => {
          setLoginNotice("");
          setUser(u);
        }}
        notice={loginNotice}
      />
    );
  const title =
    page === "summary"
      ? "Deudas del mes"
      : navigation(user).find((x) => x.id === page)?.label || "Pagos";
  const subtitle: Record<string, string> = {
    summary:
      user.role === "owner"
        ? "Revisa tus obligaciones, sus recibos y lo que falta pagar."
        : "Registra recibos y pagos desde la lista mensual.",
    bills: "Controla cada obligación, desde el pendiente hasta su comprobante.",
    templates: "Una lista que recuerda por ti, todos los meses.",
    suppliers:
      "Crea nuevos proveedores o entidades; aparecerán automáticamente en el selector al registrar nuevas deudas.",
    history: "Cada movimiento queda registrado.",
    settings:
      user.role === "owner"
        ? "Administra el equipo y el acceso de tu cuenta."
        : "Administra proveedores, entidades y el acceso de tu cuenta.",
    cash: "Entregas, pagos y devoluciones con su respaldo.",
    loans:
      "Organiza contratos y cuotas sin modificar los importes registrados.",
    reviews:
      user.role === "owner"
        ? "Comprueba cada constancia y deja observaciones claras."
        : "Consulta el estado de tus constancias y atiende las observaciones.",
    cards:
      "Agrega y administra las tarjetas y billeteras digitales habilitadas para pagar directo a proveedores.",
    reports:
      "Entiende cómo se distribuyen los gastos y los abonos registrados.",
    team: "Accesos individuales con responsabilidades claras.",
  };
  return (
    <Shell
      user={user}
      page={page}
      pendingReviews={
        reviews.filter(
          (r) =>
            (r.review_status || "pending") ===
            (user.role === "owner" ? "pending" : "observed"),
        ).length
      }
      onNavigate={onNavigate}
      onLogout={() => {
        setLogoutError("");
        setLogoutPrompt(true);
      }}
    >
      <div className="topbar">
        <div className="topbar-left">
          <span className="workspace-role">
            {user.role === "owner" ? "Gerente" : "Asistente"}
          </span>
          {demo ? (
            <span className="demo-label">Demostración · Datos ficticios</span>
          ) : (
            <span className="workspace-label">Control de gastos</span>
          )}
        </div>
        <div className="topbar-right">
          <button
            className="icon-button sync-button"
            aria-label="Actualizar datos"
            onClick={() => void refresh()}
          >
            <RefreshCw size={18} />
          </button>
          <button
            className="icon-button month-step"
            aria-label="Mes anterior"
            disabled={month === "1900-01"}
            onClick={() => changeMonth(-1)}
          >
            <ChevronLeft size={21} />
          </button>
          <label className="month-control">
            <CalendarDays size={17} />
            <input
              type="month"
              aria-label="Mes de consulta"
              min="1900-01"
              max="2099-12"
              value={month}
              onChange={(e) => {
                if (e.target.value) setMonth(e.target.value);
              }}
            />
          </label>
          <button
            className="icon-button month-step"
            aria-label="Mes siguiente"
            disabled={month === "2099-12"}
            onClick={() => changeMonth(1)}
          >
            <ChevronRight size={21} />
          </button>
          <button
            className="bell-button icon-button"
            aria-label={`Notificaciones: ${data?.notifications.length || 0}`}
            aria-expanded={notifications}
            onClick={() => setNotifications(!notifications)}
          >
            <Bell size={20} />
            {data?.notifications.length ? <i /> : null}
          </button>
        </div>
        {notifications ? (
          <div className="notification-popover">
            <div className="section-head">
              <h3>Vencimientos y avisos</h3>
              <button
                className="icon-button"
                aria-label="Cerrar notificaciones"
                onClick={() => setNotifications(false)}
              >
                <X size={17} />
              </button>
            </div>
            {data?.due_today?.length ? (
              <div className="popover-due-today">
                <strong>
                  Vencen hoy ({data.due_today.length})
                </strong>
                {data.due_today.map((b) => (
                  <button
                    key={`today-${b.id}`}
                    onClick={() => {
                      setSelected(b.id);
                      setNotifications(false);
                    }}
                  >
                    <span>
                      <strong>{b.title}</strong>
                      <small>Vence hoy · {b.supplier}</small>
                    </span>
                    <ChevronRight size={16} />
                  </button>
                ))}
              </div>
            ) : null}
            {data?.notifications.length ? (
              data.notifications.map((b) => (
                <button
                  key={b.id}
                  onClick={() => {
                    setSelected(b.id);
                    setNotifications(false);
                  }}
                >
                  <span>
                    <strong>{b.title}</strong>
                    <small>
                      {b.due_date === data.today ? "Vence hoy" : b.status} ·{" "}
                      {shortDate(b.due_date)}
                    </small>
                  </span>
                  <ChevronRight size={16} />
                </button>
              ))
            ) : (
              <p className="muted">
                No hay avisos para tu rol con la anticipación configurada.
              </p>
            )}
            <div className="popover-device-footer">
              {deviceNotifState === "granted" ? (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    void syncPushSubscription()
                      .then(() => triggerServerPushTest(10))
                      .then(() => {
                        notify(
                          "Push programado en 10 seg: cierra esta pestaña para ver llegar la notificación sin abrir el sistema.",
                        );
                      })
                      .catch(() => {
                        if (data?.due_today?.length) {
                          void notifyDueTodayOnDevice(
                            data.due_today,
                            data.today,
                            { force: true },
                          );
                        }
                      });
                  }}
                >
                  Probar Push con app cerrada (en 10 seg)
                </button>
              ) : (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => void handleEnableDeviceNotifications()}
                >
                  Activar notificaciones Push en este dispositivo
                </button>
              )}
            </div>
          </div>
        ) : null}
      </div>
      <header className="page-header">
        <div>
          <h1>{title}</h1>
          <p>{subtitle[page]}</p>
        </div>
      </header>
      {error ? (
        <div className="error-banner" role="alert">
          {error}
          <button className="button" onClick={() => void refresh()}>
            <RefreshCw size={15} />
            Reintentar
          </button>
        </div>
      ) : null}
      {!data && !error ? <p className="muted">Cargando pagos…</p> : null}
      {data && page === "summary" ? (
        <RoleOverview
          data={data}
          user={user}
          onSelect={setSelected}
          onNew={() => setEditor({ type: "bill" })}
          notify={notify}
          onEnableDeviceNotifications={() => void handleEnableDeviceNotifications()}
        />
      ) : null}
      {data && page === "reviews" ? (
        <Reviews
          items={reviews}
          user={user}
          onChanged={() => void refresh()}
          onSelect={setSelected}
          notify={notify}
        />
      ) : null}
      {page === "suppliers" && user.role === "assistant" ? (
        <Suppliers
          standalone
          items={suppliers}
          user={user}
          onNew={() => setEditor({ type: "supplier" })}
          onEdit={(supplier) => setEditor({ type: "supplier", supplier })}
          onCreated={(supplier) => {
            setSuppliers((previous) =>
              [...previous.filter((s) => s.id !== supplier.id), supplier].sort(
                (a, b) => a.name.localeCompare(b.name),
              ),
            );
            void refresh();
          }}
          notify={notify}
        />
      ) : null}
      {page === "cards" && user.role === "owner" ? (
        <PaymentMethodsSettings notify={notify} standalone />
      ) : null}
      {data && page === "reports" && user.role === "owner" ? (
        <Reports
          data={data}
          user={user}
          onSelect={setSelected}
          notify={notify}
        />
      ) : null}
      {data && page === "loans" ? (
        <Loans
          suppliers={suppliers}
          user={user}
          version={data}
          onSupplierCreated={(supplier) =>
            setSuppliers((previous) => [
              ...previous.filter((s) => s.id !== supplier.id),
              supplier,
            ])
          }
          onChanged={() => void refresh()}
          onSelect={setSelected}
        />
      ) : null}
      {page === "cash" ? (
        <Cash
          user={user}
          month={month}
          refreshKey={snapshot}
          onSelect={setSelected}
          onChanged={() => void refresh()}
        />
      ) : null}
      {page === "settings" ? (
        <SettingsView
          user={user}
          suppliers={suppliers}
          dueToday={data?.due_today || []}
          today={data?.today || ""}
          onNewSupplier={() => setEditor({ type: "supplier" })}
          onEditSupplier={(supplier) =>
            setEditor({ type: "supplier", supplier })
          }
          notify={notify}
          publicDemo={demo}
        />
      ) : null}
      <p className="workspace-footer">
        Luciana Gestión de Pagos · Montos en soles · Horario de Lima, Perú
      </p>
      {selected !== null && !editor ? (
        <BillDetail
          id={selected}
          user={user}
          onClose={() => setSelected(null)}
          onChanged={() => void refresh()}
          onEdit={(bill) => {
            setSelected(null);
            setEditor({ type: "bill", bill });
          }}
          notify={notify}
        />
      ) : null}
      {editor?.type === "bill" && user.role === "assistant" ? (
        <BillForm
          suppliers={suppliers}
          month={month}
          bill={editor.bill}
          onSupplierCreated={(supplier) =>
            setSuppliers((previous) => [
              ...previous.filter((s) => s.id !== supplier.id),
              supplier,
            ])
          }
          onClose={() => setEditor(null)}
          onSaved={saved}
        />
      ) : null}
      {editor?.type === "supplier" ? (
        <SupplierForm
          supplier={editor.supplier}
          onClose={() => setEditor(null)}
          onSaved={saved}
        />
      ) : null}

      {logoutPrompt ? (
        <Modal
          title="¿Cerrar sesión?"
          busy={logoutBusy}
          onClose={() => {
            if (!logoutBusy) setLogoutPrompt(false);
          }}
        >
          <div className="form-body">
            <p>
              Tu trabajo guardado se conservará. Tendrás que iniciar sesión para
              volver a entrar.
            </p>
            <FormError message={logoutError} />
            <div className="form-actions">
              <button
                className="button"
                disabled={logoutBusy}
                onClick={() => setLogoutPrompt(false)}
              >
                Cancelar
              </button>
              <button
                className="button primary"
                disabled={logoutBusy}
                onClick={() => void logout()}
              >
                {logoutBusy ? "Cerrando…" : "Sí, cerrar sesión"}
              </button>
            </div>
          </div>
        </Modal>
      ) : null}
      {toast ? (
        <div role="status" className="toast">
          <CheckCircle2 size={19} />
          {toast}
          <button aria-label="Cerrar aviso" onClick={() => setToast("")}>
            <X size={16} />
          </button>
        </div>
      ) : null}
    </Shell>
  );
}
