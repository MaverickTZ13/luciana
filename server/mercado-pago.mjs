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
  return {
    configured: Boolean(token),
    mode: !token
      ? "unconfigured"
      : token.startsWith("TEST-")
        ? "sandbox"
        : "production",
  };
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
