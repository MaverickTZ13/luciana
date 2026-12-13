import { MercadoPagoConfig, Preference, Payment } from "mercadopago";
import { z } from "zod";

const fail = (message, status = 400) => {
  throw Object.assign(new Error(message), { status });
};

export const createPaymentInput = z
  .object({
    bill_id: z.number().int().positive().optional(),
    title: z.string().trim().min(2).max(160).optional(),
    titulo: z.string().trim().min(2).max(160).optional(),
    description: z.string().trim().max(255).optional(),
    quantity: z.coerce.number().int().positive().max(1000).optional(),
    cantidad: z.coerce.number().int().positive().max(1000).optional(),
    unit_price: z.coerce.number().positive().max(1000000).optional(),
    precio: z.coerce.number().positive().max(1000000).optional(),
  })
  .transform((x) => ({
    bill_id: x.bill_id,
    title: x.title || x.titulo || "",
    description: x.description || "",
    quantity: x.quantity ?? x.cantidad ?? 1,
    unit_price: x.unit_price ?? x.precio,
  }));

export function getMercadoPagoStatus(env) {
  const token = String(env.MP_ACCESS_TOKEN || "").trim();
  const publicKey = String(env.MP_PUBLIC_KEY || "").trim();
  return {
    configured: Boolean(token),
    publicKey,
    inlineReady: Boolean(token && publicKey),
    mode: !token
      ? "unconfigured"
      : token.startsWith("TEST-")
        ? "sandbox"
        : "production",
  };
}

export const directMercadoPagoInput = z.object({
  bill_id: z.number().int().positive(),
  token: z.string().trim().min(6).max(200),
  payment_method_id: z.string().trim().min(2).max(40),
  issuer_id: z.union([z.string(), z.number()]).optional().nullable(),
  installments: z.coerce.number().int().min(1).max(12).default(1),
  transaction_amount: z.coerce.number().min(1).max(50000),
  payer: z.object({
    email: z.string().trim().email().max(150),
    identification: z
      .object({
        type: z.string().trim().max(20).optional(),
        number: z.string().trim().max(30).optional(),
      })
      .optional(),
  }),
});

const mpStatusMessages = {
  cc_rejected_bad_filled_card_number: "Revisa el número de tarjeta.",
  cc_rejected_bad_filled_date: "Revisa la fecha de vencimiento de la tarjeta.",
  cc_rejected_bad_filled_other: "Revisa los datos ingresados de la tarjeta.",
  cc_rejected_bad_filled_security_code: "El código de seguridad (CVV) es incorrecto.",
  cc_rejected_call_for_authorize: "Tu banco requiere autorizar este pago (activa compras por internet en tu app bancaria).",
  cc_rejected_card_disabled: "La tarjeta no está activa para compras por internet.",
  cc_rejected_duplicated_payment: "Ya realizaste un pago idéntico hace unos instantes.",
  cc_rejected_high_risk: "Mercado Pago rechazó el pago por validación antifraude (evita usar la tarjeta del mismo titular de la cuenta vendedora o prueba con Yape).",
  cc_rejected_insufficient_amount: "Fondos insuficientes en la tarjeta o cuenta.",
  cc_rejected_invalid_installments: "La tarjeta no admite esa cantidad de cuotas.",
  cc_rejected_max_attempts: "Superaste el máximo de intentos permitidos con esta tarjeta.",
  cc_rejected_other_reason: "El banco emisor rechazó el pago. Prueba con Yape u otra tarjeta.",
};

export function translateMercadoPagoDetail(detail, status) {
  if (detail && mpStatusMessages[detail]) return mpStatusMessages[detail];
  if (status === "in_process" || status === "pending") {
    return "El pago quedó en proceso de validación por Mercado Pago.";
  }
  return `Pago rechazado por Mercado Pago (${detail || status || "error desconocido"}).`;
}

export async function processDirectMercadoPagoPayment(env, data, { description, external_reference, idempotencyKey }) {
  const token = String(env.MP_ACCESS_TOKEN || "").trim();
  if (!token) {
    fail("Falta configurar MP_ACCESS_TOKEN en el servidor.", 503);
  }
  const client = new MercadoPagoConfig({ accessToken: token });
  const payment = new Payment(client);
  const body = {
    transaction_amount: Number(Number(data.transaction_amount).toFixed(2)),
    token: data.token,
    description,
    installments: data.payment_method_id === "yape" ? 1 : data.installments || 1,
    payment_method_id: data.payment_method_id,
    ...(data.issuer_id ? { issuer_id: Number(data.issuer_id) || data.issuer_id } : {}),
    payer: {
      email: data.payer.email,
      ...(data.payer.identification?.type && data.payer.identification?.number
        ? { identification: data.payer.identification }
        : {}),
    },
    external_reference,
  };
  try {
    return await payment.create({
      body,
      requestOptions: idempotencyKey ? { idempotencyKey } : undefined,
    });
  } catch (err) {
    const detail =
      err?.cause?.[0]?.description ||
      err?.message ||
      "No se pudo procesar el pago directo en Mercado Pago.";
    fail(`Mercado Pago: ${detail}`, 502);
  }
}

export async function createCheckoutPreference(
  env,
  origin,
  { bill_id, title, description, quantity = 1, unit_price },
) {
  const token = String(env.MP_ACCESS_TOKEN || "").trim();
  if (!token) {
    fail(
      "Falta configurar la variable de entorno MP_ACCESS_TOKEN (en .env para local o como secreto en Cloudflare Pages).",
      503,
    );
  }
  if (!title || !unit_price || unit_price <= 0) {
    fail("Ingresa un título y un precio válido en soles (PEN).", 400);
  }

  const client = new MercadoPagoConfig({ accessToken: token });
  const preference = new Preference(client);

  const back_urls = {
    success: `${origin}/pago/exito`,
    failure: `${origin}/pago/fallo`,
    pending: `${origin}/pago/pendiente`,
  };

  const body = {
    items: [
      {
        id: bill_id ? `bill-${bill_id}` : `pago-${Date.now()}`,
        title,
        description: description || `Pago en Luciana · ${title}`,
        quantity,
        unit_price: Number(Number(unit_price).toFixed(2)),
        currency_id: "PEN",
      },
    ],
    back_urls,
    ...(origin.startsWith("https://") ? { auto_return: "approved" } : {}),
    external_reference: bill_id ? `bill-${bill_id}` : undefined,
    statement_descriptor: "LUCIANA PAGOS",
  };

  try {
    const response = await preference.create({ body });
    const init_point = response.init_point || response.sandbox_init_point;
    if (!init_point) {
      fail("Mercado Pago no devolvió una URL de pago (init_point).", 502);
    }
    return {
      ok: true,
      preference_id: response.id,
      init_point,
      sandbox_init_point: response.sandbox_init_point || null,
      currency_id: "PEN",
      back_urls,
    };
  } catch (err) {
    const detail =
      err?.message ||
      err?.cause?.[0]?.description ||
      "Error al crear la preferencia en Mercado Pago.";
    fail(`Mercado Pago: ${detail}`, 502);
  }
}

export async function fetchMercadoPagoPayment(env, paymentId) {
  const token = String(env.MP_ACCESS_TOKEN || "").trim();
  if (!token) {
    fail("Falta configurar MP_ACCESS_TOKEN para verificar el pago.", 503);
  }
  const client = new MercadoPagoConfig({ accessToken: token });
  const payment = new Payment(client);
  try {
    return await payment.get({ id: String(paymentId) });
  } catch (err) {
    const detail = err?.message || "No se pudo consultar el pago en Mercado Pago.";
    fail(`Mercado Pago: ${detail}`, 502);
  }
}
