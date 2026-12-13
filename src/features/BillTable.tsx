import { selectExpenses } from "../../shared/expenses.mjs";
import { useState } from "react";
import {
  Search,
  ChevronRight,
  ArrowRight,
  Download,
  Mail,
  SlidersHorizontal,
} from "lucide-react";
import { Badge, BillIcon, Empty, FormError } from "../components/ui";
import { money, shortDate, exportBills } from "../lib/api";
import { MonthlyReportEmailModal } from "./MonthlyReportEmailModal";
import type { Bill } from "../types";

export function BillTable({
  bills,
  allBills,
  month,
  today = "",
  userEmail = "",
  notify,
  onSelect,
  onSeeAll,
  compact = false,
}: {
  bills: Bill[];
  allBills?: Bill[];
  month: string;
  today?: string;
  userEmail?: string;
  notify?: (message: string) => void;
  onSelect: (id: number) => void;
  onSeeAll?: () => void;
  compact?: boolean;
}) {
  const [tab, setTab] = useState("month"),
    [query, setQuery] = useState(""),
    [includeFuture, setIncludeFuture] = useState(false),
    [completeFilter, setCompleteFilter] = useState<"all" | "paid" | "unpaid">("all"),
    [exporting, setExporting] = useState(false),
    [exportError, setExportError] = useState(""),
    [showEmailModal, setShowEmailModal] = useState(false),
    [category, setCategory] = useState("all");
  const available = allBills || bills;
  const tabs = [
    ["month", "Deudas del mes"],
    ["overdue", "Vencidos"],
    ["paid", "Reporte mensual (Pagadas)"],
    ["complete", "Todas por mes"],
  ];
  const scope = { month, category, query, includeFuture };
  const allMatching = available
    .filter(
      (b) =>
        (category === "all" || b.category === category) &&
        `${b.title} ${b.supplier} ${b.invoice_number || ""} ${b.month}`
          .toLocaleLowerCase()
          .includes(query.toLocaleLowerCase()),
    )
    .sort((a, b) => b.month.localeCompare(a.month) || a.due_date.localeCompare(b.due_date) || a.id - b.id);
  const completeFiltered = allMatching.filter((b) =>
    completeFilter === "paid"
      ? b.status === "Pagado"
      : completeFilter === "unpaid"
        ? b.status !== "Pagado"
        : true,
  );
  const groupedByMonth = (() => {
    const map = new Map<string, Bill[]>();
    for (const b of completeFiltered) {
      const list = map.get(b.month) || [];
      list.push(b);
      map.set(b.month, list);
    }
    return [...map.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  })();
  const filtered =
    tab === "complete"
      ? completeFiltered
      : (selectExpenses(available, { ...scope, tab }) as Bill[]);
  const visibleTotal = filtered.reduce(
    (sum, b) => sum + (b.amount_cents || 0),
    0,
  );
  const visiblePending = filtered.reduce(
    (sum, b) => sum + (b.remaining_cents || 0),
    0,
  );
  const prevUnpaidCount = filtered.filter((b) => b.month < month).length;

  const formatMonthHeading = (ym: string) => {
    const label = new Intl.DateTimeFormat("es-PE", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(ym + "-15T12:00:00Z"));
    return label.charAt(0).toUpperCase() + label.slice(1);
  };

  return (
    <section className="panel payments-panel">
      <div className="panel-title">
        <h2>
          {tab === "complete"
            ? "Historial completo por mes (pagadas y no pagadas)"
            : tab === "paid"
              ? `Reporte mensual · Pagadas (${month})`
              : tab === "overdue"
                ? "Deudas vencidas"
                : "Deudas pendientes"}
        </h2>
        {!compact ? (
          <div className="button-row report-export-actions">
            <button
              className="text-button"
              onClick={() => setShowEmailModal(true)}
            >
              <Mail size={15} />
              Enviar reporte PDF
            </button>
            <button
              className="text-button"
              disabled={exporting}
              onClick={async () => {
                setExporting(true);
                setExportError("");
                try {
                  const { downloadPaymentSummary } =
                    await import("../lib/payment-summary");
                  await downloadPaymentSummary(
                    available.filter((b) => b.month === month),
                    month,
                  );
                } catch (e) {
                  setExportError(
                    (e as Error).message || "No se pudo generar el PDF.",
                  );
                } finally {
                  setExporting(false);
                }
              }}
            >
              <Download size={15} />
              {exporting ? "Generando PDF…" : "Resumen PDF"}
            </button>
            <button
              className="text-button"
              onClick={() => exportBills(filtered, month)}
            >
              <Download size={15} />
              Exportar CSV
            </button>
          </div>
        ) : null}
      </div>
      <FormError message={exportError} />
      <div className="tabs" role="tablist" aria-label="Estado de pagos">
        {tabs.map(([id, label]) => {
          const count =
            id === "complete"
              ? allMatching.length
              : selectExpenses(available, { ...scope, tab: id }).length;
          return (
            <button
              key={id}
              role="tab"
              aria-selected={tab === id}
              className={tab === id ? "active" : ""}
              onClick={() => setTab(String(id))}
            >
              {label}
              <span>{count}</span>
            </button>
          );
        })}
      </div>
      <p className="expense-filter-hint">
        {tab === "complete"
          ? "Vista completa agrupada por mes: incluye todas las deudas pagadas y no pagadas de cada periodo."
          : tab === "month"
            ? includeFuture
              ? "Mostrando deudas no pagadas de meses anteriores, del mes actual y de próximos meses. Las deudas ya pagadas se consultan en la pestaña Reporte mensual (Pagadas) y en el PDF enviado al correo."
              : `Mostrando deudas no pagadas de ${month} más las deudas impagas de meses anteriores${prevUnpaidCount ? ` (${prevUnpaidCount} de meses anteriores)` : ""}. Las deudas ya pagadas no se muestran aquí por defecto; consulta el reporte mensual PDF.`
            : tab === "paid"
              ? `Vista previa del reporte mensual PDF de ${month}: deudas ya pagadas con acceso directo a sus datos de pago y voucher interactivo.`
              : "Deudas vencidas aún no pagadas del mes actual y de meses anteriores."}
      </p>
      {tab === "complete" ? (
        <div className="complete-status-pills" role="group" aria-label="Filtrar estado en vista completa">
          {(
            [
              ["all", `Todas (${allMatching.length})`],
              [
                "paid",
                `Pagadas (${allMatching.filter((b) => b.status === "Pagado").length})`,
              ],
              [
                "unpaid",
                `No pagadas (${allMatching.filter((b) => b.status !== "Pagado").length})`,
              ],
            ] as ["all" | "paid" | "unpaid", string][]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`chart-pill ${completeFilter === id ? "active" : ""}`}
              onClick={() => setCompleteFilter(id)}
            >
              {label}
            </button>
          ))}
        </div>
      ) : null}
      {tab === "paid" && !compact ? (
        <div className="paid-report-banner">
          <span>
            Estas deudas pagadas forman parte del{" "}
            <strong>reporte mensual PDF ({month})</strong>. Haz clic en
            cualquier fila para ver los datos del pago junto a su voucher.
          </span>
          <button
            type="button"
            className="button primary"
            onClick={() => setShowEmailModal(true)}
          >
            <Mail size={15} />
            Enviar reporte PDF al correo
          </button>
        </div>
      ) : null}
      {tab === "month" ? (
        <label className="checkbox-line upcoming-toggle">
          <input
            type="checkbox"
            checked={includeFuture}
            onChange={(e) => setIncludeFuture(e.target.checked)}
          />
          Incluir deudas de los próximos meses
        </label>
      ) : null}
      <div className="table-filters">
        <label className="search">
          <Search size={17} />
          <input
            aria-label="Buscar pago o proveedor"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar un pago o proveedor"
          />
        </label>
        <label className="category-filter">
          <SlidersHorizontal size={15} />
          <select
            aria-label="Filtrar por categoría"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="all">Todas las categorías</option>
            {[
              "Servicios",
              "Proveedores",
              "Impuestos",
              "Alquiler",
              "Préstamos",
              "Otros",
            ].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
      </div>
      {tab === "complete" ? (
        <div className="month-groups-list">
          {groupedByMonth.map(([groupMonth, groupBills]) => {
            const gTotal = groupBills.reduce((s, b) => s + (b.amount_cents || 0), 0);
            const gPaid = groupBills.reduce((s, b) => s + (b.paid_cents || 0), 0);
            const gPending = groupBills.reduce((s, b) => s + (b.remaining_cents || 0), 0);
            const gPaidCount = groupBills.filter((b) => b.status === "Pagado").length;
            const gUnpaidCount = groupBills.length - gPaidCount;
            return (
              <div className="month-group-card" key={groupMonth}>
                <div className="month-group-header">
                  <div>
                    <h3>{formatMonthHeading(groupMonth)}</h3>
                    <small className="muted">
                      {groupMonth} · {groupBills.length}{" "}
                      {groupBills.length === 1 ? "deuda" : "deudas"} (
                      <b>{gPaidCount} pagadas</b> · <b>{gUnpaidCount} no pagadas</b>)
                    </small>
                  </div>
                  <div className="month-group-totals">
                    <span>
                      Total: <strong>{money(gTotal)}</strong>
                    </span>
                    <span className="tone-green">
                      Pagado: <strong>{money(gPaid)}</strong>
                    </span>
                    <span className="tone-amber">
                      Pendiente: <strong>{money(gPending)}</strong>
                    </span>
                  </div>
                </div>
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Concepto</th>
                        <th>Vencimiento</th>
                        <th>Categoría</th>
                        <th className="number">Monto / pendiente</th>
                        <th>Estado</th>
                        <th>
                          <span className="sr-only">Detalle</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {groupBills.map((b) => (
                        <tr key={b.id}>
                          <td>
                            <button
                              className="concept-button"
                              onClick={() => onSelect(b.id)}
                            >
                              <BillIcon title={b.title} category={b.category} />
                              <span>
                                <strong>{b.title}</strong>
                                <small>{b.supplier}</small>
                              </span>
                            </button>
                          </td>
                          <td className={b.status === "Vencido" ? "overdue" : ""}>
                            {shortDate(b.due_date)}
                            {b.last_payment_date ? (
                              <small className="muted-block">
                                Pagado: {shortDate(b.last_payment_date)}
                              </small>
                            ) : null}
                          </td>
                          <td>{b.category}</td>
                          <td className="number">
                            {money(b.amount_cents)}
                            {b.remaining_cents ? (
                              <small>Pendiente {money(b.remaining_cents)}</small>
                            ) : null}
                          </td>
                          <td>
                            <Badge status={b.status} />
                          </td>
                          <td>
                            <button
                              className="text-button"
                              onClick={() => onSelect(b.id)}
                              aria-label={`Ver ${b.title}`}
                            >
                              {b.paid_cents > 0 ? "Ver pago y voucher" : "Ver / Pagar"}
                              <ChevronRight size={15} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Concepto</th>
              <th>{tab === "paid" ? "Fecha de pago" : "Vencimiento"}</th>
              {!compact ? <th>Categoría</th> : null}
              <th className="number">
                {compact ? "Monto" : tab === "paid" ? "Importe pagado" : "Monto / pendiente"}
              </th>
              <th>Estado</th>
              <th>
                <span className="sr-only">Detalle</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {(compact ? filtered.slice(0, 6) : filtered).map((b) => {
              const isPreviousMonth = b.month < month;
              const isDueToday = Boolean(today && b.due_date === today);
              return (
                <tr key={b.id} className={isDueToday ? "row-due-today" : ""}>
                  <td>
                    <button
                      className="concept-button"
                      onClick={() => onSelect(b.id)}
                    >
                      <BillIcon title={b.title} category={b.category} />
                      <span>
                        <strong>{b.title}</strong>
                        <small>
                          {b.supplier} · {b.month}
                        </small>
                        {b.invoice_number ? (
                          <small>Recibo {b.invoice_number}</small>
                        ) : null}
                      </span>
                    </button>
                  </td>
                  <td
                    className={
                      tab !== "paid" && (b.status === "Vencido" || isDueToday)
                        ? "overdue"
                        : tab !== "paid" && b.due_soon
                          ? "due-soon"
                          : ""
                    }
                  >
                    {tab === "paid"
                      ? b.last_payment_date
                        ? shortDate(b.last_payment_date)
                        : shortDate(b.due_date)
                      : shortDate(b.due_date)}
                    {tab !== "paid" && isDueToday ? (
                      <small className="due-today-tag">Vence hoy</small>
                    ) : null}
                  </td>
                  {!compact ? (
                    <td>
                      <span>{b.category}</span>
                      {b.category === "Proveedores" ? (
                        <small className="provider-direct-hint">
                          Pago directo disponible
                        </small>
                      ) : null}
                    </td>
                  ) : null}
                  <td className="number">
                    {money(b.amount_cents)}
                    {!compact && b.paid_cents > 0 ? (
                      <small>Pendiente {money(b.remaining_cents)}</small>
                    ) : null}
                  </td>
                  <td>
                    <Badge status={b.status} />
                    {isPreviousMonth ? (
                      <span className="badge amber">Mes anterior</span>
                    ) : null}
                    {isDueToday ? (
                      <span className="badge red">Vence hoy</span>
                    ) : null}
                    {!isDueToday && b.due_soon ? (
                      <span className="badge amber">Por vencer</span>
                    ) : null}
                    {b.simulated ? (
                      <small className="review-count">
                        Registro histórico de demostración
                      </small>
                    ) : null}
                    {!b.invoice_receipt_id && b.category !== "Proveedores" ? (
                      <small className="review-count">
                        Falta recibo original
                      </small>
                    ) : null}
                    {b.invoice_receipt_id && !b.invoice_number ? (
                      <small className="review-count">
                        Falta número del recibo
                      </small>
                    ) : null}
                    {b.observed_reviews ? (
                      <small className="review-count observed">
                        {b.observed_reviews} comprobante observado
                      </small>
                    ) : b.pending_reviews ? (
                      <small className="review-count">
                        {b.pending_reviews} por revisar
                      </small>
                    ) : null}
                  </td>
                  <td>
                    {tab === "paid" && !compact ? (
                      <button
                        className="text-button"
                        onClick={() => onSelect(b.id)}
                        aria-label={`Ver pago y voucher de ${b.title}`}
                      >
                        Ver pago y voucher
                        <ChevronRight size={15} />
                      </button>
                    ) : (
                      <button
                        className="icon-button"
                        onClick={() => onSelect(b.id)}
                        aria-label={`Ver ${b.title}`}
                      >
                        <ChevronRight size={17} />
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      )}
      {!filtered.length ? (
        <Empty
          text={
            tab === "complete"
              ? "No hay deudas registradas que coincidan con el filtro elegido."
              : tab === "month"
                ? "No tienes deudas pendientes en este mes ni de meses anteriores. Consulta las pagadas en la pestaña Reporte mensual (Pagadas)."
                : tab === "paid"
                  ? `Todavía no hay deudas pagadas en ${month}. Cambia de mes o paga una deuda para ver su voucher aquí.`
                  : "No hay deudas vencidas pendientes con los filtros seleccionados."
          }
        />
      ) : null}
      {compact ? (
        <button className="panel-link" onClick={onSeeAll}>
          Ver deudas del mes
          <ArrowRight size={15} />
        </button>
      ) : (
        <div className="table-footer">
          {tab === "complete" ? (
            <>
              {filtered.length}{" "}
              {filtered.length === 1 ? "deuda" : "deudas"} en{" "}
              {groupedByMonth.length}{" "}
              {groupedByMonth.length === 1 ? "mes" : "meses"} · Importe total{" "}
              {money(visibleTotal)} · Pendiente {money(visiblePending)}
            </>
          ) : tab === "paid" ? (
            <>
              {filtered.length}{" "}
              {filtered.length === 1 ? "deuda pagada" : "deudas pagadas"} en{" "}
              {month} · Montos expresados en soles (PEN). Total pagado{" "}
              {money(visibleTotal)}
            </>
          ) : (
            <>
              {filtered.length} {filtered.length === 1 ? "deuda" : "deudas"} sin
              pagar · Montos expresados en soles (PEN).{" "}
              {tab === "month" && includeFuture
                ? "Incluye meses anteriores, actual y próximos"
                : `Hasta ${month} (actual + arrastre impago)`}
              . Importe {money(visibleTotal)} · Falta pagar{" "}
              {money(visiblePending)}
            </>
          )}
        </div>
      )}
      {showEmailModal ? (
        <MonthlyReportEmailModal
          month={month}
          bills={available}
          defaultEmail={userEmail}
          onClose={() => setShowEmailModal(false)}
          notify={notify || (() => {})}
        />
      ) : null}
    </section>
  );
}
