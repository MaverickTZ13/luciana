import {
  activeExpense,
  publicSupplier,
  recordMonth,
  recordedPayment,
} from "./expenses.mjs";
import { today, monthDate, status, remaining } from "./domain.mjs";
import { financialEntities } from "./financial-entities.mjs";
import { defaultPaymentMethods } from "./payment-methods.mjs";

export function seedState() {
  const selected = today().slice(0, 7);
  const suppliers = [
    [
      "Hidrandina",
      "Servicios",
      "https://servicios.distriluz.com.pe/OficinaVirtual/",
    ],
    ["Sedalib", "Servicios", "https://oficinavirtual.sedalib.com.pe/login"],
    ["Movistar", "Servicios", "https://www.movistar.com.pe/"],
    ["SATT", "Impuestos", "https://digital.satt.gob.pe/pagos/"],
    ["SUNAT", "Impuestos", "https://www.sunat.gob.pe/"],
    ["Inmobiliaria Los Pinos · Trujillo (ficticia)", "Alquiler", ""],
    ["Caja Trujillo", "Préstamos", "https://www.cajatrujillo.com.pe/"],
  ].map(([name, category, portal], i) => ({
    id: i + 1,
    name,
    category,
    portal,
    bank: "",
    account: "",
    reference: "Ejemplo ficticio · no usar para transferencias",
    channel: "external",
    payment_gateway: category === "Préstamos" || !portal ? "manual" : "portal",
    payment_url: category === "Préstamos" ? "" : portal,
    payment_methods:
      category === "Préstamos"
        ? ["Transferencia", "Ventanilla", "Otro"]
        : portal
          ? ["Portal de entidad", "Transferencia", "Ventanilla", "Otro"]
          : ["Transferencia", "Yape", "Plin", "Ventanilla", "Otro"],
  }));
  for (const name of financialEntities) {
    suppliers.push({
      id: suppliers.length + 1,
      name,
      category: "Préstamos",
      reference: "",
      receipt_format: "alphanumeric",
    });
  }
  const providerStartId = suppliers.length + 1;
  for (const [name, reference] of [
    ["Distribuidora Norte SAC", "RUC 20601234567 · Proveedor comercial"],
    ["Suministros Industriales Perú", "RUC 20609876543 · Insumos y repuestos"],
  ]) {
    suppliers.push({
      id: suppliers.length + 1,
      name,
      category: "Proveedores",
      reference,
      receipt_format: "alphanumeric",
    });
  }
  const definitions = [
    ["Luz", 1, null, 20],
    ["Agua", 2, null, 22],
    ["Internet", 3, 15000, 25],
    ["Impuesto predial", 4, 62000, 28],
    ["Declaración mensual", 5, null, 30],
    ["Alquiler oficina", 6, 180000, 5],
  ];
  const templates = definitions.map(
    ([title, supplier_id, amount_cents, day], i) => ({
      id: i + 1,
      title,
      supplier_id,
      amount_cents,
      day,
      active: 1,
    }),
  );
  const shiftMonth = (baseMonth, delta) => {
    const d = new Date(baseMonth + "-15T12:00:00Z");
    d.setUTCMonth(d.getUTCMonth() + delta);
    return d.toISOString().slice(0, 7);
  };
  const currentDate = today();
  const bills = templates.map((t) => ({
    id: t.id,
    title: t.title,
    supplier_id: t.supplier_id,
    amount_cents:
      t.id === 1
        ? 32000
        : t.id === 2
          ? 18000
          : t.id === 3
            ? null
            : t.amount_cents,
    paid_cents: 0,
    due_date: monthDate(selected, t.day),
    month: selected,
    template_id: t.id,
    approval: "approved",
    notes: "Dato ficticio para la demostración compartida.",
  }));
  const prev1 = shiftMonth(selected, -1);
  // Deuda de proveedor que vence HOY (pago directo a proveedor + notificación en dispositivo)
  bills.push({
    id: 7,
    title: "Insumos de empaque",
    supplier_id: providerStartId,
    amount_cents: 45000,
    paid_cents: 0,
    due_date: currentDate,
    month: selected,
    template_id: null,
    approval: "approved",
    notes: "Vence hoy. Disponible para pago directo a proveedor desde el sistema.",
  });
  // Deuda impaga de proveedor del mes anterior (arrastre automático en vista por defecto)
  bills.push({
    id: 8,
    title: "Pedido de mercadería mensual",
    supplier_id: providerStartId + 1,
    amount_cents: 82000,
    paid_cents: 0,
    due_date: monthDate(prev1, 22),
    month: prev1,
    template_id: null,
    approval: "approved",
    notes: "Deuda impaga del mes anterior pendiente de pago a proveedor.",
  });
  const paymentMethods = defaultPaymentMethods();
  return {
    suppliers,
    loans: [],
    cash_movements: [],
    finance_periods: {},
    templates,
    bills,
    payments: [],
    receipts: [],
    payment_methods: paymentMethods,
    email_reports: [],
    device_subscriptions: [],
    activity: [
      {
        id: 1,
        actor: "Sistema",
        action: "Espacio compartido preparado",
        detail: "Datos ficticios. Ningún pago real se ha realizado.",
        created_at: new Date().toISOString(),
      },
    ],
    settings: {},
    next: {
      suppliers: suppliers.length + 1,
      loans: 1,
      cash: 1,
      templates: 7,
      bills: bills.length + 1,
      payments: 1,
      receipts: 1,
      payment_methods: paymentMethods.length + 1,
      email_reports: 1,
      activity: 2,
    },
  };
}

export async function readState(db) {
  let row = await db
    .prepare("SELECT revision,payload FROM shared_state WHERE id=1")
    .first();
  if (!row) {
    await db
      .prepare(
        "INSERT OR IGNORE INTO shared_state(id,revision,payload) VALUES(1,0,?)",
      )
      .bind(JSON.stringify(seedState()))
      .run();
    row = await db
      .prepare("SELECT revision,payload FROM shared_state WHERE id=1")
      .first();
  }
  return { revision: row.revision, state: JSON.parse(row.payload) };
}

// D1 conditional writes prevent one visitor from overwriting another visitor's changes.
// Retried mutators are synchronous and must not perform external side effects.
export async function mutateState(db, mutate) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const { revision, state } = await readState(db);
    const result = mutate(state);
    const payload = JSON.stringify(state);
    if (new TextEncoder().encode(payload).length > 512000)
      throw Object.assign(
        new Error(
          "La demo alcanzó su capacidad. Comunícate con el responsable del proyecto.",
        ),
        { status: 409 },
      );
    const saved = await db
      .prepare(
        "UPDATE shared_state SET payload=?,revision=revision+1 WHERE id=1 AND revision=?",
      )
      .bind(payload, revision)
      .run();
    if (saved.meta.changes === 1) return result;
  }
  throw Object.assign(
    new Error("Otro participante está guardando cambios. Vuelve a intentarlo."),
    {
      status: 409,
    },
  );
}

export function decorate(state, bill) {
  const supplier = state.suppliers.find((s) => s.id === bill.supplier_id);
  return {
    ...publicSupplier(supplier),
    ...bill,
    supplier: supplier.name,

    approval: "approved",
    status: status(bill),
    simulated: state.payments.some(
      (p) => p.bill_id === bill.id && p.kind === "simulated",
    ),
    remaining_cents: remaining(bill),
    due_soon:
      status(bill) !== "Pagado" &&
      bill.due_date >= today() &&
      bill.due_date <=
        new Date(Date.parse(today() + "T12:00:00Z") + 3 * 86400000)
          .toISOString()
          .slice(0, 10),
    pending_attempt: null,
    last_payment_date:
      state.payments
        .filter((p) => p.bill_id === bill.id && p.kind !== "simulated")
        .map(
          (p) =>
            p.payment_date ||
            new Intl.DateTimeFormat("en-CA", {
              timeZone: "America/Lima",
              year: "numeric",
              month: "2-digit",
              day: "2-digit",
            }).format(new Date(p.created_at)),
        )
        .sort()
        .at(-1) || null,
    pending_reviews: state.payments.filter(
      (p) =>
        p.bill_id === bill.id &&
        (!p.review_status || p.review_status === "pending"),
    ).length,
    observed_reviews: state.payments.filter(
      (p) => p.bill_id === bill.id && p.review_status === "observed",
    ).length,
  };
}

export function addAudit(state, actor, action, detail) {
  state.activity.unshift({
    id: state.next.activity++,
    actor,
    action,
    detail,
    created_at: new Date().toISOString(),
  });
  state.activity = state.activity.slice(0, 500);
}

export function dashboard(state, selected, role) {
  const date = today();
  const dateAfter = (days) =>
    new Date(Date.parse(date + "T12:00:00Z") + days * 86400000)
      .toISOString()
      .slice(0, 10);
  const all = state.bills
    .filter((b) => activeExpense(state, b))
    .map((b) => decorate(state, b))
    .sort((a, b) => a.due_date.localeCompare(b.due_date) || a.id - b.id);
  const bills = all.filter((b) => b.month === selected);
  const previousUnpaid = all.filter(
    (b) => b.month < selected && b.status !== "Pagado",
  );
  const dueToday = all.filter(
    (b) => b.status !== "Pagado" && b.due_date === date,
  );
  const week = all.filter(
    (b) => b.due_date >= date && b.due_date <= dateAfter(6),
  );
  return {
    today: date,
    month: selected,
    all_bills: all,
    overview: {
      ...expenseOverview(state, selected, bills),
      previous_unpaid_count: previousUnpaid.length,
      previous_unpaid_cents: previousUnpaid.reduce(
        (n, b) => n + (b.remaining_cents || 0),
        0,
      ),
      due_today_count: dueToday.length,
    },
    bills,
    settings: { mode: "administrative" },
    totals: {
      total: bills.reduce((n, b) => n + (b.amount_cents || 0), 0),
      monthPaid: bills.reduce((n, b) => n + b.paid_cents, 0),
      pending: bills.reduce((s, b) => s + (b.remaining_cents || 0), 0),
      week: week.reduce((s, b) => s + (b.remaining_cents || 0), 0),
      paid: state.payments
        .filter((p) => recordedPayment(state, p) && recordMonth(p) === selected)
        .reduce((n, p) => n + p.amount_cents, 0),
      undefined: bills.filter((b) => b.amount_cents === null).length,
      weekUndefined: week.filter((b) => b.amount_cents === null).length,
    },
    upcoming: all.filter((b) => b.status !== "Pagado").slice(0, 4),
    due_today: dueToday,
    notifications: all.filter(
      (b) => b.status !== "Pagado" && b.due_date <= dateAfter(3),
    ),
    activity: state.activity.slice(0, 8),
  };
}

export function expenseOverview(state, selected, bills) {
  const recorded = state.payments.filter((p) => recordedPayment(state, p));
  const monthPaid = recorded
    .filter((p) => recordMonth(p) === selected)
    .reduce((n, p) => n + p.amount_cents, 0);
  const previous = new Date(selected + "-01T12:00:00Z");
  previous.setUTCMonth(previous.getUTCMonth() - 1);
  const prev = previous.toISOString().slice(0, 7);
  const prevPayments = recorded.filter((p) => recordMonth(p) === prev);
  const prevTotal = prevPayments.reduce((n, p) => n + p.amount_cents, 0);
  const previousExists =
    prevPayments.length > 0 ||
    state.bills.some((b) => b.month === prev && activeExpense(state, b));
  return {
    paid_cents: monthPaid,
    pending_cents: bills.reduce((n, b) => n + (b.remaining_cents || 0), 0),
    overdue_cents: bills
      .filter((b) => b.status === "Vencido")
      .reduce((n, b) => n + (b.remaining_cents || 0), 0),
    receipts: bills.length,
    paid_count: bills.filter((b) => b.status === "Pagado").length,
    pending_count: bills.filter((b) => b.status !== "Pagado").length,
    overdue_count: bills.filter((b) => b.status === "Vencido").length,
    previous_month: prev,
    previous_cents: previousExists ? prevTotal : null,
    change_cents: previousExists ? monthPaid - prevTotal : null,
  };
}
