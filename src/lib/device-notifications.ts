import { send } from "./api";
import type { Bill } from "../types";

export type DeviceNotificationState =
  | "unsupported"
  | "default"
  | "granted"
  | "denied";

const STORAGE_KEY = "luciana:notified-due-today";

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

export async function enableDeviceNotifications(): Promise<{
  permission: DeviceNotificationState;
  backgroundSync: boolean;
}> {
  if (!isDeviceNotificationSupported()) {
    return { permission: "unsupported", backgroundSync: false };
  }
  const permission = (await Notification.requestPermission()) as DeviceNotificationState;
  let backgroundSync = false;
  if (permission === "granted") {
    const reg = await registerNotificationWorker();
    if (reg) {
      try {
        const periodic = (reg as ServiceWorkerRegistration & {
          periodicSync?: { register: (tag: string, opts: { minInterval: number }) => Promise<void> };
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
      try {
        await send("/push/subscribe", {
          endpoint: `device-sw://${window.location.origin}/${navigator.userAgent.slice(0, 60)}`,
          device_label: `${navigator.platform || "Dispositivo"} · Notificaciones activas`,
        });
      } catch {
        // Ignore if not authenticated yet.
      }
    }
  }
  return { permission, backgroundSync };
}

export async function notifyDueTodayOnDevice(
  bills: Bill[],
  today: string,
  options: { force?: boolean } = {},
): Promise<{ sent: boolean; count: number; reason?: string }> {
  if (!isDeviceNotificationSupported()) {
    return { sent: false, count: 0, reason: "unsupported" };
  }
  if (Notification.permission !== "granted") {
    return { sent: false, count: 0, reason: Notification.permission };
  }
  if (!bills.length) {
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
        tag: options.force ? `clara-test-${Date.now()}` : `clara-due-today-${today}-${b.id}`,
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
          tag: options.force ? `clara-test-${Date.now()}` : `clara-due-today-${today}`,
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
      tag: options.force ? `clara-test-${Date.now()}` : `clara-due-today-${today}`,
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
