import { randomUUID } from "node:crypto";
import { authenticate } from "./auth.mjs";
import { z, ZodError } from "zod";
import { today, assertPayable } from "./domain.mjs";
import {
  billInput,
  supplierInput,
  paymentInput,
  decodeReceipt,
  cents,
  month,
  receiptInput,
  receiptIdentity,
} from "./validation.mjs";
import {
  readState,
  mutateState,
  decorate,
  addAudit,
  dashboard,
} from "./cloud-state.mjs";
import {
  reviewInput,
  reviewPayment,
  findPayment,
  assertCorrection,
  reviewQueue,
} from "./reviews.mjs";
import { report, annualReport } from "./reports.mjs";
import { handleTeam } from "./team.mjs";
import { loanInput, createLoan, listLoans, archiveLoan } from "./loans.mjs";
import { calculateSchedule } from "./loan-schedule.mjs";
import { resetPresentation } from "./maintenance.mjs";
import {
  listPaymentMethods,
  createPaymentMethod,
  saveVaultPaymentMethod,
  updatePaymentMethod,
  deletePaymentMethod,
  ensurePaymentMethods,
  formatPaymentMethodLabel,
} from "./payment-methods.mjs";
import {
  createPaymentSummary,
  createDirectPaymentVoucher,
  createCulqiVoucherPdf,
  selectMonthlyReportBills,
} from "../shared/payment-summary.mjs";
import {
  getEmailProviderStatus,
  sendMonthlyReportEmail,
} from "./email.mjs";
import { dispatchDueTodayPush } from "./web-push.mjs";
import {
  getCulqiStatus,
  saveCulqiCardInput,
  saveCardToCulqiVault,
  chargeCulqiSavedCardInput,
  chargeCulqiTokenInput,
  chargeCulqiSource,
  removeCardFromCulqiVault,
} from "./culqi.mjs";
import {
  createPaymentInput,
  createCheckoutPreference,
  fetchMercadoPagoPayment,
  getMercadoPagoStatus,
  directMercadoPagoInput,
  processDirectMercadoPagoPayment,
  translateMercadoPagoDetail,
  saveVaultCardInput,
  saveCardToMercadoPagoVault,
  removeCardFromMercadoPagoVault,
  savedCardOneClickInput,
  createOneClickSavedCardToken,
} from "./mercado-pago.mjs";

import {
  cashInput,
  cashPeople,
  cashView,
  addCash,
  spendCash,
} from "./cash.mjs";
import {
  activeExpense,
  assertEditable,
  assertReceipt,
  assertOriginal,
  publicSupplier,
} from "./expenses.mjs";

const fail = (message, status = 400) => {
  throw Object.assign(new Error(message), { status });
};
const json = (value, status = 200, headers = {}) =>
  Response.json(value, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    },
  });
const owner = (session) => {
  if (session.role !== "owner") fail("Solo el gerente puede hacer esto.", 403);
};
const assistant = (session) => {
  if (session.role !== "assistant")
    fail("El asistente registra los recibos; el gerente supervisa.", 403);
};
const cap = (items, max) => {
  if (items.length >= max)
    fail("Se alcanzó el límite de registros de esta demostración.", 409);
};
const supplierExists = (state, id) => {
  if (!state.suppliers.some((s) => s.id === id))
    fail("El proveedor no existe.", 400);
};
const receiptSupplier = (state, input) => {
  supplierExists(state, input.supplier_id);
  const supplier = state.suppliers.find((s) => s.id === input.supplier_id);
  if (supplier.category === "Préstamos")
    fail(
      "Registra el contrato y sus cuotas desde Préstamos para evitar duplicar el cronograma.",
    );
  if (input.category !== undefined && input.category !== supplier.category)
    fail(
      "La categoría del recibo debe coincidir con la del proveedor o entidad. Vuelve a seleccionarlo para actualizarla.",
    );
  return supplier;
};
const findBill = (state, id) => {
  const bill = state.bills.find((b) => b.id === id);
  if (!bill) fail("Pago no encontrado.", 404);
  if (!activeExpense(state, bill))
    fail("Esta obligación fue retirada junto con su préstamo.", 404);
  return bill;
};

async function body(request) {
  if (Number(request.headers.get("Content-Length") || 0) > 7100000)
    fail("El archivo es demasiado grande.", 413);
  const content = await request.text();
  if (content.length > 7100000) fail("El archivo es demasiado grande.", 413);
  if (!content.trim() && request.method === "DELETE") return {};
  try {
    return JSON.parse(content);
  } catch {
    fail("El contenido enviado no es válido.");
  }
}

export async function handleRequest(request, env, ctx = null) {
  try {
    const url = new URL(request.url),
      path = url.pathname.slice(4),
      method = request.method;
    if (method === "GET" && path === "/public-config")
      return json({ demo: env.DEMO_MODE === "true", cloud: true });
    if (method === "GET" && path === "/health") return json({ ok: true });
    if (!env.DB || !env.BUCKET)
      fail("El almacenamiento no está disponible.", 503);
    const auth = await authenticate(request, env, path);
    if (auth.response) return auth.response;
    const { session, user } = auth;
    const actor = user.name;
    if (
      /^\/(?:finance|templates|attempts)(?:\/|$)/.test(path) ||
      path === "/months/generate" ||
      (path === "/settings" && method !== "GET") ||
      /\/(?:simulate|checkout|voucher)$/.test(path)
    )
      fail(
        "Esta función está retirada. Clara registra gastos y pagos; no procesa dinero ni créditos.",
        410,
      );
    if (path === "/team" || /^\/team\/\d+$/.test(path)) {
      owner(session);
      return await handleTeam(
        request,
        env,
        user,
        path,
        await (method === "GET" ? Promise.resolve(null) : body(request)),
      );
    }
    if (method === "GET") {
      const { state } = await readState(env.DB);
      if (path === "/loans") return json(listLoans(state));
      if (path === "/cash")
        return json(
          cashView(
            state,
            month.parse(url.searchParams.get("month") || today().slice(0, 7)),
            user,
            await cashPeople(env.DB, user),
          ),
        );

      if (path === "/reviews") {
        const queue = reviewQueue(
          state,
          month.parse(url.searchParams.get("month") || today().slice(0, 7)),
        );
        return json(
          user.role === "owner"
            ? queue
            : queue.filter(
                (p) =>
                  p.review_status === "observed" ||
                  !p.actor_id ||
                  p.actor_id === user.id,
              ),
        );
      }
      if (path === "/reports") {
        owner(session);
        return json(
          report(
            state,
            month.parse(url.searchParams.get("month") || today().slice(0, 7)),
          ),
        );
      }
      if (path === "/reports/annual") {
        owner(session);
        return json(
          annualReport(
            state,
            month.parse(url.searchParams.get("month") || today().slice(0, 7)),
          ),
        );
      }
      if (path === "/reports/emails") {
        return json((state.email_reports || []).slice(0, 30));
      }
      if (path === "/reports/email-status") {
        return json(getEmailProviderStatus(env));
      }
      if (path === "/mercado-pago/status") {
        return json(getMercadoPagoStatus(env));
      }
      if (path === "/culqi/status") {
        return json(getCulqiStatus(env));
      }
      if (path === "/payment-methods") {
        return json(listPaymentMethods(state, user.role));
      }
      if (path === "/notifications/due-today") {
        const currentDate = today();
        const dueToday = state.bills
          .filter((b) => activeExpense(state, b))
          .map((b) => decorate(state, b))
          .filter(
            (b) =>
              b.status !== "Pagado" &&
              (b.remaining_cents === null || b.remaining_cents > 0) &&
              b.due_date === currentDate,
          )
          .sort((a, b) => a.id - b.id);
        return json({ today: currentDate, due_today: dueToday });
      }
      if (path === "/push/vapid-key") {
        const subs = (state.device_subscriptions || []).filter(
          (s) =>
            s.user_id === user.id &&
            s.keys?.p256dh &&
            s.keys?.auth &&
            /^https:\/\//.test(s.endpoint || ""),
        );
        return json({
          configured: Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY),
          publicKey: env.VAPID_PUBLIC_KEY || "",
          subscribed_count: subs.length,
        });
      }
      if (path === "/export") {
        owner(session);
        return json({ schema_version: 1, state });
      }
      if (path === "/dashboard") {
        const selected = month.parse(
          url.searchParams.get("month") || today().slice(0, 7),
        );
        const data = dashboard(state, selected, session.role);
        const cash = cashView(
          state,
          selected,
          user,
          await cashPeople(env.DB, user),
        );
        return json({
          ...data,
          cash_summary: { ...cash.totals, balance_cents: cash.balance_cents },
        });
      }
      if (path === "/suppliers")
        return json(
          state.suppliers
            .map(publicSupplier)
            .sort((a, b) => a.name.localeCompare(b.name)),
        );
      if (path === "/activity") return json(state.activity.slice(0, 300));
      if (path === "/settings") return json({ mode: "administrative" });
      if (path === "/attempts") {
        owner(session);
        return json([]);
      }
      let match = path.match(/^\/bills\/(\d+)$/);
      if (match) {
        const bill = findBill(state, Number(match[1]));
        return json({
          ...decorate(state, bill),
          payments: state.payments
            .map((p) => ({
              ...p,
              destination: p.destination
                ? {
                    supplier: p.destination.supplier,
                    reference: p.destination.reference,
                  }
                : undefined,
            }))
            .filter((p) => p.bill_id === bill.id)
            .sort((a, b) => b.id - a.id),
        });
      }
      match = path.match(/^\/receipts\/(\d+)$/);
      if (match) {
        const receipt = state.receipts.find((r) => r.id === Number(match[1]));
        if (!receipt) fail("Comprobante no encontrado.", 404);
        const object = await env.BUCKET.get(receipt.key);
        if (!object) fail("No se pudo recuperar el archivo.", 404);
        return new Response(object.body, {
          headers: {
            "Content-Type": receipt.mime,
            "Content-Disposition": `inline; filename="${receipt.name.replace(/[^a-zA-Z0-9._-]/g, "_")}"`,
            "Cache-Control": "private, no-store",
            "Content-Security-Policy": "sandbox",
            "X-Content-Type-Options": "nosniff",
          },
        });
      }
      fail("Ruta no encontrada.", 404);
    }
    const input = await body(request);
    if (path === "/payment-methods" && method === "POST") {
      owner(session);
      return json(
        await mutateState(env.DB, (state) =>
          createPaymentMethod(state, input, user, addAudit),
        ),
        201,
      );
    }
    const pmMatch = path.match(/^\/payment-methods\/(\d+)$/);
    if (pmMatch && method === "PATCH") {
      owner(session);
      return json(
        await mutateState(env.DB, (state) =>
          updatePaymentMethod(state, Number(pmMatch[1]), input, user, addAudit),
        ),
      );
    }
    if (path === "/mercado-pago/cards" && method === "POST") {
      owner(session);
      const data = saveVaultCardInput.parse(input);
      const vaultCard = await saveCardToMercadoPagoVault(env, data);
      const saved = await mutateState(env.DB, (state) =>
        saveVaultPaymentMethod(state, vaultCard, user, addAudit),
      );
      return json(saved, 201);
    }
    if (path === "/culqi/cards" && method === "POST") {
      owner(session);
      const data = saveCulqiCardInput.parse(input);
      const vaultCard = await saveCardToCulqiVault(env, data);
      const saved = await mutateState(env.DB, (state) =>
        saveVaultPaymentMethod(state, vaultCard, user, addAudit),
      );
      return json(saved, 201);
    }
    if (pmMatch && method === "DELETE") {
      owner(session);
      const res = await mutateState(env.DB, (state) =>
        deletePaymentMethod(state, Number(pmMatch[1]), user, addAudit),
      );
      if (res.removed?.mp_customer_id && res.removed?.mp_card_id) {
        await removeCardFromMercadoPagoVault(
          env,
          res.removed.mp_customer_id,
          res.removed.mp_card_id,
        );
      }
      if (res.removed?.culqi_card_id) {
        await removeCardFromCulqiVault(env, res.removed.culqi_card_id);
      }
      return json({ ok: true });
    }
    if (path === "/push/subscribe" && method === "POST") {
      const sub = z
        .object({
          endpoint: z.string().trim().min(5).max(1000),
          keys: z
            .object({
              p256dh: z.string().max(400).optional(),
              auth: z.string().max(200).optional(),
            })
            .optional(),
          device_label: z.string().trim().max(120).optional(),
        })
        .parse(input);
      await mutateState(env.DB, (state) => {
        state.device_subscriptions ||= [];
        const prev = state.device_subscriptions.find(
          (x) => x.endpoint === sub.endpoint,
        );
        state.device_subscriptions = state.device_subscriptions.filter(
          (x) => x.endpoint !== sub.endpoint,
        );
        state.device_subscriptions.unshift({
          user_id: user.id,
          role: user.role,
          endpoint: sub.endpoint,
          keys: sub.keys || null,
          device_label: sub.device_label || "Navegador del dispositivo",
          last_sent_at: Math.max(
            Number(prev?.last_sent_at || 0),
            Number(state.push_last_sent_at || 0),
          ),
          updated_at: new Date().toISOString(),
        });
        state.device_subscriptions = state.device_subscriptions.slice(0, 50);
      });
      return json({ ok: true }, 201);
    }
    if (path === "/push/subscribe" && method === "DELETE") {
      const endpoint = typeof input?.endpoint === "string" ? input.endpoint : "";
      await mutateState(env.DB, (state) => {
        state.device_subscriptions = (state.device_subscriptions || []).filter(
          (x) => (endpoint ? x.endpoint !== endpoint : x.user_id !== user.id),
        );
      });
      return json({ ok: true });
    }
    if (path === "/push/test" && method === "POST") {
      const opts = z
        .object({
          delay_seconds: z.number().int().min(0).max(25).default(0),
          repeat_count: z.number().int().min(1).max(3).default(1),
          broadcast: z.boolean().default(false),
        })
        .parse(input || {});
      if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) {
        fail("El servidor aún no tiene configuradas las llaves Web Push VAPID.", 503);
      }
      const onlyUserId = opts.broadcast && user.role === "owner" ? null : user.id;
      const { state } = await readState(env.DB);
      const hasSubs = (state.device_subscriptions || []).some(
        (s) =>
          s.keys?.p256dh &&
          s.keys?.auth &&
          /^https:\/\//.test(s.endpoint || "") &&
          (onlyUserId == null || s.user_id === onlyUserId),
      );
      if (!hasSubs) {
        fail(
          "Este dispositivo aún no tiene una suscripción Push activa. Primero pulsa «Activar notificaciones Push en este dispositivo».",
          400,
        );
      }
      if (opts.delay_seconds > 0 && ctx?.waitUntil) {
        const delayMs = opts.delay_seconds * 1000;
        const count = Math.min(opts.repeat_count, Math.floor(25 / opts.delay_seconds) || 1);
        ctx.waitUntil(
          (async () => {
            for (let i = 0; i < count; i++) {
              await new Promise((resolve) => setTimeout(resolve, delayMs));
              const { state: latest } = await readState(env.DB);
              await dispatchDueTodayPush(env.DB, latest, env, {
                onlyUserId,
                forceTest: true,
              });
            }
          })(),
        );
        return json(
          {
            ok: true,
            scheduled: true,
            delay_seconds: opts.delay_seconds,
            repeat_count: count,
          },
          202,
        );
      }
      const result = await dispatchDueTodayPush(env.DB, state, env, {
        onlyUserId,
        forceTest: true,
      });
      if (!result.sent) {
        fail(
          `No se pudo entregar el Push al dispositivo (${result.lastError || "sin respuesta del servicio Push"}).`,
          502,
        );
      }
      return json({ ok: true, scheduled: false, ...result });
    }
    if (path === "/push/mark-entry" && method === "POST") {
      const clear = Boolean(input?.clear);
      const isEntry = Boolean(input?.entry);
      const now = Date.now();
      const TEN_MIN = 10 * 60 * 1000;
      const result = await mutateState(env.DB, (state) => {
        const currentDate = today();
        const dueToday = state.bills
          .filter((b) => activeExpense(state, b))
          .map((b) => decorate(state, b))
          .filter(
            (b) =>
              b.status !== "Pagado" &&
              (b.remaining_cents === null || b.remaining_cents > 0) &&
              b.due_date === currentDate,
          )
          .sort((a, b) => a.id - b.id);
        if (clear || !dueToday.length) {
          state.push_last_sent_at = 0;
          state.push_schedule = {};
          for (const sub of state.device_subscriptions || []) {
            sub.last_sent_at = 0;
          }
          return {
            ok: true,
            allowed: false,
            today: currentDate,
            due_today: [],
            interval_minutes: 10,
          };
        }
        const lastSent = Number(state.push_last_sent_at || 0);
        if (isEntry) {
          // On every entry / reload: ALWAYS show immediately, and ONLY start the
          // 10-minute clock if it is not already running (never reset an active cycle).
          if (!lastSent) {
            state.push_last_sent_at = now;
            for (const sub of state.device_subscriptions || []) {
              sub.last_sent_at = now;
            }
          }
          return {
            ok: true,
            allowed: true,
            today: currentDate,
            due_today: dueToday,
            interval_minutes: 10,
          };
        }
        // On periodic tick: allow ONLY when >= 10 full minutes have passed since
        // the start of the active 10-minute cycle.
        if (lastSent > 0 && now - lastSent < TEN_MIN) {
          return {
            ok: true,
            allowed: false,
            today: currentDate,
            due_today: dueToday,
            interval_minutes: 10,
          };
        }
        state.push_last_sent_at = now;
        for (const sub of state.device_subscriptions || []) {
          sub.last_sent_at = now;
        }
        return {
          ok: true,
          allowed: true,
          today: currentDate,
          due_today: dueToday,
          interval_minutes: 10,
        };
      });
      return json(result);
    }
    if (path === "/push/background-beacon" && method === "POST") {
      return json({ ok: true, interval_minutes: 10 }, 200);
    }
    if (method === "POST" && path === "/reports/send-email") {
      const req = z
        .object({
          month,
          email: z.string().trim().email().max(150),
        })
        .parse(input);
      const { state } = await readState(env.DB);
      const monthBills = selectMonthlyReportBills(
        state.bills
          .filter((b) => activeExpense(state, b))
          .map((b) => decorate(state, b)),
        req.month,
      );
      const pdfBytes = await createPaymentSummary(monthBills, req.month);
      const filename = `luciana-reporte-mensual-${req.month}.pdf`;
      const key = `reports/${randomUUID()}.pdf`;
      await env.BUCKET.put(key, pdfBytes, {
        httpMetadata: { contentType: "application/pdf" },
      });
      const paidCount = monthBills.filter((b) => b.status === "Pagado").length;
      const prevUnpaidCount = monthBills.filter(
        (b) => b.month < req.month && b.status !== "Pagado",
      ).length;
      const unpaidMonthCount = monthBills.length - paidCount - prevUnpaidCount;
      const unpaidCount = monthBills.length - paidCount;
      let deliveryMode = "local_simulated";
      let statusLabel = "Archivado (sin API de correo configurada)";
      let providerId = null;
      try {
        const sent = await sendMonthlyReportEmail(env, {
          to: req.email,
          month: req.month,
          filename,
          pdfBytes,
          totalCount: monthBills.length,
          paidCount,
          unpaidCount,
          unpaidMonthCount,
          prevUnpaidCount,
        });
        deliveryMode = sent.deliveryMode;
        statusLabel = sent.statusLabel;
        providerId = sent.providerId;
      } catch (err) {
        await env.BUCKET.delete(key);
        throw err;
      }
      try {
        const record = await mutateState(env.DB, (s) => {
          const receipt_id = s.next.receipts++;
          s.receipts.push({
            id: receipt_id,
            key,
            name: filename,
            mime: "application/pdf",
          });
          s.email_reports ||= [];
          s.next.email_reports ||= s.email_reports.length + 1;
          const paidCount = monthBills.filter((b) => b.status === "Pagado").length;
          const entry = {
            id: s.next.email_reports++,
            month: req.month,
            email: req.email,
            filename,
            receipt_id,
            bill_count: monthBills.length,
            paid_count: paidCount,
            unpaid_count: monthBills.length - paidCount,
            delivery_mode: deliveryMode,
            status: statusLabel,
            provider_id: providerId,
            sent_by: actor,
            sent_at: new Date().toISOString(),
          };
          s.email_reports.unshift(entry);
          s.email_reports = s.email_reports.slice(0, 50);
          addAudit(
            s,
            actor,
            "Reporte mensual PDF enviado",
            `${req.month} · ${req.email} (${paidCount} pagadas, ${monthBills.length - paidCount} pendientes)`,
          );
          return entry;
        });
        return json({ ok: true, report: record }, 201);
      } catch (err) {
        await env.BUCKET.delete(key);
        throw err;
      }
    }
    if (method === "POST" && path === "/crear-pago") {
      const parsed = createPaymentInput.parse(input);
      let title = parsed.title;
      let quantity = parsed.quantity;
      let unit_price = parsed.unit_price;
      let description = parsed.description;
      if (parsed.bill_id) {
        const { state } = await readState(env.DB);
        const bill = findBill(state, parsed.bill_id);
        const supplier = state.suppliers.find((s) => s.id === bill.supplier_id);
        const rem = Math.max(0, (bill.amount_cents || 0) - bill.paid_cents);
        assertPayable(bill, rem);
        const debtSol = (rem / 100).toFixed(2);
        const requestedRef = Number(parsed.unit_price || 2);
        // Mínimo real en Mercado Pago Perú que supera la comisión fija (S/ 1.00 + 3.99% + IGV)
        const refAmount = requestedRef >= 2 && requestedRef <= 50 ? Number(requestedRef.toFixed(2)) : 2.0;
        title =
          title ||
          `Pago referencial · ${bill.title} (Deuda S/ ${debtSol})`;
        description =
          description ||
          `Cobro referencial Mercado Pago (S/ ${refAmount.toFixed(2)}) por ${bill.title} - ${supplier?.name || "Proveedor"} (monto deuda S/ ${debtSol})`;
        quantity = 1;
        unit_price = refAmount;
      }
      const result = await createCheckoutPreference(
        env,
        new URL(request.url).origin,
        {
          bill_id: parsed.bill_id,
          title,
          description,
          quantity,
          unit_price,
        },
      );
      return json(result, 201);
    }
    if (method === "POST" && path === "/mercado-pago/pagar-directo") {
      const data = directMercadoPagoInput.parse(input);
      const { state: previewState } = await readState(env.DB);
      const previewBill = findBill(previewState, data.bill_id);
      const previewSupplier = previewState.suppliers.find(
        (s) => s.id === previewBill.supplier_id,
      );
      const category = previewBill.category || previewSupplier?.category;
      if (category !== "Proveedores") {
        fail(
          "El pago directo desde el sistema está disponible únicamente para deudas de Proveedores.",
          403,
        );
      }
      const rem = Math.max(
        0,
        (previewBill.amount_cents || 0) - previewBill.paid_cents,
      );
      assertPayable(previewBill, rem);
      const chargedAmount =
        data.transaction_amount >= 2 && data.transaction_amount <= 50
          ? Number(data.transaction_amount.toFixed(2))
          : 2.0;
      const clientIp =
        request.headers.get("CF-Connecting-IP") ||
        (request.headers.get("X-Forwarded-For") || "").split(",")[0].trim() ||
        "";
      const mpResult = await processDirectMercadoPagoPayment(
        env,
        { ...data, transaction_amount: chargedAmount },
        {
          description: `Pago a proveedor · ${previewBill.title} (${previewSupplier?.name || "Proveedor"})`,
          external_reference: `bill-${previewBill.id}`,
          idempotencyKey: randomUUID(),
          item: {
            id: `bill-${previewBill.id}`,
            title: previewBill.title,
            description: `Pago de obligación a ${previewSupplier?.name || "Proveedor"}`,
          },
          payerName: user.name,
          deviceId: data.device_id || "",
          ipAddress: clientIp,
        },
      );
      if (mpResult.status !== "approved") {
        fail(
          translateMercadoPagoDetail(mpResult.status_detail, mpResult.status),
          402,
        );
      }
      const mpId = String(mpResult.id);
      const operation = `MP-${mpId}`;
      const methodLabel = `Mercado Pago (${mpResult.payment_method_id || data.payment_method_id} directo · cobro referencial S/ ${chargedAmount.toFixed(2)})`;
      const paymentDate = today();
      const voucherBytes = await createDirectPaymentVoucher({
        billTitle: previewBill.title,
        supplier: previewSupplier?.name || "Proveedor",
        category,
        amountCents: rem,
        methodLabel,
        operation,
        paymentDate,
        actor,
      });
      const voucherName = `comprobante-mercadopago-${mpId}.pdf`;
      const key = `direct-vouchers/${randomUUID()}.pdf`;
      await env.BUCKET.put(key, voucherBytes, {
        httpMetadata: { contentType: "application/pdf" },
      });
      try {
        const saved = await mutateState(env.DB, (s) => {
          const bill = findBill(s, data.bill_id);
          const supplier = s.suppliers.find((x) => x.id === bill.supplier_id);
          assertPayable(bill, rem);
          const receipt_id = s.next.receipts++;
          s.receipts.push({
            id: receipt_id,
            key,
            name: voucherName,
            mime: "application/pdf",
          });
          s.payments.push({
            id: s.next.payments++,
            bill_id: data.bill_id,
            amount_cents: rem,
            method:
              data.payment_method_id === "yape"
                ? "Yape (Mercado Pago)"
                : `Tarjeta ${mpResult.payment_method_id || ""}`.trim(),
            funding_source: "other_funds",
            kind: "recorded",
            direct_payment: true,
            payment_method_label: methodLabel,
            payment_date: paymentDate,
            operation,
            cash_holder_id: null,
            receipt_id,
            receipt_name: voucherName,
            actor,
            actor_id: user.id,
            destination: {
              supplier: supplier?.name || "Proveedor",
              reference: bill.service_reference || supplier?.reference || "",
            },
            review_status: user.role === "owner" ? "verified" : "pending",
            review_revision: 0,
            review_events: [],
            created_at: new Date().toISOString(),
          });
          bill.paid_cents += rem;
          addAudit(
            s,
            actor,
            "Pago directo real Mercado Pago",
            `${bill.title} · S/ ${(rem / 100).toFixed(2)} · ${methodLabel} · ${operation}`,
          );
          return {
            ok: true,
            status: "approved",
            payment_id: mpId,
            operation,
            receipt_id,
            method_label: methodLabel,
            charged_pen: chargedAmount,
          };
        });
        return json(saved, 201);
      } catch (err) {
        await env.BUCKET.delete(key);
        throw err;
      }
    }
    if (method === "POST" && path === "/mercado-pago/pagar-tarjeta-guardada") {
      const data = savedCardOneClickInput.parse(input);
      const { state: previewState } = await readState(env.DB);
      const previewBill = findBill(previewState, data.bill_id);
      const previewSupplier = previewState.suppliers.find(
        (s) => s.id === previewBill.supplier_id,
      );
      const category = previewBill.category || previewSupplier?.category;
      if (category !== "Proveedores") {
        fail(
          "El pago directo desde el sistema está disponible únicamente para deudas de Proveedores.",
          403,
        );
      }
      const rem = Math.max(
        0,
        (previewBill.amount_cents || 0) - previewBill.paid_cents,
      );
      assertPayable(previewBill, rem);
      const methods = ensurePaymentMethods(previewState);
      const savedCard = methods.find(
        (m) =>
          m.id === data.saved_method_id &&
          m.active &&
          m.type === "card" &&
          m.mp_card_id &&
          m.mp_customer_id,
      );
      if (!savedCard) {
        fail(
          "La tarjeta guardada en bóveda de Mercado Pago no existe o está inactiva.",
          404,
        );
      }
      let cardToken = data.token || "";
      if (!cardToken) {
        try {
          cardToken = await createOneClickSavedCardToken(env, {
            card_id: savedCard.mp_card_id,
            customer_id: savedCard.mp_customer_id,
          });
        } catch (err) {
          if (err?.requires_cvv) {
            return json({
              ok: false,
              requires_cvv: true,
              message: err.message,
            });
          }
          throw err;
        }
      }
      const chargedAmount =
        data.transaction_amount >= 2 && data.transaction_amount <= 50
          ? Number(data.transaction_amount.toFixed(2))
          : 2.0;
      const clientIp =
        request.headers.get("CF-Connecting-IP") ||
        (request.headers.get("X-Forwarded-For") || "").split(",")[0].trim() ||
        "";
      let mpResult;
      try {
        mpResult = await processDirectMercadoPagoPayment(
          env,
          {
            bill_id: data.bill_id,
            token: cardToken,
            payment_method_id: savedCard.mp_payment_method_id || undefined,
            issuer_id: savedCard.mp_issuer_id || undefined,
            installments: 1,
            transaction_amount: chargedAmount,
            device_id: data.device_id || undefined,
            payer: {
              type: "customer",
              id: savedCard.mp_customer_id,
              email:
                data.payer_email ||
                savedCard.mp_payer_email ||
                "pagos@luciana.pe",
            },
          },
          {
            description: `Pago a proveedor · ${previewBill.title} (${previewSupplier?.name || "Proveedor"})`,
            external_reference: `bill-${previewBill.id}`,
            idempotencyKey: randomUUID(),
            item: {
              id: `bill-${previewBill.id}`,
              title: previewBill.title,
              description: `Pago de obligación a ${previewSupplier?.name || "Proveedor"}`,
            },
            payerName: savedCard.holder || user.name,
            deviceId: data.device_id || "",
            ipAddress: clientIp,
          },
        );
      } catch (err) {
        if (
          String(err?.message || "")
            .toLowerCase()
            .includes("security_code")
        ) {
          return json({
            ok: false,
            requires_cvv: true,
            message:
              "Mercado Pago Perú exige ingresar los 3 dígitos del CVV para confirmar el cobro con tarjeta guardada.",
          });
        }
        throw err;
      }
      if (mpResult.status !== "approved") {
        if (
          !data.token &&
          (mpResult.status_detail === "cc_rejected_bad_filled_security_code" ||
            mpResult.status_detail === "cc_rejected_call_for_authorize")
        ) {
          return json({
            ok: false,
            requires_cvv: true,
            message:
              "Tu banco solicitó confirmar el CVV de 3 dígitos para autorizar este pago. Todos los demás datos siguen llenos.",
          });
        }
        fail(
          translateMercadoPagoDetail(mpResult.status_detail, mpResult.status),
          402,
        );
      }
      const mpId = String(mpResult.id);
      const operation = `MP-${mpId}`;
      const methodLabel = `${savedCard.label} (Mercado Pago · •••• ${savedCard.last4} · cobro referencial S/ ${chargedAmount.toFixed(2)})`;
      const paymentDate = today();
      const voucherBytes = await createDirectPaymentVoucher({
        billTitle: previewBill.title,
        supplier: previewSupplier?.name || "Proveedor",
        category,
        amountCents: rem,
        methodLabel,
        operation,
        paymentDate,
        actor,
      });
      const voucherName = `comprobante-mercadopago-${mpId}.pdf`;
      const key = `direct-vouchers/${randomUUID()}.pdf`;
      await env.BUCKET.put(key, voucherBytes, {
        httpMetadata: { contentType: "application/pdf" },
      });
      try {
        const saved = await mutateState(env.DB, (s) => {
          const bill = findBill(s, data.bill_id);
          const supplier = s.suppliers.find((x) => x.id === bill.supplier_id);
          assertPayable(bill, rem);
          const receipt_id = s.next.receipts++;
          s.receipts.push({
            id: receipt_id,
            key,
            name: voucherName,
            mime: "application/pdf",
          });
          s.payments.push({
            id: s.next.payments++,
            bill_id: data.bill_id,
            amount_cents: rem,
            method: `${savedCard.provider} ${savedCard.card_type || ""}`.trim(),
            funding_source: "other_funds",
            kind: "recorded",
            direct_payment: true,
            payment_method_label: methodLabel,
            payment_date: paymentDate,
            operation,
            cash_holder_id: null,
            receipt_id,
            receipt_name: voucherName,
            actor,
            actor_id: user.id,
            destination: {
              supplier: supplier?.name || "Proveedor",
              reference: bill.service_reference || supplier?.reference || "",
            },
            review_status: user.role === "owner" ? "verified" : "pending",
            review_revision: 0,
            review_events: [],
            created_at: new Date().toISOString(),
          });
          bill.paid_cents += rem;
          addAudit(
            s,
            actor,
            "Pago 1 clic con tarjeta guardada Mercado Pago",
            `${bill.title} · S/ ${(rem / 100).toFixed(2)} · ${methodLabel} · ${operation}`,
          );
          return {
            ok: true,
            status: "approved",
            payment_id: mpId,
            operation,
            receipt_id,
            method_label: methodLabel,
            charged_pen: chargedAmount,
          };
        });
        return json(saved, 201);
      } catch (err) {
        await env.BUCKET.delete(key);
        throw err;
      }
    }
    if (method === "POST" && path === "/culqi/pagar-tarjeta-guardada") {
      const data = chargeCulqiSavedCardInput.parse(input);
      const { state: previewState } = await readState(env.DB);
      const previewBill = findBill(previewState, data.bill_id);
      const previewSupplier = previewState.suppliers.find(
        (s) => s.id === previewBill.supplier_id,
      );
      const category = previewBill.category || previewSupplier?.category;
      if (category !== "Proveedores") {
        fail(
          "El pago directo desde el sistema está disponible únicamente para deudas de Proveedores.",
          403,
        );
      }
      const rem = Math.max(
        0,
        (previewBill.amount_cents || 0) - previewBill.paid_cents,
      );
      assertPayable(previewBill, rem);
      const methods = ensurePaymentMethods(previewState);
      const savedCard = methods.find(
        (m) =>
          m.id === data.saved_method_id &&
          m.active &&
          m.type === "card" &&
          m.culqi_vault &&
          m.culqi_card_id,
      );
      if (!savedCard) {
        fail(
          "La tarjeta guardada en bóveda Culqi no existe o está inactiva.",
          404,
        );
      }
      const chargeEmail =
        data.payer_email || savedCard.culqi_payer_email || "pagos@luciana.pe";
      const charge = await chargeCulqiSource(env, {
        source_id: savedCard.culqi_card_id,
        amount_cents: rem,
        email: chargeEmail,
        description: `${previewBill.title} (${previewSupplier?.name || "Proveedor"})`,
      });
      const operation = `CULQI-${charge.reference_code}`;
      const methodLabel = `${savedCard.label} (Bóveda Culqi 1 clic · •••• ${savedCard.last4} · Aut. ${charge.authorization_code} · S/ ${(charge.amount_cents / 100).toFixed(2)})`;
      const paymentDate = today();
      const voucherBytes = await createCulqiVoucherPdf({
        billTitle: previewBill.title,
        supplier: previewSupplier?.name || "Proveedor",
        category,
        debtAmountCents: rem,
        chargedAmountCents: charge.amount_cents,
        currencyCode: charge.currency_code,
        chargeId: charge.id,
        referenceCode: charge.reference_code,
        authorizationCode: charge.authorization_code,
        outcomeCode: charge.outcome_code,
        outcomeMessage: charge.outcome_message,
        cardBrand: charge.brand || savedCard.provider,
        cardType: charge.card_type || savedCard.card_type || "Débito",
        issuerName: charge.issuer_name || savedCard.culqi_issuer_name || "",
        cardMask: charge.card_mask || `•••• •••• •••• ${savedCard.last4}`,
        holder: savedCard.holder || "",
        payerEmail: charge.email || chargeEmail,
        culqiMode: charge.mode,
        chargeDateIso: charge.creation_date_iso,
        actor,
      });
      const voucherName = `voucher-culqi-${charge.reference_code}.pdf`;
      const key = `direct-vouchers/${randomUUID()}.pdf`;
      await env.BUCKET.put(key, voucherBytes, {
        httpMetadata: { contentType: "application/pdf" },
      });
      try {
        const saved = await mutateState(env.DB, (s) => {
          const bill = findBill(s, data.bill_id);
          const supplier = s.suppliers.find((x) => x.id === bill.supplier_id);
          assertPayable(bill, rem);
          const receipt_id = s.next.receipts++;
          s.receipts.push({
            id: receipt_id,
            key,
            name: voucherName,
            mime: "application/pdf",
          });
          s.payments.push({
            id: s.next.payments++,
            bill_id: data.bill_id,
            amount_cents: rem,
            method: `${savedCard.provider} ${savedCard.card_type || ""} (Culqi)`.trim(),
            funding_source: "other_funds",
            kind: "recorded",
            direct_payment: true,
            payment_method_label: methodLabel,
            payment_date: paymentDate,
            operation,
            cash_holder_id: null,
            receipt_id,
            receipt_name: voucherName,
            actor,
            actor_id: user.id,
            destination: {
              supplier: supplier?.name || "Proveedor",
              reference: bill.service_reference || supplier?.reference || "",
            },
            review_status: user.role === "owner" ? "verified" : "pending",
            review_revision: 0,
            review_events: [],
            created_at: new Date().toISOString(),
          });
          bill.paid_cents += rem;
          addAudit(
            s,
            actor,
            "Pago 1 clic Bóveda Culqi (sin CVV)",
            `${bill.title} · S/ ${(rem / 100).toFixed(2)} · ${methodLabel} · ${operation}`,
          );
          return {
            ok: true,
            status: "approved",
            charge_id: charge.id,
            operation,
            receipt_id,
            method_label: methodLabel,
          };
        });
        return json(saved, 201);
      } catch (err) {
        await env.BUCKET.delete(key);
        throw err;
      }
    }
    if (method === "POST" && path === "/culqi/pagar-token") {
      const data = chargeCulqiTokenInput.parse(input);
      const { state: previewState } = await readState(env.DB);
      const previewBill = findBill(previewState, data.bill_id);
      const previewSupplier = previewState.suppliers.find(
        (s) => s.id === previewBill.supplier_id,
      );
      const category = previewBill.category || previewSupplier?.category;
      if (category !== "Proveedores") {
        fail(
          "El pago directo desde el sistema está disponible únicamente para deudas de Proveedores.",
          403,
        );
      }
      const rem = Math.max(
        0,
        (previewBill.amount_cents || 0) - previewBill.paid_cents,
      );
      assertPayable(previewBill, rem);
      const charge = await chargeCulqiSource(env, {
        source_id: data.token_id,
        amount_cents: rem,
        email: data.email,
        description: `${previewBill.title} (${previewSupplier?.name || "Proveedor"})`,
      });
      const operation = `CULQI-${charge.reference_code}`;
      const methodLabel = `Culqi (${charge.brand} •••• ${charge.last4} · Aut. ${charge.authorization_code} · S/ ${(charge.amount_cents / 100).toFixed(2)})`;
      const paymentDate = today();
      const voucherBytes = await createCulqiVoucherPdf({
        billTitle: previewBill.title,
        supplier: previewSupplier?.name || "Proveedor",
        category,
        debtAmountCents: rem,
        chargedAmountCents: charge.amount_cents,
        currencyCode: charge.currency_code,
        chargeId: charge.id,
        referenceCode: charge.reference_code,
        authorizationCode: charge.authorization_code,
        outcomeCode: charge.outcome_code,
        outcomeMessage: charge.outcome_message,
        cardBrand: charge.brand,
        cardType: charge.card_type,
        issuerName: charge.issuer_name,
        cardMask: charge.card_mask,
        holder: data.holder || "",
        payerEmail: charge.email || data.email,
        culqiMode: charge.mode,
        chargeDateIso: charge.creation_date_iso,
        actor,
      });
      const voucherName = `voucher-culqi-${charge.reference_code}.pdf`;
      const key = `direct-vouchers/${randomUUID()}.pdf`;
      await env.BUCKET.put(key, voucherBytes, {
        httpMetadata: { contentType: "application/pdf" },
      });
      try {
        const saved = await mutateState(env.DB, (s) => {
          const bill = findBill(s, data.bill_id);
          const supplier = s.suppliers.find((x) => x.id === bill.supplier_id);
          assertPayable(bill, rem);
          const receipt_id = s.next.receipts++;
          s.receipts.push({
            id: receipt_id,
            key,
            name: voucherName,
            mime: "application/pdf",
          });
          s.payments.push({
            id: s.next.payments++,
            bill_id: data.bill_id,
            amount_cents: rem,
            method: `${charge.brand} (Culqi)`,
            funding_source: "other_funds",
            kind: "recorded",
            direct_payment: true,
            payment_method_label: methodLabel,
            payment_date: paymentDate,
            operation,
            cash_holder_id: null,
            receipt_id,
            receipt_name: voucherName,
            actor,
            actor_id: user.id,
            destination: {
              supplier: supplier?.name || "Proveedor",
              reference: bill.service_reference || supplier?.reference || "",
            },
            review_status: user.role === "owner" ? "verified" : "pending",
            review_revision: 0,
            review_events: [],
            created_at: new Date().toISOString(),
          });
          bill.paid_cents += rem;
          addAudit(
            s,
            actor,
            "Pago directo Culqi",
            `${bill.title} · S/ ${(rem / 100).toFixed(2)} · ${methodLabel} · ${operation}`,
          );
          return {
            ok: true,
            status: "approved",
            charge_id: charge.id,
            operation,
            receipt_id,
            method_label: methodLabel,
          };
        });
        return json(saved, 201);
      } catch (err) {
        await env.BUCKET.delete(key);
        throw err;
      }
    }
    if (method === "POST" && path === "/mercado-pago/confirmar") {
      const req = z
        .object({
          payment_id: z.union([z.string(), z.number()]).transform((v) => String(v).trim()),
          bill_id: z.number().int().positive().optional(),
        })
        .parse(input);
      if (!/^\d{5,30}$/.test(req.payment_id)) {
        fail("ID de pago de Mercado Pago inválido.", 400);
      }
      const mpPayment = await fetchMercadoPagoPayment(env, req.payment_id);
      if (mpPayment.status !== "approved") {
        return json({
          ok: false,
          status: mpPayment.status || "pending",
          status_detail: mpPayment.status_detail || "",
          payment_id: req.payment_id,
        });
      }
      const refMatch = String(mpPayment.external_reference || "").match(/^bill-(\d+)$/);
      const billId = req.bill_id || (refMatch ? Number(refMatch[1]) : null);
      if (!billId) {
        return json({
          ok: true,
          status: "approved",
          payment_id: req.payment_id,
          already_recorded: false,
          bill_id: null,
        });
      }
      const operation = `MP-${req.payment_id}`;
      const { state: previewState } = await readState(env.DB);
      const existing = previewState.payments.find((p) => p.operation === operation);
      if (existing) {
        return json({
          ok: true,
          status: "approved",
          already_recorded: true,
          bill_id: existing.bill_id,
          operation,
          receipt_id: existing.receipt_id,
          amount_cents: existing.amount_cents,
        });
      }
      const previewBill = findBill(previewState, billId);
      const previewSupplier = previewState.suppliers.find(
        (s) => s.id === previewBill.supplier_id,
      );
      const rem = Math.max(0, (previewBill.amount_cents || 0) - previewBill.paid_cents);
      const mpChargedSol = Number(mpPayment.transaction_amount || 1).toFixed(2);
      const amount = rem;
      if (amount <= 0) {
        return json({
          ok: true,
          status: "approved",
          already_recorded: true,
          bill_id: billId,
          operation,
        });
      }
      const methodLabel = `Mercado Pago (${mpPayment.payment_method_id || "Checkout Pro"} · cobro referencial S/ ${mpChargedSol})`;
      const paymentDate = today();
      const voucherBytes = await createDirectPaymentVoucher({
        billTitle: previewBill.title,
        supplier: previewSupplier?.name || "Proveedor",
        category: previewBill.category || previewSupplier?.category || "Proveedores",
        amountCents: amount,
        methodLabel,
        operation,
        paymentDate,
        actor,
      });
      const voucherName = `comprobante-mercadopago-${req.payment_id}.pdf`;
      const key = `direct-vouchers/${randomUUID()}.pdf`;
      await env.BUCKET.put(key, voucherBytes, {
        httpMetadata: { contentType: "application/pdf" },
      });
      try {
        const saved = await mutateState(env.DB, (s) => {
          const dup = s.payments.find((p) => p.operation === operation);
          if (dup) {
            return {
              ok: true,
              status: "approved",
              already_recorded: true,
              bill_id: dup.bill_id,
              operation,
              receipt_id: dup.receipt_id,
              amount_cents: dup.amount_cents,
            };
          }
          const bill = findBill(s, billId);
          const supplier = s.suppliers.find((x) => x.id === bill.supplier_id);
          assertPayable(bill, amount);
          const receipt_id = s.next.receipts++;
          s.receipts.push({
            id: receipt_id,
            key,
            name: voucherName,
            mime: "application/pdf",
          });
          s.payments.push({
            id: s.next.payments++,
            bill_id: billId,
            amount_cents: amount,
            method: "Mercado Pago",
            funding_source: "other_funds",
            kind: "recorded",
            direct_payment: true,
            payment_method_label: methodLabel,
            payment_date: paymentDate,
            operation,
            cash_holder_id: null,
            receipt_id,
            receipt_name: voucherName,
            actor,
            actor_id: user.id,
            destination: {
              supplier: supplier?.name || "Proveedor",
              reference: bill.service_reference || supplier?.reference || "",
            },
            review_status: user.role === "owner" ? "verified" : "pending",
            review_revision: 0,
            review_events: [],
            created_at: new Date().toISOString(),
          });
          bill.paid_cents += amount;
          addAudit(
            s,
            actor,
            "Pago real con Mercado Pago",
            `${bill.title} · S/ ${(amount / 100).toFixed(2)} · ${methodLabel} · ${operation}`,
          );
          return {
            ok: true,
            status: "approved",
            already_recorded: false,
            bill_id: billId,
            operation,
            receipt_id,
            amount_cents: amount,
            method_label: methodLabel,
          };
        });
        return json(saved, 201);
      } catch (err) {
        await env.BUCKET.delete(key);
        throw err;
      }
    }
    const directPayMatch = path.match(/^\/bills\/(\d+)\/direct-pay$/);
    if (method === "POST" && directPayMatch) {
      const id = Number(directPayMatch[1]);
      const data = z
        .object({
          payment_method_id: z.number().int().positive(),
          amount_cents: cents.optional(),
        })
        .parse(input);
      const { state } = await readState(env.DB);
      const previewBill = findBill(state, id);
      const previewSupplier = state.suppliers.find(
        (s) => s.id === previewBill.supplier_id,
      );
      const billCategory = previewBill.category || previewSupplier?.category;
      if (billCategory !== "Proveedores")
        fail(
          "El pago directo desde el sistema está disponible únicamente para deudas de Proveedores.",
          403,
        );
      const amount =
        data.amount_cents ??
        Math.max(0, (previewBill.amount_cents || 0) - previewBill.paid_cents);
      assertPayable(previewBill, amount);
      const previewMethod = ensurePaymentMethods(state).find(
        (m) => m.id === data.payment_method_id && m.active,
      );
      if (!previewMethod)
        fail(
          "Selecciona una billetera digital o tarjeta activa configurada por el administrador.",
          400,
        );
      const methodLabel = formatPaymentMethodLabel(previewMethod);
      const paymentDate = today();
      const operation = `DIR-${previewMethod.provider.toUpperCase()}-${paymentDate.replaceAll("-", "")}-${randomUUID().slice(0, 6).toUpperCase()}`;
      const voucherBytes = await createDirectPaymentVoucher({
        billTitle: previewBill.title,
        supplier: previewSupplier?.name || "Proveedor",
        category: billCategory,
        amountCents: amount,
        methodLabel,
        operation,
        paymentDate,
        actor,
      });
      const voucherName = `comprobante-${operation.toLowerCase()}.pdf`;
      const key = `direct-vouchers/${randomUUID()}.pdf`;
      await env.BUCKET.put(key, voucherBytes, {
        httpMetadata: { contentType: "application/pdf" },
      });
      try {
        const result = await mutateState(env.DB, (s) => {
          const bill = findBill(s, id);
          const supplier = s.suppliers.find((x) => x.id === bill.supplier_id);
          const category = bill.category || supplier?.category;
          if (category !== "Proveedores")
            fail(
              "El pago directo desde el sistema está disponible únicamente para deudas de Proveedores.",
              403,
            );
          assertPayable(bill, amount);
          const pm = ensurePaymentMethods(s).find(
            (m) => m.id === data.payment_method_id && m.active,
          );
          if (!pm)
            fail(
              "El medio de pago seleccionado ya no está disponible. Elige otro configurado por el administrador.",
              409,
            );
          cap(s.payments, 300);
          cap(s.receipts, 100);
          const receipt_id = s.next.receipts++;
          s.receipts.push({
            id: receipt_id,
            key,
            name: voucherName,
            mime: "application/pdf",
          });
          const label = formatPaymentMethodLabel(pm);
          s.payments.push({
            id: s.next.payments++,
            bill_id: id,
            amount_cents: amount,
            method: pm.type === "wallet" ? pm.provider : `Tarjeta ${pm.provider}`,
            funding_source: "other_funds",
            kind: "recorded",
            direct_payment: true,
            payment_method_id: pm.id,
            payment_method_label: label,
            payment_date: paymentDate,
            operation,
            cash_holder_id: null,
            receipt_id,
            receipt_name: voucherName,
            actor,
            actor_id: user.id,
            destination: {
              supplier: supplier.name,
              reference: bill.service_reference || supplier.reference || "",
            },
            review_status: user.role === "owner" ? "verified" : "pending",
            review_revision: 0,
            review_events: [],
            created_at: new Date().toISOString(),
          });
          bill.paid_cents += amount;
          addAudit(
            s,
            actor,
            "Pago directo a proveedor",
            `${bill.title} · S/ ${(amount / 100).toFixed(2)} · ${label} · ${operation}`,
          );
          return { ok: true, operation, receipt_id, method_label: label };
        });
        return json(result, 201);
      } catch (err) {
        await env.BUCKET.delete(key);
        throw err;
      }
    }
    if (method === "POST" && path === "/maintenance/reset-records")
      return json(await resetPresentation(env, user, input));
    const loanAction = path.match(/^\/loans\/(\d+)\/(archive|restore)$/);
    if (method === "POST" && loanAction) {
      owner(session);
      return json(
        await mutateState(env.DB, (state) =>
          archiveLoan(
            state,
            Number(loanAction[1]),
            user,
            loanAction[2] === "restore",
          ),
        ),
      );
    }
    if (method === "POST" && path === "/loans/preview") {
      return json(calculateSchedule(input));
    }
    if (method === "POST" && path === "/loans") {
      assistant(session);
      const data = loanInput.parse(input);
      return json(
        await mutateState(env.DB, (state) => createLoan(state, data, user)),
        201,
      );
    }
    if (method === "POST" && path === "/cash") {
      const data = cashInput.parse(input),
        people = await cashPeople(env.DB, user);
      if (
        !people.some(
          (p) =>
            p.id === data.holder_id && (data.kind === "return" || p.active),
        )
      )
        fail("Selecciona un asistente activo.");
      await mutateState(env.DB, (state) => addCash(state, data, user));
      return json({ ok: true }, 201);
    }
    let documentMatch = path.match(/^\/bills\/(\d+)\/document$/);
    if (method === "PATCH" && documentMatch) {
      const identity = receiptIdentity.parse(input);
      await mutateState(env.DB, (s) => {
        const bill = findBill(s, Number(documentMatch[1]));
        if (!bill.invoice_receipt_id || bill.invoice_number)
          fail("El recibo no admite este cambio.", 409);
        if (user.role !== "owner") assertEditable(bill, user);
        assertReceipt(
          s,
          bill,
          identity.invoice_number,
          identity.receipt_format,
        );
        Object.assign(bill, identity);
        addAudit(s, actor, "Número de recibo completado", bill.title);
      });
      return json({ ok: true });
    }
    if (method === "POST" && documentMatch) {
      const data = z
          .object({
            receipt: receiptInput,
            invoice_number: z.string().min(1).max(60),
            receipt_format: z
              .enum(["numeric", "alphanumeric"])
              .default("alphanumeric"),
          })
          .parse(input),
        id = Number(documentMatch[1]),
        content = decodeReceipt(data.receipt);
      const { state } = await readState(env.DB);
      if (user.role !== "owner") assertEditable(findBill(state, id), user);
      assertReceipt(
        state,
        findBill(state, id),
        data.invoice_number,
        data.receipt_format,
      );
      if (findBill(state, id).invoice_receipt_id)
        fail("El recibo original ya está archivado y no se reemplaza.", 409);
      cap(state.receipts, 100);
      const key = `documents/${randomUUID()}`;
      await env.BUCKET.put(key, content, {
        httpMetadata: { contentType: data.receipt.mime },
      });
      try {
        await mutateState(env.DB, (state) => {
          const bill = findBill(state, id);
          if (user.role !== "owner") assertEditable(bill, user);
          assertReceipt(state, bill, data.invoice_number, data.receipt_format);
          if (bill.invoice_receipt_id)
            fail("El recibo original ya está archivado.", 409);
          cap(state.receipts, 100);
          const receipt_id = state.next.receipts++;
          state.receipts.push({
            id: receipt_id,
            key,
            name: data.receipt.name,
            mime: data.receipt.mime,
          });
          bill.invoice_receipt_id = receipt_id;
          bill.invoice_name = data.receipt.name;
          bill.invoice_number = data.invoice_number;
          bill.receipt_format = data.receipt_format;
          if (user.role === "assistant") bill.created_by_id ||= user.id;
          bill.invoice_uploaded_by_id = user.id;
          bill.invoice_uploaded_by = user.name;
          addAudit(state, actor, "Recibo original archivado", bill.title);
        });
      } catch (e) {
        await env.BUCKET.delete(key);
        throw e;
      }
      return json({ ok: true }, 201);
    }
    let reviewMatch = path.match(/^\/payments\/(\d+)\/review$/);
    if (method === "POST" && reviewMatch) {
      owner(session);
      const data = reviewInput.parse(input);
      await mutateState(env.DB, (state) =>
        reviewPayment(state, Number(reviewMatch[1]), data, user),
      );
      return json({ ok: true });
    }
    reviewMatch = path.match(/^\/payments\/(\d+)\/correction$/);
    if (method === "POST" && reviewMatch) {
      const data = z
        .object({
          receipt: receiptInput,
          note: z.string().trim().min(5).max(1000),
          revision: z.number().int().nonnegative(),
        })
        .parse(input);
      const id = Number(reviewMatch[1]),
        content = decodeReceipt(data.receipt);
      const { state } = await readState(env.DB);
      assertCorrection(findPayment(state, id), data.revision, user);
      cap(state.receipts, 100);
      const key = `receipts/${randomUUID()}`;
      await env.BUCKET.put(key, content, {
        httpMetadata: { contentType: data.receipt.mime },
      });
      try {
        await mutateState(env.DB, (state) => {
          const p = findPayment(state, id);
          assertCorrection(p, data.revision, user);
          cap(state.receipts, 100);
          const receipt_id = state.next.receipts++;
          state.receipts.push({
            id: receipt_id,
            key,
            name: data.receipt.name,
            mime: data.receipt.mime,
          });
          Object.assign(p, {
            receipt_id,
            receipt_name: data.receipt.name,
            review_status: "pending",
            review_note: "",
            reviewed_by: null,
            reviewed_at: null,
            review_revision: (p.review_revision || 0) + 1,
          });
          (p.review_events ||= []).push({
            status: "resubmitted",
            note: data.note,
            actor: user.name,
            actor_id: user.id,
            receipt_id,
            created_at: new Date().toISOString(),
          });
          addAudit(
            state,
            actor,
            "Comprobante corregido",
            `Abono #${id} · ${data.note}`,
          );
        });
        return json({ ok: true });
      } catch (error) {
        await env.BUCKET.delete(key);
        throw error;
      }
    }
    if (path === "/suppliers" || /^\/suppliers\/\d+$/.test(path)) {
      if (!(method === "POST" && path === "/suppliers")) assistant(session);
      const x = supplierInput.parse(input);
      if (
        [
          "bank",
          "account",
          "portal",
          "payment_gateway",
          "payment_url",
          "channel",
          "payment_methods",
        ].some((key) => input[key])
      )
        fail(
          "Solo se configura la entidad y el formato del recibo. No se solicitan datos bancarios ni pasarelas.",
          400,
        );
      if (!["POST", "PUT"].includes(method)) fail("Método no permitido.", 405);
      const id = Number(path.split("/")[2]);
      return json(
        await mutateState(env.DB, (state) => {
          if (method === "POST" && path === "/suppliers") {
            cap(state.suppliers, 100);
            const normalized = x.name
              .normalize("NFKC")
              .toLocaleLowerCase("es-PE")
              .replace(/\s+/g, " ");
            if (
              state.suppliers.some(
                (s) =>
                  s.name
                    .normalize("NFKC")
                    .trim()
                    .toLocaleLowerCase("es-PE")
                    .replace(/\s+/g, " ") === normalized,
              )
            )
              fail(
                "Esta entidad ya existe. Selecciónala en la lista para evitar duplicados.",
                409,
              );
            const supplier = {
              id: state.next.suppliers++,
              ...x,
              created_by_id: user.id,
            };
            state.suppliers.push(supplier);
            addAudit(state, actor, "Proveedor registrado", x.name);
            return publicSupplier(supplier);
          } else if (method === "PUT" && id) {
            const previous = state.suppliers.find((s) => s.id === id);
            if (!previous) fail("Proveedor no encontrado.", 404);
            Object.assign(previous, x);
          } else fail("Ruta no encontrada.", 404);
          addAudit(state, actor, "Proveedor guardado", x.name);
          return { ok: true };
        }),
      );
    }
    let match;
    match = path.match(/^\/bills\/(\d+)$/);
    if (
      (method === "POST" && path === "/bills") ||
      (method === "PATCH" && match)
    ) {
      assistant(session);
      const x = billInput.parse(input),
        id = match ? Number(match[1]) : null;
      if (
        x.issued_date &&
        (x.issued_date > today() || x.issued_date > x.due_date)
      )
        fail(
          "La fecha de emisión no puede ser futura ni posterior al vencimiento.",
        );
      let document = null,
        documentKey = null;
      if (!id) {
        document = receiptInput.parse(input.invoice);
        Object.assign(x, receiptIdentity.parse(input));
        if (x.amount_cents === null) fail("Ingresa el monto del recibo.");
        const content = decodeReceipt(document);
        const { state } = await readState(env.DB);
        const destination = receiptSupplier(state, x);
        assertReceipt(state, x, x.invoice_number, x.receipt_format);
        x.service_reference ||= destination.reference || "";
        cap(state.bills, 300);
        cap(state.receipts, 100);
        documentKey = `documents/${randomUUID()}`;
        await env.BUCKET.put(documentKey, content, {
          httpMetadata: { contentType: document.mime },
        });
      }
      try {
        return json(
          await mutateState(env.DB, (state) => {
            supplierExists(state, x.supplier_id);
            if (id) {
              const bill = findBill(state, id);
              const issued = x.issued_date ?? bill.issued_date;
              if (issued && (issued > today() || issued > x.due_date))
                fail(
                  "La fecha de emisión no puede ser futura ni posterior al vencimiento.",
                );
              assertEditable(bill, user);
              if (
                x.title !== bill.title ||
                (x.receipt_format !== undefined &&
                  x.receipt_format !== bill.receipt_format) ||
                (x.issued_date !== undefined &&
                  x.issued_date !== bill.issued_date) ||
                x.supplier_id !== bill.supplier_id ||
                (x.invoice_number !== undefined &&
                  x.invoice_number !== bill.invoice_number) ||
                (x.category !== undefined &&
                  x.category !==
                    (bill.category ||
                      state.suppliers.find((s) => s.id === bill.supplier_id)
                        .category)) ||
                (x.service_reference !== undefined &&
                  x.service_reference !== (bill.service_reference || ""))
              )
                fail(
                  "Solo se editan el vencimiento y las notas. Los datos del recibo se conservan.",
                  409,
                );
              if (bill.paid_cents === bill.amount_cents)
                fail("No se modifica una obligación pagada.", 409);
              if (
                bill.amount_cents !== null &&
                x.amount_cents !== bill.amount_cents
              )
                fail("El monto del pago creado no se puede modificar.", 409);
              if (bill.paid_cents > 0 && x.supplier_id !== bill.supplier_id)
                fail(
                  "No se cambia el proveedor de una obligación con abonos.",
                  409,
                );
              if (
                bill.loan_id &&
                (x.supplier_id !== bill.supplier_id ||
                  x.amount_cents !== bill.amount_cents)
              )
                fail(
                  "No se modifica el contrato ni el importe de una cuota de préstamo.",
                  409,
                );
              if (
                bill.loan_id &&
                state.loans?.find((loan) => loan.id === bill.loan_id)
                  ?.calculation_method &&
                x.due_date !== bill.due_date
              )
                fail(
                  "El vencimiento pertenece al cronograma calculado del préstamo.",
                  409,
                );
              Object.assign(bill, x, {
                created_by_id: bill.created_by_id || user.id,
                month: x.due_date.slice(0, 7),
                approval: "approved",
              });
            } else {
              const destination = receiptSupplier(state, x);
              assertReceipt(state, x, x.invoice_number, x.receipt_format);
              cap(state.bills, 300);
              cap(state.receipts, 100);
              const documentId = state.next.receipts++;
              state.receipts.push({
                id: documentId,
                key: documentKey,
                name: document.name,
                mime: document.mime,
              });
              state.bills.push({
                invoice_receipt_id: documentId,
                invoice_name: document.name,
                created_by: actor,
                created_by_id: user.id,
                id: state.next.bills++,
                ...x,
                category: destination.category,
                paid_cents: 0,
                month: x.due_date.slice(0, 7),
                template_id: null,
                approval: "approved",
              });
            }
            addAudit(
              state,
              actor,
              id ? "Pago actualizado" : "Pago creado",
              x.title,
            );
            return { id: id || state.next.bills - 1 };
          }),
          id ? 200 : 201,
        );
      } catch (e) {
        if (documentKey) await env.BUCKET.delete(documentKey);
        throw e;
      }
    }
    if (method === "POST" && /^\/bills\/\d+\/approval$/.test(path))
      fail("Los pagos ya no requieren autorización previa del gerente.", 410);
    match = path.match(/^\/bills\/(\d+)\/payments$/);
    if (method === "POST" && match) {
      const x = paymentInput.parse(input),
        content = decodeReceipt(x.receipt),
        id = Number(match[1]);
      // Validate before uploading; validate again inside the optimistic transaction.
      const { state } = await readState(env.DB);
      assertPayable(findBill(state, id), x.amount_cents);
      assertOriginal(state, findBill(state, id));

      if (x.payment_date > today())
        fail("La fecha de pago no puede estar en el futuro.");
      // Legacy clients retain their old meaning; new clients declare the source
      // independently of the payment medium (cash, transfer or wallet).
      const funded = x.funding_source
        ? x.funding_source === "manager_funds"
        : x.method === "Efectivo" &&
          (user.role === "assistant" || x.cash_holder_id != null);
      if (funded && user.role === "owner" && x.cash_holder_id == null)
        fail("Selecciona al asistente cuyo fondo se utilizó.");
      if (!funded && x.cash_holder_id != null)
        fail(
          "Un pago con otros fondos no puede cargar dinero de un asistente.",
          403,
        );
      if (
        funded &&
        user.role === "assistant" &&
        x.cash_holder_id != null &&
        x.cash_holder_id !== user.id
      )
        fail("No puedes usar el fondo de otro asistente.", 403);
      if (
        funded &&
        user.role === "owner" &&
        x.cash_holder_id != null &&
        !(await cashPeople(env.DB, user)).some((p) => p.id === x.cash_holder_id)
      )
        fail("Asistente de efectivo no válido.", 403);
      cap(state.receipts, 100);
      const key = `demo-receipts/${randomUUID()}`;
      await env.BUCKET.put(key, content, {
        httpMetadata: { contentType: x.receipt.mime },
      });
      try {
        return json(
          await mutateState(env.DB, (state) => {
            const bill = findBill(state, id);
            assertPayable(bill, x.amount_cents);
            assertOriginal(state, bill);

            cap(state.payments, 300);
            cap(state.receipts, 100);
            if (
              state.payments.some(
                (p) => p.method === x.method && p.operation === x.operation,
              )
            )
              fail(
                "Esta operación ya está registrada. No vuelvas a ingresarla.",
                409,
              );
            if (funded)
              spendCash(
                state,
                bill,
                state.next.payments,
                x.amount_cents,
                user,
                x.cash_holder_id,
                x.payment_date,
                x.method,
              );
            const receipt_id = state.next.receipts++;
            state.receipts.push({
              id: receipt_id,
              key,
              name: x.receipt.name,
              mime: x.receipt.mime,
            });
            state.payments.push({
              id: state.next.payments++,
              bill_id: id,
              amount_cents: x.amount_cents,
              method: x.method,
              funding_source: funded ? "manager_funds" : x.funding_source,
              kind: "recorded",
              payment_date: x.payment_date,
              operation: x.operation,
              cash_holder_id: funded
                ? user.role === "assistant"
                  ? user.id
                  : x.cash_holder_id || null
                : null,
              receipt_id,
              receipt_name: x.receipt.name,
              actor,
              actor_id: user.id,
              destination: (() => {
                const supplier = state.suppliers.find(
                  (s) => s.id === bill.supplier_id,
                );
                return {
                  supplier: supplier.name,

                  reference: bill.service_reference || supplier.reference,
                };
              })(),
              review_status: "pending",
              review_revision: 0,
              review_events: [],
              created_at: new Date().toISOString(),
            });
            bill.paid_cents += x.amount_cents;
            addAudit(
              state,
              actor,
              "Abono externo registrado",
              `${bill.title} · S/ ${(x.amount_cents / 100).toFixed(2)} · ${x.operation}`,
            );
            return { ok: true };
          }),
          201,
        );
      } catch (error) {
        await env.BUCKET.delete(key);
        throw error;
      }
    }
    fail("Ruta no encontrada.", 404);
  } catch (error) {
    if (error instanceof ZodError)
      return json(
        {
          error: error.issues
            .map((x) => `${x.path.join(".")}: ${x.message}`)
            .join(" · "),
        },
        400,
      );
    if (!error.status)
      console.error("Clara Gestión de Pagos API:", error.message);
    return json(
      {
        error: error.status
          ? error.message
          : "No se pudo completar la operación. Inténtalo nuevamente.",
      },
      error.status || 500,
    );
  }
}
