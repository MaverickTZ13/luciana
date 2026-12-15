import { z } from "zod";

const fail = (message, status = 400) => {
  throw Object.assign(new Error(message), { status });
};

const CULQI_API = "https://api.culqi.com/v2";

export function getCulqiStatus(env) {
  const publicKey = String(env.CULQI_PUBLIC_KEY || "").trim();
  const secretKey = String(env.CULQI_SECRET_KEY || "").trim();
  return {
    configured: Boolean(publicKey && secretKey),
    publicKey,
    mode: !secretKey
      ? "unconfigured"
      : secretKey.startsWith("sk_live_")
        ? "production"
        : "sandbox",
  };
}

export const saveCulqiCardInput = z.object({
  token_id: z.string().trim().min(6).max(200),
  email: z.string().trim().email().max(150),
  holder: z.string().trim().min(2).max(100),
  label: z.string().trim().max(80).optional(),
  expiry: z
    .string()
    .trim()
    .regex(/^(0[1-9]|1[0-2])\/\d{2}$/, "Formato de vencimiento MM/AA.")
    .optional(),
  is_default: z.boolean().optional().default(true),
});

export const chargeCulqiSavedCardInput = z.object({
  bill_id: z.number().int().positive(),
  saved_method_id: z.number().int().positive(),
  payer_email: z.string().trim().email().max(150).optional(),
});

export const chargeCulqiTokenInput = z.object({
  bill_id: z.number().int().positive(),
  token_id: z.string().trim().min(6).max(200),
  email: z.string().trim().email().max(150),
  holder: z.string().trim().max(100).optional(),
});

function splitName(fullName) {
  const parts = String(fullName || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return { first_name: "Gerente", last_name: "Luciana" };
  if (parts.length === 1) return { first_name: parts[0], last_name: "Luciana" };
  return {
    first_name: parts[0].slice(0, 50),
    last_name: parts.slice(1).join(" ").slice(0, 50),
  };
}

function normalizeCulqiBrand(brand) {
  const raw = String(brand || "").toLowerCase();
  if (raw.includes("master")) return "Mastercard";
  if (raw.includes("amex") || raw.includes("american")) return "Amex";
  return "Visa";
}

function normalizeCulqiCardType(cardType) {
  const raw = String(cardType || "").toLowerCase();
  if (raw.includes("deb") || raw.includes("déb")) return "Débito";
  return "Crédito";
}

async function culqiRequest(env, path, { method = "GET", body } = {}) {
  const sk = String(env.CULQI_SECRET_KEY || "").trim();
  if (!sk) {
    fail("Falta configurar CULQI_SECRET_KEY en el servidor.", 503);
  }
  const res = await fetch(`${CULQI_API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${sk}`,
      "Content-Type": "application/json",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, data };
}

export async function saveCardToCulqiVault(env, data) {
  const { first_name, last_name } = splitName(data.holder);
  let customerId = "";

  // 1. Search existing customer by email or create a new one
  const search = await culqiRequest(
    env,
    `/customers?email=${encodeURIComponent(data.email)}&limit=1`,
  );
  if (search.ok && Array.isArray(search.data?.data) && search.data.data[0]?.id) {
    customerId = String(search.data.data[0].id);
  } else {
    const created = await culqiRequest(env, "/customers", {
      method: "POST",
      body: {
        first_name,
        last_name,
        email: data.email,
        address: "Av. Larco 492",
        address_city: "Trujillo",
        country_code: "PE",
        phone_number: "991405118",
      },
    });
    if (!created.ok || !created.data?.id) {
      fail(
        `Culqi: ${created.data?.user_message || created.data?.merchant_message || "No se pudo registrar el cliente en bóveda Culqi."}`,
        502,
      );
    }
    customerId = String(created.data.id);
  }

  // 2. Save tokenized card inside Culqi's PCI vault (returns crd_...)
  const cardRes = await culqiRequest(env, "/cards", {
    method: "POST",
    body: {
      customer_id: customerId,
      token_id: data.token_id,
      validate: true,
    },
  });
  if (!cardRes.ok || !cardRes.data?.id) {
    fail(
      `Culqi: ${cardRes.data?.user_message || cardRes.data?.merchant_message || "No se pudo guardar la tarjeta en la bóveda de Culqi."}`,
      502,
    );
  }

  const card = cardRes.data;
  const iin = card.source?.iin || {};
  const provider = normalizeCulqiBrand(iin.card_brand || card.source?.card_brand);
  const cardType = normalizeCulqiCardType(iin.card_type);
  const rawLast4 =
    card.source?.last_four ||
    String(card.source?.card_number || "").replace(/\D/g, "").slice(-4) ||
    "0000";
  const last4 = String(rawLast4).slice(-4);
  const issuerName = String(iin.issuer?.name || "").trim();
  const autoLabel =
    (data.label || "").trim() ||
    `${issuerName && issuerName.toLowerCase() !== provider.toLowerCase() ? `${issuerName} ` : ""}${provider} ${cardType} •••• ${last4}`.trim();

  return {
    type: "card",
    provider,
    card_type: cardType,
    label: autoLabel.slice(0, 80),
    holder: data.holder.slice(0, 100),
    last4,
    expiry: data.expiry || "09/29",
    is_default: Boolean(data.is_default),
    culqi_vault: true,
    culqi_customer_id: String(card.customer_id || customerId),
    culqi_card_id: String(card.id),
    culqi_issuer_name: issuerName,
    culqi_payer_email: data.email,
  };
}

export const CULQI_FIXED_CHARGE_CENTS = 500; // S/ 5.00 referencial siempre

export async function chargeCulqiSource(
  env,
  { source_id, email, description },
) {
  const chargeCents = CULQI_FIXED_CHARGE_CENTS;
  const res = await culqiRequest(env, "/charges", {
    method: "POST",
    body: {
      amount: chargeCents,
      currency_code: "PEN",
      email,
      source_id,
      description: String(description || "Pago a proveedor en Luciana").slice(
        0,
        80,
      ),
      capture: true,
    },
  });
  if (res.status === 200 && res.data?.action_code === "REVIEW") {
    fail(
      "Culqi solicitó autenticación 3DS para esta tarjeta. En pruebas usa una tarjeta sin reto 3DS (ej. Visa 4111 1111 1111 1111).",
      402,
    );
  }
  if (!res.ok || !res.data?.id) {
    fail(
      `Culqi: ${res.data?.user_message || res.data?.merchant_message || "No se pudo procesar el cobro en Culqi."}`,
      402,
    );
  }
  const rawCreation = Number(res.data.creation_date || Date.now());
  const creationMs =
    Number.isFinite(rawCreation) && rawCreation > 0
      ? rawCreation < 1e12
        ? rawCreation * 1000
        : rawCreation
      : Date.now();
  const iin = res.data.source?.iin || {};
  const last4 =
    res.data.source?.last_four ||
    String(res.data.source?.card_number || "").replace(/\D/g, "").slice(-4) ||
    "";
  const maskedCard =
    res.data.source?.card_number ||
    (last4 ? `•••• •••• •••• ${last4}` : "Tarjeta registrada");
  const chargeId = String(res.data.id);
  return {
    id: chargeId,
    reference_code: String(res.data.reference_code || chargeId),
    authorization_code: String(res.data.authorization_code || "Aprobado"),
    creation_date_iso: new Date(creationMs).toISOString(),
    amount_cents: Number(res.data.amount || chargeCents),
    currency_code: String(res.data.currency_code || "PEN"),
    email: String(res.data.email || email || "pagos@luciana.pe"),
    outcome_code: String(res.data.outcome?.code || "AUT0000"),
    outcome_type: String(res.data.outcome?.type || "venta_exitosa"),
    outcome_message:
      res.data.outcome?.merchant_message ||
      res.data.outcome?.user_message ||
      "La operación de venta ha sido autorizada exitosamente.",
    brand: normalizeCulqiBrand(iin.card_brand || res.data.source?.card_brand),
    card_type: normalizeCulqiCardType(iin.card_type),
    issuer_name: String(iin.issuer?.name || "").trim(),
    card_mask: maskedCard,
    last4,
    mode: chargeId.startsWith("chr_live_") ? "Producción" : "Integración",
  };
}

export async function removeCardFromCulqiVault(env, cardId) {
  if (!cardId || !env.CULQI_SECRET_KEY) return;
  try {
    await culqiRequest(env, `/cards/${encodeURIComponent(cardId)}`, {
      method: "DELETE",
    });
  } catch {
    // Non-fatal if already removed in Culqi
  }
}
