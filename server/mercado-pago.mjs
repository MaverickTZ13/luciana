import {
  MercadoPagoConfig,
  Preference,
  Payment,
  Customer,
  CardToken,
} from "mercadopago";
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

export const saveVaultCardInput = z.object({
  token: z.string().trim().min(6).max(200),
  email: z.string().trim().email().max(150),
  label: z.string().trim().max(80).optional(),
  is_default: z.boolean().optional().default(true),
  payment_method_id: z.string().trim().max(40).optional(),
  issuer_id: z.union([z.string(), z.number()]).optional().nullable(),
  cardholder_name: z.string().trim().max(100).optional(),
  identification: z
    .object({
      type: z.string().trim().max(20).optional(),
      number: z.string().trim().max(30).optional(),
    })
    .optional(),
});

export const directMercadoPagoInput = z.object({
  bill_id: z.number().int().positive(),
  token: z.string().trim().min(6).max(200),
  payment_method_id: z.string().trim().min(2).max(40).optional(),
  issuer_id: z.union([z.string(), z.number()]).optional().nullable(),
  installments: z.coerce.number().int().min(1).max(12).default(1),
  transaction_amount: z.coerce.number().min(1).max(50000),
  device_id: z.string().trim().max(250).optional(),
  payer: z.object({
    type: z.enum(["customer", "guest"]).optional(),
    id: z.string().trim().min(3).max(120).optional(),
    email: z.string().trim().email().max(150),
    first_name: z.string().trim().max(80).optional(),
    last_name: z.string().trim().max(80).optional(),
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
  cc_rejected_high_risk: "Mercado Pago rechazó este intento por su filtro antifraude (prueba seleccionando S/ 5.00, usando un correo distinto al del vendedor, verificando compras por internet en la app del banco o pagando con Yape).",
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

function splitName(fullName) {
  const parts = String(fullName || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return { first_name: "Cliente", last_name: "Luciana" };
  if (parts.length === 1) return { first_name: parts[0], last_name: parts[0] };
  return {
    first_name: parts[0].slice(0, 60),
    last_name: parts.slice(1).join(" ").slice(0, 60),
  };
}

export async function processDirectMercadoPagoPayment(
  env,
  data,
  {
    description,
    external_reference,
    idempotencyKey,
    item,
    payerName,
    deviceId,
    ipAddress,
  },
) {
  const token = String(env.MP_ACCESS_TOKEN || "").trim();
  if (!token) {
    fail("Falta configurar MP_ACCESS_TOKEN en el servidor.", 503);
  }
  const client = new MercadoPagoConfig({ accessToken: token });
  const payment = new Payment(client);
  const amount = Number(Number(data.transaction_amount).toFixed(2));
  const parsedName = splitName(
    data.payer.first_name
      ? `${data.payer.first_name} ${data.payer.last_name || ""}`
      : payerName,
  );
  const body = {
    transaction_amount: amount,
    token: data.token,
    description,
    statement_descriptor: "LUCIANA PAGOS",
    binary_mode: false,
    installments: data.payment_method_id === "yape" ? 1 : data.installments || 1,
    ...(data.payment_method_id ? { payment_method_id: data.payment_method_id } : {}),
    ...(data.issuer_id ? { issuer_id: Number(data.issuer_id) || data.issuer_id } : {}),
    payer: data.payer.id
      ? {
          type: "customer",
          id: data.payer.id,
          email: data.payer.email,
        }
      : {
          email: data.payer.email,
          first_name: parsedName.first_name,
          last_name: parsedName.last_name,
          ...(data.payer.identification?.type && data.payer.identification?.number
            ? { identification: data.payer.identification }
            : {}),
        },
    additional_info: {
      items: [
        {
          id: item?.id || external_reference || `bill-${data.bill_id}`,
          title: (item?.title || description || "Pago a proveedor").slice(0, 120),
          description: (item?.description || description || "Pago de deuda a proveedor en Luciana").slice(0, 250),
          category_id: "services",
          quantity: 1,
          unit_price: amount,
        },
      ],
      payer: {
        first_name: parsedName.first_name,
        last_name: parsedName.last_name,
      },
      ...(ipAddress ? { ip_address: ipAddress } : {}),
    },
    external_reference,
  };
  const reqOpts = {
    ...(idempotencyKey ? { idempotencyKey } : {}),
    ...(deviceId || data.device_id
      ? { meliSessionId: String(deviceId || data.device_id) }
      : {}),
  };
  try {
    return await payment.create({
      body,
      requestOptions: Object.keys(reqOpts).length ? reqOpts : undefined,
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

function normalizeMpProvider(paymentMethodId, paymentMethodName) {
  const raw = `${paymentMethodId || ""} ${paymentMethodName || ""}`.toLowerCase();
  if (raw.includes("master")) return "Mastercard";
  if (raw.includes("amex")) return "Amex";
  return "Visa";
}

export async function saveCardToMercadoPagoVault(env, data) {
  const token = String(env.MP_ACCESS_TOKEN || "").trim();
  if (!token) {
    fail("Falta configurar MP_ACCESS_TOKEN en el servidor.", 503);
  }
  const client = new MercadoPagoConfig({ accessToken: token });
  const customers = new Customer(client);

  let customerId = "";
  try {
    const searchRes = await customers.search({
      options: { email: data.email },
    });
    const existing = searchRes?.results?.[0];
    if (existing?.id) {
      customerId = String(existing.id);
    } else {
      const created = await customers.create({
        body: {
          email: data.email,
          first_name: (data.cardholder_name || "Titular").slice(0, 60),
          ...(data.identification?.type && data.identification?.number
            ? {
                identification: {
                  type: data.identification.type,
                  number: data.identification.number,
                },
              }
            : {}),
        },
      });
      customerId = String(created.id || "");
    }
  } catch (err) {
    const detail =
      err?.cause?.[0]?.description ||
      err?.message ||
      "No se pudo crear o buscar el cliente en Mercado Pago.";
    fail(`Mercado Pago: ${detail}`, 502);
  }

  if (!customerId) {
    fail("Mercado Pago no devolvió un ID de cliente válido.", 502);
  }

  let card;
  try {
    card = await customers.createCard({
      customerId,
      body: { token: data.token },
    });
  } catch (err) {
    const detail =
      err?.cause?.[0]?.description ||
      err?.message ||
      "No se pudo guardar la tarjeta en la bóveda de Mercado Pago.";
    fail(`Mercado Pago: ${detail}`, 502);
  }

  if (!card?.id) {
    fail("Mercado Pago no devolvió un identificador de tarjeta guardada.", 502);
  }

  const provider = normalizeMpProvider(
    card.payment_method?.id || data.payment_method_id,
    card.payment_method?.name,
  );
  const cardType =
    card.payment_method?.payment_type_id === "debit_card" ||
    String(card.payment_method?.id || data.payment_method_id || "").startsWith("deb")
      ? "Débito"
      : "Crédito";
  const expMonth = String(card.expiration_month || 12).padStart(2, "0");
  const expYear = String(card.expiration_year || 2029).slice(-2);
  const last4 = String(card.last_four_digits || "0000").slice(-4);
  const issuerName = String(card.issuer?.name || "").trim();
  const holder =
    String(card.cardholder?.name || data.cardholder_name || "Titular").trim() ||
    "Titular";
  const autoLabel =
    (data.label || "").trim() ||
    `${issuerName ? `${issuerName} ` : ""}${provider} ${cardType} •••• ${last4}`.trim();

  return {
    type: "card",
    provider,
    card_type: cardType,
    label: autoLabel.slice(0, 80),
    holder: holder.slice(0, 100),
    last4,
    expiry: `${expMonth}/${expYear}`,
    is_default: Boolean(data.is_default),
    mp_vault: true,
    mp_customer_id: String(card.customer_id || customerId),
    mp_card_id: String(card.id),
    mp_payment_method_id: String(
      card.payment_method?.id || data.payment_method_id || "visa",
    ),
    mp_issuer_id: card.issuer?.id
      ? String(card.issuer.id)
      : data.issuer_id
        ? String(data.issuer_id)
        : "",
    mp_issuer_name: issuerName,
    mp_payer_email: data.email,
    mp_doc_type: String(
      card.cardholder?.identification?.type || data.identification?.type || "",
    ),
    mp_doc_number: String(
      card.cardholder?.identification?.number ||
        data.identification?.number ||
        "",
    ),
    mp_security_code_length: Number(card.security_code?.length || 3),
  };
}

export const savedCardOneClickInput = z.object({
  bill_id: z.number().int().positive(),
  saved_method_id: z.number().int().positive(),
  transaction_amount: z.coerce.number().min(1).max(50000),
  payer_email: z.string().trim().email().max(150).optional(),
  device_id: z.string().trim().max(250).optional(),
  token: z.string().trim().min(6).max(200).optional(),
});

export async function createOneClickSavedCardToken(
  env,
  { card_id, customer_id },
) {
  const token = String(env.MP_ACCESS_TOKEN || "").trim();
  if (!token) {
    fail("Falta configurar MP_ACCESS_TOKEN en el servidor.", 503);
  }
  const client = new MercadoPagoConfig({ accessToken: token });
  const cardTokens = new CardToken(client);
  try {
    const res = await cardTokens.create({
      body: {
        card_id: String(card_id),
        customer_id: String(customer_id),
      },
    });
    if (!res?.id) {
      throw Object.assign(
        new Error(
          "Tu banco solicita confirmar el código de seguridad (CVV) para esta tarjeta.",
        ),
        { status: 402, requires_cvv: true },
      );
    }
    return String(res.id);
  } catch (err) {
    if (err?.requires_cvv) throw err;
    const rawMsg = String(
      err?.cause?.[0]?.description || err?.message || "",
    ).toLowerCase();
    const needsCvv =
      rawMsg.includes("security") ||
      rawMsg.includes("cvv") ||
      rawMsg.includes("card_token") ||
      rawMsg.includes("parameter") ||
      rawMsg.includes("required") ||
      rawMsg.includes("invalid");
    if (needsCvv) {
      throw Object.assign(
        new Error(
          "Tu banco requiere confirmar el CVV de 3 dígitos por seguridad PCI. Todos los demás datos ya están llenos.",
        ),
        { status: 402, requires_cvv: true },
      );
    }
    fail(
      `Mercado Pago: ${err?.cause?.[0]?.description || err?.message || "No se pudo tokenizar la tarjeta guardada."}`,
      502,
    );
  }
}

export async function removeCardFromMercadoPagoVault(env, customerId, cardId) {
  const token = String(env.MP_ACCESS_TOKEN || "").trim();
  if (!token || !customerId || !cardId) return;
  try {
    const client = new MercadoPagoConfig({ accessToken: token });
    const customers = new Customer(client);
    await customers.removeCard({
      customerId: String(customerId),
      cardId: String(cardId),
    });
  } catch {
    // Non-fatal: card might already be removed from Mercado Pago.
  }
}
