// Pure Web Crypto RFC 8291 (aes128gcm) + RFC 8292 (VAPID ES256) Web Push engine.
// Works natively in Cloudflare Workers and Node.js 22+ with zero external dependencies.

const te = new TextEncoder();

export function b64urlEncode(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  for (let i = 0; i < arr.length; i++) binary += String.fromCharCode(arr[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function b64urlDecode(str) {
  const padded = String(str).replace(/-/g, "+").replace(/_/g, "/") +
    "=".repeat((4 - (String(str).length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function concatBytes(...chunks) {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

async function hmacSha256(keyBytes, dataBytes) {
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, dataBytes));
}

export async function generateVapidKeys() {
  const keyPair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const pubRaw = new Uint8Array(await crypto.subtle.exportKey("raw", keyPair.publicKey));
  const privJwk = await crypto.subtle.exportKey("jwk", keyPair.privateKey);
  return {
    publicKey: b64urlEncode(pubRaw),
    privateKeyJwk: JSON.stringify(privJwk),
  };
}

export async function createVapidAuthHeader(endpoint, { publicKey, privateKeyJwk, subject }) {
  const audience = new URL(endpoint).origin;
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
  const header = b64urlEncode(te.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const payload = b64urlEncode(
    te.encode(
      JSON.stringify({
        aud: audience,
        exp,
        sub: subject || "mailto:admin@luciana.local",
      }),
    ),
  );
  const signingInput = `${header}.${payload}`;
  const jwk = typeof privateKeyJwk === "string" ? JSON.parse(privateKeyJwk) : privateKeyJwk;
  const privateKey = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const sig = new Uint8Array(
    await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      privateKey,
      te.encode(signingInput),
    ),
  );
  const jwt = `${signingInput}.${b64urlEncode(sig)}`;
  return `vapid t=${jwt}, k=${publicKey}`;
}

export async function encryptWebPushPayload(subscription, payloadObject) {
  const uaPublicBytes = b64urlDecode(subscription.keys.p256dh);
  const authSecret = b64urlDecode(subscription.keys.auth);
  const plaintext = te.encode(
    typeof payloadObject === "string" ? payloadObject : JSON.stringify(payloadObject),
  );

  // Ephemeral ECDH P-256 keypair for this push message
  const asKeyPair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
  const asPublicBytes = new Uint8Array(
    await crypto.subtle.exportKey("raw", asKeyPair.publicKey),
  );
  const uaPublicKey = await crypto.subtle.importKey(
    "raw",
    uaPublicBytes,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "ECDH", public: uaPublicKey },
      asKeyPair.privateKey,
      256,
    ),
  );

  // RFC 8291 key schedule
  const keyInfo = concatBytes(
    te.encode("WebPush: info\0"),
    uaPublicBytes,
    asPublicBytes,
  );
  const prkKey = await hmacSha256(authSecret, ecdhSecret);
  const ikm = await hmacSha256(prkKey, concatBytes(keyInfo, new Uint8Array([1])));

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmacSha256(salt, ikm);
  const cek = (
    await hmacSha256(
      prk,
      concatBytes(te.encode("Content-Encoding: aes128gcm\0"), new Uint8Array([1])),
    )
  ).slice(0, 16);
  const nonce = (
    await hmacSha256(
      prk,
      concatBytes(te.encode("Content-Encoding: nonce\0"), new Uint8Array([1])),
    )
  ).slice(0, 12);

  // Final record delimiter 0x02
  const padded = concatBytes(plaintext, new Uint8Array([2]));
  const aesKey = await crypto.subtle.importKey(
    "raw",
    cek,
    { name: "AES-GCM" },
    false,
    ["encrypt"],
  );
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aesKey, padded),
  );

  // aes128gcm content-coding header: salt(16) || rs(4 BE) || idlen(1) || asPublic(65)
  const header = new Uint8Array(16 + 4 + 1 + asPublicBytes.length);
  header.set(salt, 0);
  const view = new DataView(header.buffer);
  view.setUint32(16, 4096, false);
  header[20] = asPublicBytes.length;
  header.set(asPublicBytes, 21);

  return concatBytes(header, ciphertext);
}

export async function sendWebPush(subscription, payloadObject, vapid) {
  if (!subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
    return { ok: false, status: 0, expired: false, error: "Suscripción sin claves Push." };
  }
  const [authorization, body] = await Promise.all([
    createVapidAuthHeader(subscription.endpoint, vapid),
    encryptWebPushPayload(subscription, payloadObject),
  ]);
  const res = await fetch(subscription.endpoint, {
    method: "POST",
    headers: {
      Authorization: authorization,
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: "300",
      Topic: "luciana-due-today",
      Urgency: "high",
    },
    body,
  });
  const expired = res.status === 404 || res.status === 410;
  return {
    ok: res.ok,
    status: res.status,
    expired,
    error: res.ok ? "" : await res.text().catch(() => `HTTP ${res.status}`),
  };
}

export function buildDueTodayPushPayload(dueTodayBills, date) {
  if (!dueTodayBills.length) {
    return {
      title: "Luciana · Recordatorio de prueba",
      body: `Tus notificaciones en segundo plano están activas (${date}).`,
      tag: "luciana-due-today",
      date,
      url: "/",
    };
  }
  if (dueTodayBills.length === 1) {
    const b = dueTodayBills[0];
    const amount =
      b.remaining_cents != null
        ? `S/ ${(b.remaining_cents / 100).toFixed(2)}`
        : "Monto por definir";
    return {
      title: `Deuda vence hoy: ${b.title}`,
      body: `${b.supplier} · ${amount} · Vence hoy (${date})`,
      tag: "luciana-due-today",
      date,
      url: `/?bill=${b.id}`,
    };
  }
  const total = dueTodayBills.reduce((s, b) => s + (b.remaining_cents || 0), 0);
  const preview = dueTodayBills
    .slice(0, 3)
    .map((b) => b.title)
    .join(", ");
  return {
    title: `Luciana · ${dueTodayBills.length} deudas vencen hoy`,
    body: `${preview}${dueTodayBills.length > 3 ? "…" : ""} · Pendiente S/ ${(total / 100).toFixed(2)}`,
    tag: "luciana-due-today",
    date,
    url: `/?bill=${dueTodayBills[0].id}`,
  };
}

export const PUSH_REMINDER_INTERVAL_MS = 10 * 60 * 1000;
// 15s tolerance absorbs Cloudflare cron jitter (e.g. 599.6s instead of 600.0s)
// so reminders fire right at minute 10 instead of slipping to minute 11.
const CRON_INTERVAL_THRESHOLD_MS = 9 * 60 * 1000 + 45 * 1000;

export async function dispatchDueTodayPush(
  db,
  state,
  env,
  { onlyUserId = null, forceTest = false, respectInterval = false } = {},
) {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) {
    return { sent: 0, failed: 0, removed: 0, configured: false };
  }
  const vapid = {
    publicKey: env.VAPID_PUBLIC_KEY,
    privateKeyJwk: env.VAPID_PRIVATE_KEY,
    subject: env.VAPID_SUBJECT || "mailto:admin@luciana.local",
  };
  const allSubs = (state.device_subscriptions || []).filter(
    (s) =>
      s.keys?.p256dh &&
      s.keys?.auth &&
      /^https:\/\//.test(s.endpoint || "") &&
      (onlyUserId == null || s.user_id === onlyUserId),
  );
  if (!allSubs.length) {
    return { sent: 0, failed: 0, removed: 0, configured: true, noSubscriptions: true };
  }
  const { activeExpense } = await import("./expenses.mjs");
  const { decorate } = await import("./cloud-state.mjs");
  const { today } = await import("./domain.mjs");
  const date = today();
  const dueToday = state.bills
    .filter((b) => activeExpense(state, b))
    .map((b) => decorate(state, b))
    .filter(
      (b) =>
        b.status !== "Pagado" &&
        (b.remaining_cents === null || b.remaining_cents > 0) &&
        b.due_date === date,
    );

  if (!dueToday.length && !forceTest) {
    return { sent: 0, failed: 0, removed: 0, configured: true, dueTodayCount: 0 };
  }

  const now = Date.now();
  const globalLastSent = Number(state.push_last_sent_at || 0);
  if (respectInterval && globalLastSent > 0 && now - globalLastSent < CRON_INTERVAL_THRESHOLD_MS) {
    return {
      sent: 0,
      failed: 0,
      removed: 0,
      configured: true,
      dueTodayCount: dueToday.length,
      skippedInterval: true,
    };
  }

  // Deduplicate by endpoint so one browser never gets two notifications
  const uniqueByEndpoint = [];
  const seenEndpoints = new Set();
  for (const s of allSubs) {
    if (seenEndpoints.has(s.endpoint)) continue;
    seenEndpoints.add(s.endpoint);
    if (respectInterval) {
      const subLast = Number(s.last_sent_at || 0);
      if (subLast > 0 && now - subLast < CRON_INTERVAL_THRESHOLD_MS) continue;
    }
    uniqueByEndpoint.push(s);
  }
  const subs = uniqueByEndpoint;

  if (!subs.length) {
    return {
      sent: 0,
      failed: 0,
      removed: 0,
      configured: true,
      dueTodayCount: dueToday.length,
      skippedInterval: true,
    };
  }

  const payload = buildDueTodayPushPayload(dueToday, date);
  const expiredEndpoints = new Set();
  const sentEndpoints = new Set();
  let sent = 0;
  let failed = 0;
  let lastError = "";

  for (const sub of subs) {
    const r = await sendWebPush(sub, payload, vapid);
    if (r.ok) {
      sent++;
      sentEndpoints.add(sub.endpoint);
    } else {
      failed++;
      lastError = r.error || `HTTP ${r.status}`;
      if (r.expired) expiredEndpoints.add(sub.endpoint);
    }
  }

  if ((expiredEndpoints.size > 0 || (sentEndpoints.size > 0 && !forceTest)) && db) {
    const { mutateState } = await import("./cloud-state.mjs");
    const stamp = Date.now();
    await mutateState(db, (s) => {
      if (expiredEndpoints.size > 0) {
        s.device_subscriptions = (s.device_subscriptions || []).filter(
          (x) => !expiredEndpoints.has(x.endpoint),
        );
      }
      if (sentEndpoints.size > 0 && !forceTest) {
        s.push_last_sent_at = stamp;
        for (const sub of s.device_subscriptions || []) {
          if (sentEndpoints.has(sub.endpoint)) {
            sub.last_sent_at = stamp;
          }
        }
      }
    }).catch(() => {});
  }

  return {
    sent,
    failed,
    removed: expiredEndpoints.size,
    configured: true,
    dueTodayCount: dueToday.length,
    lastError,
  };
}
