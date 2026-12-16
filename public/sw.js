self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

async function showBillNotifications(bills, today) {
  if (!Array.isArray(bills) || !bills.length) return;
  if (bills.length === 1) {
    const b = bills[0];
    const amount =
      b.remaining_cents != null
        ? `S/ ${(b.remaining_cents / 100).toFixed(2)}`
        : "Monto por definir";
    await self.registration.showNotification(`Deuda vence hoy: ${b.title}`, {
      body: `${b.supplier} · ${amount} · Vence hoy (${today})`,
      icon: "/favicon.svg",
      badge: "/favicon.svg",
      tag: `luciana-due-today-${today}-${b.id}`,
      renotify: true,
      requireInteraction: true,
      data: { url: `/?bill=${b.id}` },
    });
    return;
  }
  const total = bills.reduce((sum, b) => sum + (b.remaining_cents || 0), 0);
  const preview = bills
    .slice(0, 3)
    .map((b) => b.title)
    .join(", ");
  await self.registration.showNotification(
    `Tienes ${bills.length} deudas que vencen hoy`,
    {
      body: `${preview}${bills.length > 3 ? "…" : ""} · Pendiente S/ ${(total / 100).toFixed(2)}`,
      icon: "/favicon.svg",
      badge: "/favicon.svg",
      tag: `luciana-due-today-${today}`,
      renotify: true,
      requireInteraction: true,
      data: { url: `/?bill=${bills[0].id}` },
    },
  );
}

async function clearDueNotifications() {
  const list = await self.registration.getNotifications();
  for (const n of list) {
    if (!n.tag || n.tag.startsWith("luciana-")) {
      n.close();
    }
  }
}

self.addEventListener("message", (event) => {
  const payload = event.data;
  if (!payload || typeof payload !== "object") return;
  if (payload.type === "SHOW_DUE_NOTIFICATIONS") {
    event.waitUntil(showBillNotifications(payload.bills || [], payload.today || ""));
  } else if (payload.type === "CLEAR_DUE_NOTIFICATIONS") {
    event.waitUntil(clearDueNotifications());
  }
});

self.addEventListener("periodicsync", (event) => {
  if (event.tag !== "luciana-due-today") return;
  event.waitUntil(
    fetch("/api/notifications/due-today", { credentials: "include" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.due_today?.length) {
          return showBillNotifications(data.due_today, data.today);
        }
      })
      .catch(() => {}),
  );
});

self.addEventListener("push", (event) => {
  let data = {};
  if (event.data) {
    try {
      data = event.data.json();
    } catch {
      data = { body: event.data.text() };
    }
  }
  const title = data.title || "Luciana · Deuda vence hoy";
  const body =
    data.body || "Tienes una obligación que vence hoy en Luciana Gestión de Pagos.";
  event.waitUntil(
    self.registration
      .getNotifications()
      .then((existing) => {
        for (const n of existing) {
          if (!n.tag || n.tag.startsWith("luciana-")) {
            n.close();
          }
        }
        return self.registration.showNotification(title, {
          body,
          icon: "/favicon.svg",
          badge: "/favicon.svg",
          tag: "luciana-due-today",
          renotify: true,
          requireInteraction: true,
          vibrate: [200, 100, 200],
          data: { url: data.url || "/" },
        });
      }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || "/";
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if ("focus" in client) {
            if (targetUrl !== "/" && "navigate" in client) {
              client.navigate(targetUrl);
            }
            return client.focus();
          }
        }
        return self.clients.openWindow(targetUrl);
      }),
  );
});
