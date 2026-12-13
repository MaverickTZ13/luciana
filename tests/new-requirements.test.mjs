import { test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import { memory } from "./helpers/memory.mjs";
import { selectExpenses } from "../shared/expenses.mjs";
import { today } from "../server/domain.mjs";
import {
  generateVapidKeys,
  createVapidAuthHeader,
  encryptWebPushPayload,
  b64urlEncode,
} from "../server/web-push.mjs";

const receipt = (name = "original.pdf") => ({
  name,
  mime: "application/pdf",
  base64: Buffer.from("%PDF-1.4\nDocumento de prueba.").toString("base64"),
});

async function setup() {
  const m = memory(),
    manager = m.client(),
    assistant = m.client();
  for (const [call, role] of [
    [manager, "owner"],
    [assistant, "assistant"],
  ])
    assert.equal((await call("/auth/demo", "POST", { role })).status, 200);
  return { ...m, manager, assistant };
}

test("Req 1: Default view includes current and previous unpaid debts, hides paid debts, and sends monthly PDF via email", async () => {
  const rows = [
    { id: 1, title: "Impaga mes anterior", supplier: "A", month: "2026-09", due_date: "2026-09-20", status: "Vencido" },
    { id: 2, title: "Pagada mes anterior", supplier: "A", month: "2026-09", due_date: "2026-09-10", status: "Pagado" },
    { id: 3, title: "Impaga mes actual", supplier: "B", month: "2026-10", due_date: "2026-10-25", status: "Pendiente" },
    { id: 4, title: "Pagada mes actual", supplier: "B", month: "2026-10", due_date: "2026-10-05", status: "Pagado" },
    { id: 5, title: "Impaga mes futuro", supplier: "C", month: "2026-11", due_date: "2026-11-15", status: "Pendiente" },
  ];
  assert.deepEqual(
    selectExpenses(rows, { month: "2026-10", tab: "month" }).map((x) => x.id),
    [1, 3],
  );
  assert.deepEqual(
    selectExpenses(rows, { month: "2026-10", tab: "overdue" }).map((x) => x.id),
    [1],
  );

  const { sqlite, manager } = await setup();
  const currentMonth = today().slice(0, 7);
  // Pay a seeded current-month Proveedores bill directly so month has both paid & unpaid debts
  const payRes = await manager("/bills/7/direct-pay", "POST", {
    payment_method_id: 1,
  });
  assert.equal(payRes.status, 201, JSON.stringify(payRes.data));
  const res = await manager("/reports/send-email", "POST", {
    month: currentMonth,
    email: "profe@universidad.edu.pe",
  });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  assert.equal(res.data.ok, true);
  assert.equal(res.data.report.email, "profe@universidad.edu.pe");
  assert.ok(res.data.report.paid_count >= 1);
  assert.ok(res.data.report.receipt_id > 0);

  const pdfRes = await manager(`/receipts/${res.data.report.receipt_id}`);
  assert.equal(pdfRes.status, 200);
  assert.ok(String(pdfRes.data).startsWith("%PDF-"));

  const history = await manager("/reports/emails");
  assert.equal(history.status, 200);
  assert.equal(history.data[0].email, "profe@universidad.edu.pe");
  sqlite.close();
});

test("Req 2: Admin configures wallets/cards and Proveedores debts can be paid directly while other categories cannot", async () => {
  const { sqlite, manager, assistant } = await setup();

  // Assistant cannot create payment methods
  const forbidden = await assistant("/payment-methods", "POST", {
    type: "wallet",
    provider: "Plin",
    label: "Plin no permitido",
    holder: "Asistente",
    phone: "999888777",
  });
  assert.equal(forbidden.status, 403);

  // Admin creates a Plin wallet and a Mastercard card
  const walletRes = await manager("/payment-methods", "POST", {
    type: "wallet",
    provider: "Plin",
    label: "Plin Tesorería",
    holder: "Clara SAC",
    phone: "912345678",
    is_default: true,
  });
  assert.equal(walletRes.status, 201, JSON.stringify(walletRes.data));
  assert.equal(walletRes.data.phone_masked, "912 *** 678");

  const cardRes = await manager("/payment-methods", "POST", {
    type: "card",
    provider: "Mastercard",
    card_type: "Débito",
    label: "Mastercard Compras",
    holder: "Clara SAC",
    last4: "7788",
    expiry: "11/28",
  });
  assert.equal(cardRes.status, 201, JSON.stringify(cardRes.data));

  // Direct pay on a non-Proveedores bill (Luz = Servicios, id=1) must fail
  const rejectedCategory = await manager("/bills/1/direct-pay", "POST", {
    payment_method_id: walletRes.data.id,
  });
  assert.equal(rejectedCategory.status, 403);

  // Find a Proveedores unpaid bill from seed state and pay it directly
  const dash = (await manager(`/dashboard?month=${today().slice(0, 7)}`)).data;
  const providerBill = dash.all_bills.find(
    (b) => b.category === "Proveedores" && b.status !== "Pagado",
  );
  assert.ok(providerBill, "Expected seeded unpaid Proveedores bill");

  const paid = await assistant(`/bills/${providerBill.id}/direct-pay`, "POST", {
    payment_method_id: cardRes.data.id,
  });
  assert.equal(paid.status, 201, JSON.stringify(paid.data));
  assert.ok(paid.data.operation.startsWith("DIR-MASTERCARD-"));
  assert.ok(paid.data.receipt_id > 0);

  // Verify bill is now Pagado and assistant-created payment awaits manager validation
  const detail = (await manager(`/bills/${providerBill.id}`)).data;
  assert.equal(detail.status, "Pagado");
  assert.equal(detail.payments[0].direct_payment, true);
  assert.equal(detail.payments[0].review_status, "pending");

  // Assistant cannot validate vouchers (403); Manager can (200)
  const assistantReview = await assistant(`/payments/${detail.payments[0].id}/review`, "POST", {
    status: "verified",
    note: "",
    revision: 0,
  });
  assert.equal(assistantReview.status, 403);
  const managerReview = await manager(`/payments/${detail.payments[0].id}/review`, "POST", {
    status: "verified",
    note: "Voucher validado",
    revision: 0,
  });
  assert.equal(managerReview.status, 200);

  // Deactivate card and ensure it cannot be used anymore
  assert.equal(
    (await manager(`/payment-methods/${cardRes.data.id}`, "PATCH", { active: false })).status,
    200,
  );
  const anotherProvider = dash.all_bills.find(
    (b) => b.category === "Proveedores" && b.status !== "Pagado" && b.id !== providerBill.id,
  );
  if (anotherProvider) {
    const inactiveAttempt = await manager(`/bills/${anotherProvider.id}/direct-pay`, "POST", {
      payment_method_id: cardRes.data.id,
    });
    assert.equal(inactiveAttempt.status, 400);
  }

  sqlite.close();
});

test("Req 3: Device notifications endpoint returns unpaid debts due today and persists device subscriptions", async () => {
  const { sqlite, manager, assistant } = await setup();
  const res = await manager("/notifications/due-today");
  assert.equal(res.status, 200);
  assert.equal(res.data.today, today());
  assert.ok(res.data.due_today.length >= 1);
  assert.ok(
    res.data.due_today.every((b) => b.due_date === today() && b.status !== "Pagado"),
  );

  // Subscribe and unsubscribe device
  const sub = await assistant("/push/subscribe", "POST", {
    endpoint: "device-sw://http://127.0.0.1:8788/test-device",
    device_label: "Windows Edge",
  });
  assert.equal(sub.status, 201);
  const unsub = await assistant("/push/subscribe", "DELETE", {
    endpoint: "device-sw://http://127.0.0.1:8788/test-device",
  });
  assert.equal(unsub.status, 200);

  // Verify RFC 8291/8292 Web Push VAPID JWT and aes128gcm payload encryption
  const vapid = await generateVapidKeys();
  const authHeader = await createVapidAuthHeader(
    "https://fcm.googleapis.com/fcm/send/test-token",
    { ...vapid, subject: "mailto:admin@luciana.local" },
  );
  assert.ok(authHeader.startsWith("vapid t=") && authHeader.includes(`, k=${vapid.publicKey}`));

  const clientKeys = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
  const clientPub = new Uint8Array(await crypto.subtle.exportKey("raw", clientKeys.publicKey));
  const clientAuth = crypto.getRandomValues(new Uint8Array(16));
  const encrypted = await encryptWebPushPayload(
    {
      endpoint: "https://fcm.googleapis.com/fcm/send/test-token",
      keys: { p256dh: b64urlEncode(clientPub), auth: b64urlEncode(clientAuth) },
    },
    { title: "Deuda vence hoy", body: "Insumos de empaque · S/ 450.00" },
  );
  assert.ok(encrypted.length > 86, "Encrypted aes128gcm payload must include 86-byte header + ciphertext");
  sqlite.close();
});

test("Req 4: Admin-only 12-month annual report returns 12 chronological months with Level-2 bill details", async () => {
  const { sqlite, manager, assistant } = await setup();
  const currentMonth = today().slice(0, 7);

  // Assistant is forbidden from admin annual chart
  const forbidden = await assistant(`/reports/annual?month=${currentMonth}`);
  assert.equal(forbidden.status, 403);

  // Admin gets 12 months with per-month drill-down bills and categories
  const res = await manager(`/reports/annual?month=${currentMonth}`);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.months.length, 12);
  assert.equal(res.data.months[11].month, currentMonth);
  assert.ok(res.data.totals.total_cents > 0);
  const currentEntry = res.data.months[11];
  assert.ok(currentEntry.bills.length > 0);
  assert.equal(
    currentEntry.total_cents,
    currentEntry.bills.reduce((s, b) => s + (b.amount_cents || 0), 0),
  );
  sqlite.close();
});

test("Mercado Pago Checkout Pro endpoints validate input and require MP_ACCESS_TOKEN", async () => {
  const { sqlite, manager } = await setup();
  const st = await manager("/mercado-pago/status");
  assert.equal(st.status, 200);
  assert.equal(st.data.configured, false);

  const res = await manager("/crear-pago", "POST", {
    title: "Insumos de empaque",
    quantity: 1,
    unit_price: 450,
  });
  assert.equal(res.status, 503);
  assert.ok(res.data.error.includes("MP_ACCESS_TOKEN"));
  sqlite.close();
});
