import { useEffect, useState } from "react";
import { KeyRound, BellRing, CheckCircle2, Clock3 } from "lucide-react";
import { Field, FormError, Submit, formData } from "../components/ui";
import { send } from "../lib/api";
import {
  getDeviceNotificationState,
  enableDeviceNotifications,
  disableDeviceNotifications,
  syncPushSubscription,
  triggerServerPushTest,
  notifyDueTodayOnDevice,
  type DeviceNotificationState,
} from "../lib/device-notifications";
import { Suppliers } from "./Management";
import { Team } from "./Team";
import { PaymentMethodsSettings } from "./PaymentMethodsSettings";
import type { Bill, Supplier, User } from "../types";

export function SettingsView({
  user,
  suppliers,
  dueToday = [],
  today = "",
  onNewSupplier,
  onEditSupplier,
  notify,
  publicDemo,
}: {
  user: User;
  suppliers: Supplier[];
  dueToday?: Bill[];
  today?: string;
  onNewSupplier: () => void;
  onEditSupplier: (supplier: Supplier) => void;
  notify: (s: string) => void;
  publicDemo: boolean;
}) {
  return (
    <div className="settings-grid">
      {user.role === "owner" ? (
        <section className="full-span settings-access">
          <PaymentMethodsSettings notify={notify} />
          <DeviceNotificationsPanel
            dueToday={dueToday}
            today={today}
            notify={notify}
          />
          <h2>Equipo y acceso</h2>
          <Team user={user} notify={notify} publicDemo={publicDemo} />
          <AccountAccess user={user} notify={notify} />
        </section>
      ) : (
        <>
          <div className="full-span">
            <Suppliers
              items={suppliers}
              user={user}
              onNew={onNewSupplier}
              onEdit={onEditSupplier}
            />
          </div>
          <DeviceNotificationsPanel
            dueToday={dueToday}
            today={today}
            notify={notify}
          />
          <AccountAccess user={user} notify={notify} />
        </>
      )}
    </div>
  );
}

function DeviceNotificationsPanel({
  dueToday,
  today,
  notify,
}: {
  dueToday: Bill[];
  today: string;
  notify: (s: string) => void;
}) {
  const [state, setState] = useState<DeviceNotificationState>(() =>
    getDeviceNotificationState(),
  );
  const [pushReady, setPushReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [countdownMsg, setCountdownMsg] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (state !== "granted") return;
    let active = true;
    void syncPushSubscription().then((r) => {
      if (active) setPushReady(r.pushSubscribed);
    });
    return () => {
      active = false;
    };
  }, [state]);

  async function handleEnable() {
    setBusy(true);
    setError("");
    try {
      const res = await enableDeviceNotifications();
      setState(res.permission);
      setPushReady(res.pushSubscribed);
      if (res.permission === "granted") {
        notify(
          res.pushSubscribed
            ? "Web Push activado: recibirás alertas aunque cierres Luciana."
            : "Notificaciones en este dispositivo activadas.",
        );
        if (dueToday.length) {
          await notifyDueTodayOnDevice(dueToday, today, { force: true });
        }
      } else if (res.permission === "denied") {
        notify(
          "El navegador bloqueó las notificaciones. Actívalas desde el candado de la barra de direcciones.",
        );
      }
      if (res.error) setError(res.error);
    } finally {
      setBusy(false);
    }
  }

  async function handleServerPush(delaySeconds: number) {
    setBusy(true);
    setError("");
    setCountdownMsg("");
    try {
      if (!pushReady) {
        const synced = await syncPushSubscription();
        setPushReady(synced.pushSubscribed);
        if (!synced.pushSubscribed) {
          if (delaySeconds === 0) {
            await notifyDueTodayOnDevice(dueToday, today, { force: true });
            notify("Notificación local enviada al dispositivo.");
            return;
          }
          throw new Error(
            synced.error ||
              "El servidor Web Push no está activo en este entorno (prueba desde https://luciana-cik.pages.dev).",
          );
        }
      }
      const res = await triggerServerPushTest(delaySeconds);
      if (res.scheduled) {
        const msg = `Push programado en ${delaySeconds} segundos. ¡Cierra esta pestaña ahora y verás llegar la notificación nativa al dispositivo sin entrar al sistema!`;
        setCountdownMsg(msg);
        notify(msg);
      } else {
        notify("Notificación Web Push real enviada desde la nube a tu dispositivo.");
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel settings-panel full-span">
      <div className="section-head">
        <div>
          <h2>
            <BellRing size={20} /> Notificaciones en el dispositivo (Web Push en
            segundo plano)
          </h2>
          <p className="muted">
            Recibe una alerta nativa en tu computadora o celular cuando una deuda
            vence hoy: <strong>al entrar al sistema y cada 10 minutos</strong>,{" "}
            <strong>esté o no Chrome abierto</strong>. Apenas se paga la deuda,
            la notificación se detiene automáticamente.
          </p>
        </div>
        <span
          className={`badge ${
            state === "granted"
              ? "green"
              : state === "denied"
                ? "red"
                : "amber"
          }`}
        >
          {state === "granted"
            ? pushReady
              ? "Web Push activo (app cerrada)"
              : "Activas en este dispositivo"
            : state === "denied"
              ? "Bloqueadas en el navegador"
              : state === "unsupported"
                ? "No compatible"
                : "Pendiente de activar"}
        </span>
      </div>
      <FormError message={error} />
      {countdownMsg ? (
        <div className="direct-success-box" role="status">
          <Clock3 size={18} />
          <div>
            <strong>{countdownMsg}</strong>
          </div>
        </div>
      ) : null}
      <div className="device-notif-actions">
        {state !== "granted" ? (
          <button
            type="button"
            className="button primary"
            disabled={busy || state === "unsupported"}
            onClick={() => void handleEnable()}
          >
            <BellRing size={16} />
            {busy ? "Activando…" : "Activar notificaciones Push en este dispositivo"}
          </button>
        ) : (
          <div className="button-row">
            <span className="device-notif-ok">
              <CheckCircle2 size={16} />
              {pushReady ? "Suscripción Web Push registrada" : "Service Worker activo"} ·{" "}
              {dueToday.length}{" "}
              {dueToday.length === 1 ? "deuda vence hoy" : "deudas vencen hoy"}
            </span>
            <button
              type="button"
              className="button outline-green"
              disabled={busy}
              onClick={() => void handleServerPush(0)}
            >
              <BellRing size={15} />
              Probar Push ahora
            </button>
            <button
              type="button"
              className="button primary"
              disabled={busy}
              onClick={() => void handleServerPush(10)}
            >
              <Clock3 size={15} />
              Probar con app cerrada (10 seg)
            </button>
            {pushReady ? (
              <button
                type="button"
                className="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await disableDeviceNotifications();
                    setPushReady(false);
                    notify("Alertas Push en segundo plano desactivadas en este dispositivo.");
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Pausar Push
              </button>
            ) : null}
          </div>
        )}
      </div>
    </section>
  );
}

function AccountAccess({
  user,
  notify,
}: {
  user: User;
  notify: (s: string) => void;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <section className="panel settings-panel full-span">
      <h2>
        <KeyRound size={21} /> Acceso de tu cuenta
      </h2>
      {user.demo ? (
        <p className="muted">
          Esta cuenta pública permite explorar el rol con información ficticia
          compartida. Para identificar a cada integrante, usa cuentas privadas.
          El gerente administra los accesos desde Equipo; las cuentas de
          demostración no administran usuarios privados.
        </p>
      ) : (
        <form
          className="password-form"
          onSubmit={async (e) => {
            const node = e.currentTarget,
              f = formData(e);
            setBusy(true);
            setError("");
            try {
              await send("/auth/password", {
                current: f.get("current"),
                password: f.get("password"),
              });
              node.reset();
              notify("Contraseña actualizada.");
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <Field label="Contraseña actual">
            <input
              name="current"
              type="password"
              autoComplete="current-password"
              required
            />
          </Field>
          <Field label="Nueva contraseña (12 caracteres o más)">
            <input
              name="password"
              type="password"
              autoComplete="new-password"
              minLength={12}
              maxLength={128}
              required
            />
          </Field>
          <Submit busy={busy}>Actualizar contraseña</Submit>
          <FormError message={error} />
        </form>
      )}
    </section>
  );
}
