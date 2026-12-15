import { z } from "zod";

const fail = (message, status = 400) => {
  throw Object.assign(new Error(message), { status });
};

export const paymentMethodInput = z
  .object({
    type: z.enum(["wallet", "card"]),
    provider: z.string().trim().min(2).max(40),
    label: z.string().trim().min(2).max(80),
    holder: z.string().trim().min(2).max(100),
    phone: z.string().trim().optional(),
    card_type: z.enum(["Débito", "Crédito"]).optional(),
    last4: z.string().trim().optional(),
    expiry: z.string().trim().optional(),
    is_default: z.boolean().optional().default(false),
  })
  .superRefine((x, ctx) => {
    if (x.type === "wallet") {
      if (!["Yape", "Plin"].includes(x.provider)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["provider"],
          message: "Selecciona una billetera digital válida (Yape o Plin).",
        });
      }
      const digits = (x.phone || "").replace(/\D/g, "");
      if (!/^9\d{8}$/.test(digits)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["phone"],
          message: "Ingresa un número de celular peruano de 9 dígitos que empiece con 9.",
        });
      }
    } else {
      if (!["Visa", "Mastercard", "Amex"].includes(x.provider)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["provider"],
          message: "Selecciona una marca de tarjeta válida (Visa, Mastercard o Amex).",
        });
      }
      if (!x.card_type) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["card_type"],
          message: "Indica si la tarjeta es de Débito o Crédito.",
        });
      }
      if (!/^\d{4}$/.test(x.last4 || "")) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["last4"],
          message: "Ingresa únicamente los últimos 4 dígitos de la tarjeta.",
        });
      }
      if (!/^(0[1-9]|1[0-2])\/\d{2}$/.test(x.expiry || "")) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["expiry"],
          message: "Ingresa el vencimiento en formato MM/AA (ejemplo: 08/28).",
        });
      }
    }
  });

export const paymentMethodPatchInput = z.object({
  active: z.boolean().optional(),
  is_default: z.boolean().optional(),
});

export function defaultPaymentMethods() {
  return [
    {
      id: 1,
      type: "wallet",
      provider: "Yape",
      label: "Yape Empresa",
      holder: "Luciana Administración SAC",
      phone_masked: "987 *** 321",
      last4: "4321",
      active: true,
      is_default: true,
      created_by: "Sistema",
      created_at: new Date().toISOString(),
    },
    {
      id: 2,
      type: "card",
      provider: "Visa",
      card_type: "Crédito",
      label: "Visa Corporativa",
      holder: "Luciana Administración SAC",
      last4: "4582",
      expiry: "09/29",
      active: true,
      is_default: false,
      created_by: "Sistema",
      created_at: new Date().toISOString(),
    },
  ];
}

export function ensurePaymentMethods(state) {
  if (!Array.isArray(state.payment_methods)) {
    state.payment_methods = defaultPaymentMethods();
  }
  state.next ||= {};
  if (!state.next.payment_methods) {
    const maxId = state.payment_methods.reduce((m, x) => Math.max(m, x.id || 0), 0);
    state.next.payment_methods = maxId + 1;
  }
  return state.payment_methods;
}

export function formatPaymentMethodLabel(m) {
  if (m.type === "wallet") {
    return `${m.provider} · ${m.label} (${m.phone_masked})`;
  }
  return `${m.provider} ${m.card_type || ""} · ${m.label} (•••• ${m.last4})`.replace(/\s+/g, " ");
}

export function listPaymentMethods(state, role) {
  const methods = ensurePaymentMethods(state);
  return (role === "owner" ? methods : methods.filter((m) => m.active))
    .slice()
    .sort((a, b) => Number(b.is_default) - Number(a.is_default) || a.id - b.id);
}

export function createPaymentMethod(state, rawInput, user, addAudit) {
  const data = paymentMethodInput.parse(rawInput);
  const methods = ensurePaymentMethods(state);
  if (methods.length >= 25) {
    fail("Se alcanzó el límite de 25 medios de pago configurados.", 409);
  }
  const makeDefault = data.is_default || !methods.some((m) => m.active && m.is_default);
  if (makeDefault) {
    for (const m of methods) m.is_default = false;
  }
  const id = state.next.payment_methods++;
  let entry;
  if (data.type === "wallet") {
    const digits = data.phone.replace(/\D/g, "");
    entry = {
      id,
      type: "wallet",
      provider: data.provider,
      label: data.label,
      holder: data.holder,
      phone_masked: `${digits.slice(0, 3)} *** ${digits.slice(-3)}`,
      last4: digits.slice(-4),
      active: true,
      is_default: makeDefault,
      created_by: user.name,
      created_at: new Date().toISOString(),
    };
  } else {
    entry = {
      id,
      type: "card",
      provider: data.provider,
      card_type: data.card_type,
      label: data.label,
      holder: data.holder,
      last4: data.last4,
      expiry: data.expiry,
      active: true,
      is_default: makeDefault,
      created_by: user.name,
      created_at: new Date().toISOString(),
    };
  }
  methods.push(entry);
  addAudit(state, user.name, "Medio de pago configurado", formatPaymentMethodLabel(entry));
  return entry;
}

export function saveVaultPaymentMethod(state, vaultCard, user, addAudit) {
  const methods = ensurePaymentMethods(state);
  if (methods.length >= 25) {
    fail("Se alcanzó el límite de 25 medios de pago configurados.", 409);
  }
  const existing = methods.find(
    (m) =>
      m.type === "card" &&
      ((vaultCard.mp_card_id && m.mp_card_id === vaultCard.mp_card_id) ||
        (vaultCard.culqi_card_id && m.culqi_card_id === vaultCard.culqi_card_id)),
  );
  const makeDefault =
    vaultCard.is_default || !methods.some((m) => m.active && m.is_default);
  if (makeDefault) {
    for (const m of methods) m.is_default = false;
  }
  if (existing) {
    Object.assign(existing, {
      ...vaultCard,
      active: true,
      is_default: makeDefault,
    });
    addAudit(
      state,
      user.name,
      "Tarjeta vinculada en bóveda Mercado Pago",
      formatPaymentMethodLabel(existing),
    );
    return existing;
  }
  const id = state.next.payment_methods++;
  const entry = {
    id,
    ...vaultCard,
    active: true,
    is_default: makeDefault,
    created_by: user.name,
    created_at: new Date().toISOString(),
  };
  methods.push(entry);
  addAudit(
    state,
    user.name,
    "Tarjeta vinculada en bóveda Mercado Pago",
    formatPaymentMethodLabel(entry),
  );
  return entry;
}

export function updatePaymentMethod(state, id, rawPatch, user, addAudit) {
  const patch = paymentMethodPatchInput.parse(rawPatch);
  const methods = ensurePaymentMethods(state);
  const target = methods.find((m) => m.id === id);
  if (!target) fail("Medio de pago no encontrado.", 404);
  if (patch.active !== undefined) {
    target.active = patch.active;
    if (!target.active) target.is_default = false;
  }
  if (patch.is_default) {
    if (!target.active) fail("Activa el medio de pago antes de marcarlo como predeterminado.", 409);
    for (const m of methods) m.is_default = m.id === id;
  }
  addAudit(
    state,
    user.name,
    "Medio de pago actualizado",
    `${formatPaymentMethodLabel(target)} · ${target.active ? "activo" : "inactivo"}`,
  );
  return target;
}

export function deletePaymentMethod(state, id, user, addAudit) {
  const methods = ensurePaymentMethods(state);
  const index = methods.findIndex((m) => m.id === id);
  if (index === -1) fail("Medio de pago no encontrado.", 404);
  const [removed] = methods.splice(index, 1);
  if (removed.is_default) {
    const nextDefault = methods.find((m) => m.active);
    if (nextDefault) nextDefault.is_default = true;
  }
  addAudit(state, user.name, "Medio de pago eliminado", formatPaymentMethodLabel(removed));
  return { ok: true, removed };
}
