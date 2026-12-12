import { Plus, Banknote, BellRing } from "lucide-react";
import { money } from "../lib/api";
import { BillTable } from "./BillTable";
import type { Dashboard, User } from "../types";

export function RoleOverview({
  data,
  user,
  onSelect,
  onNew,
  notify,
  onEnableDeviceNotifications,
}: {
  data: Dashboard;
  user: User;
  onSelect: (id: number) => void;
  onNew: () => void;
  notify?: (message: string) => void;
  onEnableDeviceNotifications?: () => void;
}) {
  const o = data.overview;
  const prevUnpaidCents = o.previous_unpaid_cents || 0;
  const prevUnpaidCount = o.previous_unpaid_count || 0;
  const dueTodayCount = data.due_today?.length || o.due_today_count || 0;
  const totalUnpaidCents = (o.pending_cents || 0) + prevUnpaidCents;
  const metrics = [
    ["Falta pagar (actual + arrastre)", money(totalUnpaidCents), "amber"],
    ["Arrastre meses anteriores", `${prevUnpaidCount} (${money(prevUnpaidCents)})`, "blue"],
    ["Vencen hoy", String(dueTodayCount), dueTodayCount ? "red" : "green"],
    ["Recibos vencidos", String(o.overdue_count + prevUnpaidCount), "red"],
  ];
  return (
    <>
      <div className="role-metrics monthly-metrics">
        {metrics.map(([label, value, tone]) => (
          <div key={label} className={`role-metric ${tone}`}>
            <span>{label}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
      {data.due_today?.length ? (
        <div className="due-today-banner" role="status">
          <BellRing size={20} />
          <div>
            <strong>
              {data.due_today.length === 1
                ? `1 deuda vence hoy (${data.today}): ${data.due_today[0].title}`
                : `${data.due_today.length} deudas vencen hoy (${data.today})`}
            </strong>
            <p>
              Puedes activar las notificaciones nativas del dispositivo para recibir
              esta alerta sin entrar al sistema.
            </p>
          </div>
          {onEnableDeviceNotifications ? (
            <button
              type="button"
              className="button outline-green"
              onClick={onEnableDeviceNotifications}
            >
              Notificar en dispositivo
            </button>
          ) : null}
        </div>
      ) : null}
      <div className="monthly-intro">
        <p>
          {user.role === "owner"
            ? "Supervisa las deudas pendientes del mes y de meses anteriores, paga a proveedores y revisa el reporte mensual PDF."
            : "Registra recibos, gestiona las deudas pendientes y adjunta vouchers o ejecuta pagos directos a proveedores."}
        </p>
        {user.role === "assistant" ? (
          <button className="button primary" onClick={onNew}>
            <Plus size={19} />
            Registrar recibo
          </button>
        ) : null}
      </div>
      <BillTable
        bills={data.bills}
        allBills={data.all_bills}
        month={data.month}
        today={data.today}
        userEmail={user.email}
        notify={notify}
        onSelect={onSelect}
      />
      <div className="expense-summary-line">
        <span>
          <b>{o.pending_count + prevUnpaidCount}</b> deudas sin pagar en vista
          actual ({prevUnpaidCount} de meses anteriores)
        </span>
        <span>
          <b>{o.paid_count}</b> pagadas este mes (visibles solo en reporte mensual
          PDF)
        </span>
      </div>
      {data.totals.undefined ? (
        <p className="amount-note">
          Hay {data.totals.undefined} importes por definir que todavía no se
          suman.
        </p>
      ) : null}
      <div className="cash-summary-inline">
        <Banknote size={22} />
        <p>
          <strong>
            Fondo para pagos ·{" "}
            {user.role === "owner"
              ? "Entregado al asistente"
              : "Recibido del gerente"}
            : {money(data.cash_summary.delivered)}
          </strong>
          <span>
            Utilizado {money(data.cash_summary.spent)} · Devuelto{" "}
            {money(data.cash_summary.returned)} · Por rendir{" "}
            {money(data.cash_summary.balance_cents)}
          </span>
          <small>
            Una entrega no es un gasto ni marca recibos como pagados. El importe
            por rendir incluye periodos anteriores.
          </small>
        </p>
      </div>
    </>
  );
}
