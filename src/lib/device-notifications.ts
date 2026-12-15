import { api, send, getCsrf } from "./api";
import type { Bill } from "../types";

export type DeviceNotificationState =
  | "unsupported"
  | "default"
  | "granted"
  | "denied";

const STORAGE_KEY = "luciana:notified-due-today";

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const output = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i);
  return output;
}

export function isDeviceNotificationSupported(): boolean {
  return typeof window !== "undefined" && "Notification" in window;
}

export function getDeviceNotificationState(): DeviceNotificationState {
  if (!isDeviceNotificationSupported()) return "unsupported";
  return Notification.permission as DeviceNotificationState;
}

export async function registerNotificationWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return null;
  }
  try {
    const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    return reg;
  } catch {
    return null;
  }
}

export async function syncPushSubscription(): Promise<{
  pushSubscribed: boolean;
  configured: boolean;
  error?: string;
}> {
  if (
    typeof window === "undefined" ||
    !("serviceWorker" in navigator) ||
    !("PushManager" in window) ||
    Notification.permission !== "granted"
  ) {
    return { pushSubscribed: false, configured: false };
  }
  try {
    const vapid = await api<{
      configured: boolean;
      publicKey: string;
      subscribed_count: number;
    }>("/push/vapid-key");
    if (!vapid.configured || !vapid.publicKey) {
      return { pushSubscribed: false, configured: false };
    }
    await registerNotificationWorker();
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapid.publicKey),
      });
    }
    const json = sub.toJSON();
    if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
      return {
        pushSubscribed: false,
        configured: true,
        error: "El navegador no devolvió claves de suscripción Push.",
      };
    }
    await send("/push/subscribe", {
      endpoint: json.endpoint,
      keys: {
        p256dh: json.keys.p256dh,
        auth: json.keys.auth,
      },
      device_label: `${navigator.platform || "Dispositivo"} · Web Push activo`,
    });
    return { pushSubscribed: true, configured: true };
  } catch (err) {
    return {
      pushSubscribed: false,
      configured: true,
      error: (err as Error).message,
    };
  }
}

export async function enableDeviceNotifications(): Promise<{
  permission: DeviceNotificationState;
  pushSubscribed: boolean;
  backgroundSync: boolean;
  error?: string;
}> {
  if (!isDeviceNotificationSupported()) {
    return {
      permission: "unsupported",
      pushSubscribed: false,
      backgroundSync: false,
    };
  }
  const permission = (await Notification.requestPermission()) as DeviceNotificationState;
  let backgroundSync = false;
  let pushSubscribed = false;
  let error: string | undefined;

  if (permission === "granted") {
    const reg = await registerNotificationWorker();
    if (reg) {
      try {
        const periodic = (reg as ServiceWorkerRegistration & {
          periodicSync?: {
            register: (
              tag: string,
              opts: { minInterval: number },
            ) => Promise<void>;
          };
        }).periodicSync;
        if (periodic) {
          await periodic.register("luciana-due-today", {
            minInterval: 12 * 60 * 60 * 1000,
          });
          backgroundSync = true;
        }
      } catch {
        // Periodic background sync requires installed PWA permission in Chromium.
      }
    }
    const push = await syncPushSubscription();
    pushSubscribed = push.pushSubscribed;
    error = push.error;
  }
  return { permission, pushSubscribed, backgroundSync, error };
}

export async function triggerServerPushTest(
  delaySeconds = 0,
  repeatCount = delaySeconds > 0 ? 2 : 1,
): Promise<{ ok: boolean; scheduled: boolean; delay_seconds?: number; repeat_count?: number; sent?: number }> {
  return send("/push/test", { delay_seconds: delaySeconds, repeat_count: repeatCount });
}

export function triggerCloseTabBackgroundPush(): void {
  if (typeof window === "undefined" || Notification.permission !== "granted") {
    return;
  }
  const csrfToken = getCsrf();
  if (!csrfToken) return;
  try {
    void fetch("/api/push/background-beacon", {
      method: "POST",
      keepalive: true,
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": csrfToken,
      },
      body: "{}",
    });
  } catch {
    // Ignore errors during page unload.
  }
}

export async function clearDueTodayNotifications(): Promise<void> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return;
  }
  try {
    const reg = await navigator.serviceWorker.ready;
    const list = await reg.getNotifications();
    for (const n of list) {
      if (!n.tag || n.tag.startsWith("luciana-")) {
        n.close();
      }
    }
    reg.active?.postMessage({ type: "CLEAR_DUE_NOTIFICATIONS" });
  } catch {
    // ignore errors when clearing notifications
  }
}

export async function claimNotificationSlot(
  options: { entry?: boolean; clear?: boolean } = {},
): Promise<{ allowed: boolean; today: string; due_today: Bill[] }> {
  try {
    const res = await send<{
      ok: boolean;
      allowed: boolean;
      today: string;
      due_today: Bill[];
    }>("/push/mark-entry", {
      entry: Boolean(options.entry),
      clear: Boolean(options.clear),
    });
    return {
      allowed: Boolean(res.allowed),
      today: res.today || "",
      due_today: Array.isArray(res.due_today) ? res.due_today : [],
    };
  } catch {
    return { allowed: false, today: "", due_today: [] };
  }
}

export async function markPushEntryNotified(clear = false): Promise<void> {
  await claimNotificationSlot({ clear });
}

export async function disableDeviceNotifications(): Promise<void> {
  if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        const endpoint = sub.endpoint;
        await sub.unsubscribe();
        await send("/push/subscribe", { endpoint }, "DELETE").catch(() => {});
        return;
      }
    } catch {
      // fallback below
    }
  }
  await send("/push/subscribe", {}, "DELETE").catch(() => {});
}

export async function notifyDueTodayOnDevice(
  rawBills: Bill[],
  today: string,
  options: { force?: boolean } = {},
): Promise<{ sent: boolean; count: number; reason?: string }> {
  if (!isDeviceNotificationSupported()) {
    return { sent: false, count: 0, reason: "unsupported" };
  }
  if (Notification.permission !== "granted") {
    return { sent: false, count: 0, reason: Notification.permission };
  }
  const bills = rawBills.filter(
    (b) =>
      b.status !== "Pagado" &&
      (b.remaining_cents === null || b.remaining_cents > 0),
  );
  if (!bills.length) {
    await clearDueTodayNotifications();
    return { sent: false, count: 0, reason: "empty" };
  }
  const signature = `${today}:${bills.map((b) => b.id).sort((a, b) => a - b).join(",")}`;
  if (!options.force) {
    try {
      if (window.localStorage.getItem(STORAGE_KEY) === signature) {
        return { sent: false, count: bills.length, reason: "already_notified" };
      }
    } catch {
      // localStorage might be unavailable.
    }
  }
  const reg = await registerNotificationWorker();
  const swReady =
    reg ||
    ("serviceWorker" in navigator
      ? await navigator.serviceWorker.ready.catch(() => null)
      : null);

  if (swReady?.showNotification) {
    // Close any previous Luciana toast first so Windows always pops up a fresh visible banner without stacking.
    try {
      const existing = await swReady.getNotifications({ tag: "luciana-due-today" });
      for (const n of existing) n.close();
    } catch {
      // ignore
    }
    if (bills.length === 1) {
      const b = bills[0];
      const amount =
        b.remaining_cents != null
          ? `S/ ${(b.remaining_cents / 100).toFixed(2)}`
          : "Monto por definir";
      await swReady.showNotification(`Deuda vence hoy: ${b.title}`, {
        body: `${b.supplier} · ${amount} · Vence hoy (${today})`,
        icon: "/favicon.svg",
        badge: "/favicon.svg",
        tag: "luciana-due-today",
        requireInteraction: true,
        data: { url: `/?bill=${b.id}` },
      });
    } else {
      const total = bills.reduce((sum, b) => sum + (b.remaining_cents || 0), 0);
      const preview = bills
        .slice(0, 3)
        .map((b) => b.title)
        .join(", ");
      await swReady.showNotification(
        `Tienes ${bills.length} deudas que vencen hoy`,
        {
          body: `${preview}${bills.length > 3 ? "…" : ""} · Pendiente S/ ${(total / 100).toFixed(2)}`,
          icon: "/favicon.svg",
          badge: "/favicon.svg",
          tag: "luciana-due-today",
          requireInteraction: true,
          data: { url: `/?bill=${bills[0].id}` },
        },
      );
    }
  } else {
    const first = bills[0];
    const title =
      bills.length === 1
        ? `Deuda vence hoy: ${first.title}`
        : `Tienes ${bills.length} deudas que vencen hoy`;
    const body =
      bills.length === 1
        ? `${first.supplier} · Vence hoy (${today})`
        : bills
            .slice(0, 3)
            .map((b) => b.title)
            .join(", ");
    const n = new Notification(title, {
      body,
      icon: "/favicon.svg",
      tag: "luciana-due-today",
    });
    n.onclick = () => {
      window.focus();
    };
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, signature);
  } catch {
    // ignore storage errors
  }
  return { sent: true, count: bills.length };
}
