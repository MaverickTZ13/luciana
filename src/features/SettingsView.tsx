import { useState } from "react";
import { KeyRound, BellRing, CheckCircle2 } from "lucide-react";
import { Field, FormError, Submit, formData } from "../components/ui";
import { send } from "../lib/api";
import {
  getDeviceNotificationState,
  enableDeviceNotifications,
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
  const [busy, setBusy] = useState(false);

  async function handleEnable() {
    setBusy(true);
    try {
      const res = await enableDeviceNotifications();
      setState(res.permission);
      if (res.permission === "granted") {
        notify("Notificaciones en este dispositivo activadas.");
        if (dueToday.length) {
          await notifyDueTodayOnDevice(dueToday, today, { force: true });
        }
      } else if (res.permission === "denied") {
        notify(
          "El navegador bloqueó las notificaciones. Actívalas desde el candado de la barra de direcciones.",
        );
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleTest() {
    setBusy(true);
    try {
      const targetBills: Bill[] = dueToday.length
        ? dueToday
        : [
            {
              id: 0,
              title: "Prueba de recordatorio diario",
              supplier_id: 0,
              supplier: "Luciana Gestión de Pagos",
              category: "Servicios",
              channel: "external",
              amount_cents: 15000,
              paid_cents: 0,
              remaining_cents: 15000,
              due_date: today || new Date().toISOString().slice(0, 10),
              month: (today || new Date().toISOString().slice(0, 7)).slice(0, 7),
              status: "Pendiente",
              approval: "approved",
              notes: "",
              pending_attempt: null,
              pending_reviews: 0,
              observed_reviews: 0,
            },
          ];
      const result = await notifyDueTodayOnDevice(
        targetBills,
        today || new Date().toISOString().slice(0, 10),
        { force: true },
      );
      if (result.sent) {
        notify("Notificación enviada directamente a tu dispositivo.");
      } else {
        notify("Primero activa el permiso de notificaciones del dispositivo.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel settings-panel full-span">
      <div className="section-head">
        <div>
          <h2>
            <BellRing size={20} /> Notificaciones en el dispositivo
          </h2>
          <p className="muted">
            Recibe una alerta nativa en tu computadora o celular cuando una deuda
            vence el día actual, sin necesidad de entrar al sistema ni revisar el
            correo.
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
            ? "Activas en este dispositivo"
            : state === "denied"
              ? "Bloqueadas en el navegador"
              : state === "unsupported"
                ? "No compatible"
                : "Pendiente de activar"}
        </span>
      </div>
      <div className="device-notif-actions">
        {state !== "granted" ? (
          <button
            type="button"
            className="button primary"
            disabled={busy || state === "unsupported"}
            onClick={() => void handleEnable()}
          >
            <BellRing size={16} />
            {busy ? "Activando…" : "Activar notificaciones en este dispositivo"}
          </button>
        ) : (
          <div className="button-row">
            <span className="device-notif-ok">
              <CheckCircle2 size={16} />
              Service Worker registrado · {dueToday.length}{" "}
              {dueToday.length === 1 ? "deuda vence hoy" : "deudas vencen hoy"}
            </span>
            <button
              type="button"
              className="button outline-green"
              disabled={busy}
              onClick={() => void handleTest()}
            >
              <BellRing size={15} />
              Probar notificación en dispositivo
            </button>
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
