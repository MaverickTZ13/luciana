import { useEffect, useMemo, useState } from "react";
import {
  Download,
  BarChart3,
  RefreshCw,
  ArrowLeft,
  ChevronRight,
  ChevronLeft,
  Mail,
  SlidersHorizontal,
} from "lucide-react";
import { Badge, BillIcon, Empty, FormError } from "../components/ui";
import { api, money, shortDate, exportBills } from "../lib/api";
import { MonthlyReportEmailModal } from "./MonthlyReportEmailModal";
import type { AnnualMonthEntry, AnnualReport, Dashboard, User } from "../types";

type ChartMode = "total" | "stacked" | "pending";

const monthLabelLong = (ym: string) => {
  const raw = new Intl.DateTimeFormat("es-PE", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(ym + "-15T12:00:00Z"));
  return raw.charAt(0).toUpperCase() + raw.slice(1);
};

const monthLabelShort = (ym: string) =>
  new Intl.DateTimeFormat("es-PE", {
    month: "short",
    timeZone: "UTC",
  })
    .format(new Date(ym + "-15T12:00:00Z"))
    .replace(".", "");

export function Reports({
  data,
  user,
  onSelect,
  notify,
}: {
  data: Dashboard;
  user: User;
  onSelect: (id: number) => void;
  notify: (message: string) => void;
}) {
  const [annual, setAnnual] = useState<AnnualReport | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [mode, setMode] = useState<ChartMode>("total");
  const [category, setCategory] = useState("all");
  const [hoveredMonth, setHoveredMonth] = useState<string | null>(null);
  const [drillMonth, setDrillMonth] = useState<string | null>(null);
  const [drillChartMode, setDrillChartMode] = useState<"debt" | "category">("category");
  const [drillCategoryFilter, setDrillCategoryFilter] = useState<string>("all");
  const [emailModalMonth, setEmailModalMonth] = useState<string | null>(null);
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  useEffect(() => {
    let active = true;
    setError("");
    void api<AnnualReport>(`/reports/annual?month=${data.month}`)
      .then((r) => {
        if (active) setAnnual(r);
      })
      .catch((e) => {
        if (active) setError((e as Error).message);
      });
    return () => {
      active = false;
    };
  }, [data, retry]);

  const visible = annual?.month === data.month ? annual : null;

  const series = useMemo(() => {
    if (!visible) return [];
    return visible.months.map((m) => {
      if (category === "all") {
        return {
          ...m,
          view_total: m.total_cents,
          view_paid: m.paid_cents,
          view_pending: m.pending_cents,
          view_overdue: m.overdue_cents,
          view_count: m.bill_count,
          view_bills: m.bills,
        };
      }
      const catStats = m.categories[category];
      const catBills = m.bills.filter((b) => b.category === category);
      return {
        ...m,
        view_total: catStats?.total_cents || 0,
        view_paid: catStats?.paid_cents || 0,
        view_pending: catStats?.pending_cents || 0,
        view_overdue: catStats?.overdue_cents || 0,
        view_count: catStats?.count || 0,
        view_bills: catBills,
      };
    });
  }, [visible, category]);

  if (error)
    return (
      <div className="panel workflow-panel">
        <FormError message={error} />
        <button className="button" onClick={() => setRetry((n) => n + 1)}>
          <RefreshCw size={16} />
          Reintentar
        </button>
      </div>
    );

  if (!visible)
    return (
      <p className="muted" role="status">
        Preparando gráfico anual de deudas…
      </p>
    );

  const yearTotals = series.reduce(
    (acc, m) => ({
      total: acc.total + m.view_total,
      paid: acc.paid + m.view_paid,
      pending: acc.pending + m.view_pending,
      count: acc.count + m.view_count,
    }),
    { total: 0, paid: 0, pending: 0, count: 0 },
  );

  const activeEntry = drillMonth
    ? series.find((m) => m.month === drillMonth) || null
    : null;
  const activeIdx = activeEntry
    ? series.findIndex((m) => m.month === activeEntry.month)
    : -1;

  const chartValue = (m: (typeof series)[number]) =>
    mode === "pending" ? m.view_pending : m.view_total;
  const maxVal = Math.max(...series.map(chartValue), 1);

  const focusedBar =
    series.find((m) => m.month === hoveredMonth) ||
    series[series.length - 1] ||
    null;

  async function handleDownloadMonthPdf(entry: AnnualMonthEntry) {
    setDownloadingPdf(true);
    try {
      const { downloadPaymentSummary } = await import("../lib/payment-summary");
      await downloadPaymentSummary(data.all_bills, entry.month);
    } catch (e) {
      notify((e as Error).message || "No se pudo descargar el PDF.");
    } finally {
      setDownloadingPdf(false);
    }
  }

  return (
    <div className="annual-reports-view">
      {activeEntry ? (
        /* NIVEL 2: DETALLE DE LAS DEUDAS DE UN MES DETERMINADO */
        <section className="panel workflow-panel drilldown-panel">
          <div className="drilldown-breadcrumb">
            <button
              type="button"
              className="button"
              onClick={() => setDrillMonth(null)}
            >
              <ArrowLeft size={16} />
              Volver al gráfico anual
            </button>
            <div className="breadcrumb-trail" aria-label="Nivel de navegación">
              <button
                type="button"
                className="text-button"
                onClick={() => setDrillMonth(null)}
              >
                Nivel 1 · Últimos 12 meses
              </button>
              <ChevronRight size={14} />
              <strong>Nivel 2 · {monthLabelLong(activeEntry.month)}</strong>
            </div>
            <div className="button-row">
              <button
                type="button"
                className="icon-button"
                aria-label="Mes anterior del año"
                disabled={activeIdx <= 0}
                onClick={() =>
                  activeIdx > 0 && setDrillMonth(series[activeIdx - 1].month)
                }
              >
                <ChevronLeft size={18} />
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label="Mes siguiente del año"
                disabled={activeIdx < 0 || activeIdx >= series.length - 1}
                onClick={() =>
                  activeIdx >= 0 &&
                  activeIdx < series.length - 1 &&
                  setDrillMonth(series[activeIdx + 1].month)
                }
              >
                <ChevronRight size={18} />
              </button>
            </div>
          </div>

          <div className="panel-title">
            <div>
              <h2>Detalle de deudas · {monthLabelLong(activeEntry.month)}</h2>
              <p className="muted">
                {category === "all"
                  ? "Todas las categorías registradas en este mes."
                  : `Filtrado por categoría: ${category}.`}
              </p>
            </div>
            <div className="button-row">
              <button
                type="button"
                className="button primary"
                onClick={() => setEmailModalMonth(activeEntry.month)}
              >
                <Mail size={15} />
                Enviar reporte PDF
              </button>
              <button
                type="button"
                className="button outline-green"
                disabled={downloadingPdf}
                onClick={() => void handleDownloadMonthPdf(activeEntry)}
              >
                <Download size={15} />
                {downloadingPdf ? "Generando…" : "Descargar PDF"}
              </button>
              <button
                type="button"
                className="button"
                onClick={() =>
                  exportBills(activeEntry.view_bills, activeEntry.month)
                }
              >
                <Download size={15} />
                CSV
              </button>
            </div>
          </div>

          <div className="role-metrics report-metrics">
            <div className="role-metric blue">
              <span>Total de deudas del mes</span>
              <strong>{money(activeEntry.view_total)}</strong>
              <small>{activeEntry.view_count} obligaciones</small>
            </div>
            <div className="role-metric green">
              <span>Pagado</span>
              <strong>{money(activeEntry.view_paid)}</strong>
              <small>
                {
                  activeEntry.view_bills.filter((b) => b.status === "Pagado")
                    .length
                }{" "}
                deudas liquidadas
              </small>
            </div>
            <div className="role-metric amber">
              <span>Pendiente por pagar</span>
              <strong>{money(activeEntry.view_pending)}</strong>
              <small>
                {
                  activeEntry.view_bills.filter((b) => b.status !== "Pagado")
                    .length
                }{" "}
                sin pagar
              </small>
            </div>
          </div>

          {activeEntry.view_bills.length ? (
            <>
              <MonthDetailCharts
                bills={activeEntry.view_bills}
                monthLabel={monthLabelLong(activeEntry.month)}
                chartMode={drillChartMode}
                onChangeMode={setDrillChartMode}
                selectedCategory={drillCategoryFilter}
                onSelectCategory={(cat) =>
                  setDrillCategoryFilter((prev) => (prev === cat ? "all" : cat))
                }
                onSelectBill={onSelect}
              />
              {drillCategoryFilter !== "all" ? (
                <div className="drill-filter-chip">
                  <span>
                    Tabla filtrada por categoría: <strong>{drillCategoryFilter}</strong>
                  </span>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => setDrillCategoryFilter("all")}
                  >
                    Ver todas las categorías
                  </button>
                </div>
              ) : null}
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Concepto</th>
                      <th>Categoría</th>
                      <th>Vencimiento</th>
                      <th className="number">Total</th>
                      <th className="number">Pagado</th>
                      <th className="number">Pendiente</th>
                      <th>Estado</th>
                      <th>
                        <span className="sr-only">Abrir</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeEntry.view_bills
                      .filter(
                        (b) =>
                          drillCategoryFilter === "all" ||
                          b.category === drillCategoryFilter,
                      )
                      .map((b) => (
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
                          <td>{b.category}</td>
                          <td>{shortDate(b.due_date)}</td>
                          <td className="number">{money(b.amount_cents)}</td>
                          <td className="number">{money(b.paid_cents)}</td>
                          <td className="number">{money(b.remaining_cents)}</td>
                          <td>
                            <Badge status={b.status} />
                          </td>
                          <td>
                            <button
                              className="text-button"
                              aria-label={`Ver detalle de ${b.title}`}
                              onClick={() => onSelect(b.id)}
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
            </>
          ) : (
            <Empty text="No se registraron deudas en este mes con el filtro seleccionado." />
          )}
        </section>
      ) : (
        /* NIVEL 1: GRÁFICO DINÁMICO DE LOS ÚLTIMOS 12 MESES */
        <>
          <div className="role-metrics report-metrics">
            <div className="role-metric blue">
              <span>Total deudas (últimos 12 meses)</span>
              <strong>{money(yearTotals.total)}</strong>
              <small>
                {visible.range.from} a {visible.range.to} · {yearTotals.count}{" "}
                deudas
              </small>
            </div>
            <div className="role-metric green">
              <span>Pagado en el año</span>
              <strong>{money(yearTotals.paid)}</strong>
              <small>Incluido en reportes mensuales PDF</small>
            </div>
            <div className="role-metric amber">
              <span>Saldo pendiente acumulado</span>
              <strong>{money(yearTotals.pending)}</strong>
              <small>Haz clic en cualquier mes para inspeccionar</small>
            </div>
          </div>

          <section className="panel workflow-panel annual-chart-panel">
            <div className="panel-title">
              <div>
                <h2>
                  <BarChart3 size={20} /> Deudas mensuales del último año (12
                  meses)
                </h2>
                <p className="muted">
                  Gráfico dinámico interactivo. Haz clic sobre cualquier mes para
                  ingresar al segundo nivel de navegación con el detalle de sus
                  deudas.
                </p>
              </div>
              <button
                type="button"
                className="button outline-green"
                onClick={() => setEmailModalMonth(data.month)}
              >
                <Mail size={15} />
                Enviar PDF de {data.month}
              </button>
            </div>

            <div className="chart-controls">
              <div className="chart-mode-pills" role="group" aria-label="Vista del gráfico">
                {(
                  [
                    ["total", "Total de deudas"],
                    ["stacked", "Pagado vs Pendiente"],
                    ["pending", "Solo pendientes"],
                  ] as [ChartMode, string][]
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    className={`chart-pill ${mode === id ? "active" : ""}`}
                    onClick={() => setMode(id)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <label className="category-filter">
                <SlidersHorizontal size={15} />
                <select
                  aria-label="Filtrar gráfico por categoría"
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
                  ].map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {focusedBar ? (
              <div className="chart-live-summary">
                <strong>{monthLabelLong(focusedBar.month)}</strong>
                <span>
                  Total: <b>{money(focusedBar.view_total)}</b>
                </span>
                <span>
                  Pagado: <b>{money(focusedBar.view_paid)}</b>
                </span>
                <span>
                  Pendiente: <b>{money(focusedBar.view_pending)}</b>
                </span>
                <span>
                  {focusedBar.view_count}{" "}
                  {focusedBar.view_count === 1 ? "deuda" : "deudas"}
                </span>
              </div>
            ) : null}

            <div
              className="annual-bar-chart"
              role="list"
              aria-label="Gráfico dinámico de deudas por mes del último año"
            >
              {series.map((m) => {
                const val = chartValue(m);
                const pct = val > 0 ? Math.max(4, Math.round((val / maxVal) * 100)) : 2;
                const paidPct =
                  m.view_total > 0
                    ? Math.round((m.view_paid / maxVal) * 100)
                    : 0;
                const pendingPct =
                  m.view_total > 0
                    ? Math.round((m.view_pending / maxVal) * 100)
                    : 0;
                const isSelected = hoveredMonth === m.month;
                return (
                  <button
                    key={m.month}
                    type="button"
                    role="listitem"
                    className={`annual-bar-col ${isSelected ? "highlighted" : ""} ${m.month === data.month ? "current" : ""}`}
                    onMouseEnter={() => setHoveredMonth(m.month)}
                    onFocus={() => setHoveredMonth(m.month)}
                    onClick={() => {
                      setDrillCategoryFilter("all");
                      setDrillMonth(m.month);
                    }}
                    aria-label={`${monthLabelLong(m.month)}: total ${money(m.view_total)}, pendiente ${money(m.view_pending)}. Haz clic para ver el detalle`}
                  >
                    <span className="annual-bar-amount">
                      {val > 0 ? `S/ ${Math.round(val / 100)}` : "S/ 0"}
                    </span>
                    <div className="annual-bar-track">
                      {mode === "stacked" ? (
                        <div className="annual-bar-stack">
                          {pendingPct > 0 ? (
                            <span
                              className="bar-segment pending"
                              style={{ height: `${Math.max(3, pendingPct)}%` }}
                            />
                          ) : null}
                          {paidPct > 0 ? (
                            <span
                              className="bar-segment paid"
                              style={{ height: `${Math.max(3, paidPct)}%` }}
                            />
                          ) : null}
                        </div>
                      ) : (
                        <span
                          className={`annual-bar-fill ${mode === "pending" ? "pending" : "total"}`}
                          style={{ height: `${pct}%` }}
                        />
                      )}
                    </div>
                    <strong className="annual-bar-label">
                      {monthLabelShort(m.month)}
                    </strong>
                    <small>{m.month.slice(0, 4)}</small>
                  </button>
                );
              })}
            </div>

            {mode === "stacked" ? (
              <div className="chart-legend">
                <span>
                  <i className="legend-dot paid" /> Pagado
                </span>
                <span>
                  <i className="legend-dot pending" /> Pendiente
                </span>
              </div>
            ) : null}
          </section>

          <section className="panel workflow-panel">
            <div className="panel-title">
              <h2>Resumen por mes (clic para ver detalle)</h2>
            </div>
            <div className="table-scroll">
              <table className="report-table">
                <thead>
                  <tr>
                    <th>Mes</th>
                    <th>Deudas</th>
                    <th className="number">Total deudas</th>
                    <th className="number">Pagado</th>
                    <th className="number">Pendiente</th>
                    <th>
                      <span className="sr-only">Detalle</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {series
                    .slice()
                    .reverse()
                    .map((m) => (
                      <tr key={m.month}>
                        <th scope="row">
                          <button
                            type="button"
                            className="text-button"
                            onClick={() => {
                      setDrillCategoryFilter("all");
                      setDrillMonth(m.month);
                    }}
                          >
                            {monthLabelLong(m.month)}
                          </button>
                        </th>
                        <td>{m.view_count}</td>
                        <td className="number">{money(m.view_total)}</td>
                        <td className="number">{money(m.view_paid)}</td>
                        <td className="number">{money(m.view_pending)}</td>
                        <td>
                          <button
                            type="button"
                            className="text-button"
                            onClick={() => {
                      setDrillCategoryFilter("all");
                      setDrillMonth(m.month);
                    }}
                          >
                            Ver detalle
                            <ChevronRight size={14} />
                          </button>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {emailModalMonth ? (
        <MonthlyReportEmailModal
          month={emailModalMonth}
          bills={data.all_bills}
          defaultEmail={user.email}
          onClose={() => setEmailModalMonth(null)}
          notify={notify}
        />
      ) : null}
    </div>
  );
}

function MonthDetailCharts({
  bills,
  monthLabel,
  chartMode,
  onChangeMode,
  selectedCategory,
  onSelectCategory,
  onSelectBill,
}: {
  bills: AnnualMonthEntry["bills"];
  monthLabel: string;
  chartMode: "debt" | "category";
  onChangeMode: (mode: "debt" | "category") => void;
  selectedCategory: string;
  onSelectCategory: (category: string) => void;
  onSelectBill: (id: number) => void;
}) {
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<"all" | "paid" | "unpaid">(
    "all",
  );

  const visibleBills = bills.filter((b) =>
    statusFilter === "paid"
      ? b.status === "Pagado"
      : statusFilter === "unpaid"
        ? b.status !== "Pagado"
        : true,
  );
  const sortedBills = [...visibleBills].sort(
    (a, b) => (b.amount_cents || 0) - (a.amount_cents || 0) || a.id - b.id,
  );
  const maxBill = Math.max(...sortedBills.map((b) => b.amount_cents || 0), 1);

  const byCategoryMap = new Map<
    string,
    { category: string; total: number; paid: number; pending: number; overdue: number; count: number }
  >();
  for (const b of visibleBills) {
    const key = b.category || "Otros";
    const entry = byCategoryMap.get(key) || {
      category: key,
      total: 0,
      paid: 0,
      pending: 0,
      overdue: 0,
      count: 0,
    };
    entry.total += b.amount_cents || 0;
    entry.paid += b.paid_cents || 0;
    const rem = b.remaining_cents || 0;
    if (b.status === "Vencido") entry.overdue += rem;
    else entry.pending += rem;
    entry.count += 1;
    byCategoryMap.set(key, entry);
  }
  const categoryRows = [...byCategoryMap.values()].sort((a, b) => b.total - a.total);
  const maxCat = Math.max(...categoryRows.map((c) => c.total), 1);

  const paidCount = bills.filter((b) => b.status === "Pagado").length;
  const unpaidCount = bills.length - paidCount;

  const focusedBill =
    chartMode === "debt"
      ? sortedBills.find((b) => `b-${b.id}` === hoveredKey) ||
        sortedBills[0] ||
        null
      : null;
  const focusedCat =
    chartMode === "category"
      ? categoryRows.find((c) => `c-${c.category}` === hoveredKey) ||
        categoryRows[0] ||
        null
      : null;

  return (
    <div className="month-detail-single-chart">
      <div className="month-chart-card">
        <div className="month-chart-head">
          <div>
            <h3>
              <BarChart3 size={18} /> Detalle de deudas · {monthLabel}
            </h3>
            <small className="muted">
              {chartMode === "debt"
                ? "Deudas pagadas y no pagadas del mes. Haz clic sobre cualquier barra para ver su detalle y voucher."
                : "Total por categoría (pagadas y no pagadas). Haz clic para filtrar la tabla inferior."}
            </small>
          </div>
          <div className="unified-chart-controls">
            <div className="chart-mode-pills" role="group" aria-label="Filtrar pagadas y no pagadas">
              <button
                type="button"
                className={`chart-pill ${statusFilter === "all" ? "active" : ""}`}
                onClick={() => setStatusFilter("all")}
              >
                Todas ({bills.length})
              </button>
              <button
                type="button"
                className={`chart-pill ${statusFilter === "paid" ? "active" : ""}`}
                onClick={() => setStatusFilter("paid")}
              >
                Pagadas ({paidCount})
              </button>
              <button
                type="button"
                className={`chart-pill ${statusFilter === "unpaid" ? "active" : ""}`}
                onClick={() => setStatusFilter("unpaid")}
              >
                No pagadas ({unpaidCount})
              </button>
            </div>
            <div className="chart-mode-pills" role="group" aria-label="Agrupación del gráfico mensual">
              <button
                type="button"
                className={`chart-pill ${chartMode === "category" ? "active" : ""}`}
                onClick={() => onChangeMode("category")}
              >
                Por categoría
              </button>
              <button
                type="button"
                className={`chart-pill ${chartMode === "debt" ? "active" : ""}`}
                onClick={() => onChangeMode("debt")}
              >
                Por deuda
              </button>
            </div>
          </div>
        </div>

        {focusedBill ? (
          <div className="chart-live-summary">
            <strong>
              {focusedBill.title} ({focusedBill.supplier})
            </strong>
            <span>
              Total: <b>{money(focusedBill.amount_cents)}</b>
            </span>
            <span>
              Pagado: <b>{money(focusedBill.paid_cents)}</b>
            </span>
            <span>
              Pendiente: <b>{money(focusedBill.remaining_cents)}</b>
            </span>
            <span>
              Estado: <b>{focusedBill.status}</b>
            </span>
          </div>
        ) : focusedCat ? (
          <div className="chart-live-summary">
            <strong>{focusedCat.category}</strong>
            <span>
              Total: <b>{money(focusedCat.total)}</b>
            </span>
            <span>
              Pagado: <b>{money(focusedCat.paid)}</b>
            </span>
            <span>
              Pendiente: <b>{money(focusedCat.pending + focusedCat.overdue)}</b>
            </span>
            <span>
              {focusedCat.count} {focusedCat.count === 1 ? "deuda" : "deudas"}
            </span>
          </div>
        ) : null}

        {visibleBills.length === 0 ? (
          <Empty text="No hay deudas en este filtro para el mes seleccionado." />
        ) : (
          <div className="detail-vbar-scroll">
            <div
              className="annual-bar-chart detail-vbar-chart"
              role="list"
              aria-label={`Gráfico de barras de deudas de ${monthLabel}`}
            >
              {chartMode === "debt"
                ? sortedBills.map((b) => {
                    const total = b.amount_cents || 0;
                    const paidH =
                      b.paid_cents > 0
                        ? Math.max(4, Math.round((b.paid_cents / maxBill) * 100))
                        : 0;
                    const remCents = b.remaining_cents || 0;
                    const remH =
                      remCents > 0
                        ? Math.max(4, Math.round((remCents / maxBill) * 100))
                        : 0;
                    const key = `b-${b.id}`;
                    const isSelected = hoveredKey === key;
                    return (
                      <button
                        key={b.id}
                        type="button"
                        role="listitem"
                        className={`annual-bar-col detail-vbar-col ${isSelected ? "highlighted" : ""}`}
                        onMouseEnter={() => setHoveredKey(key)}
                        onFocus={() => setHoveredKey(key)}
                        onClick={() => onSelectBill(b.id)}
                        aria-label={`${b.title} (${b.supplier}): total ${money(b.amount_cents)}, estado ${b.status}`}
                      >
                        <span className="annual-bar-amount">
                          {total > 0 ? `S/ ${Math.round(total / 100)}` : "S/ 0"}
                        </span>
                        <div className="annual-bar-track">
                          <div className="annual-bar-stack">
                            {remH > 0 ? (
                              <span
                                className={`bar-segment ${b.status === "Vencido" ? "overdue" : "pending"}`}
                                style={{ height: `${remH}%` }}
                              />
                            ) : null}
                            {paidH > 0 ? (
                              <span
                                className="bar-segment paid"
                                style={{ height: `${paidH}%` }}
                              />
                            ) : null}
                          </div>
                        </div>
                        <strong className="annual-bar-label detail-vbar-title" title={b.title}>
                          {b.title}
                        </strong>
                        <small className={`detail-vbar-status ${b.status === "Pagado" ? "paid" : b.status === "Vencido" ? "overdue" : "pending"}`}>
                          {b.status}
                        </small>
                      </button>
                    );
                  })
                : categoryRows.map((c) => {
                    const paidH =
                      c.paid > 0
                        ? Math.max(4, Math.round((c.paid / maxCat) * 100))
                        : 0;
                    const pendH =
                      c.pending > 0
                        ? Math.max(4, Math.round((c.pending / maxCat) * 100))
                        : 0;
                    const overH =
                      c.overdue > 0
                        ? Math.max(4, Math.round((c.overdue / maxCat) * 100))
                        : 0;
                    const key = `c-${c.category}`;
                    const active = selectedCategory === c.category;
                    return (
                      <button
                        key={c.category}
                        type="button"
                        role="listitem"
                        className={`annual-bar-col detail-vbar-col ${hoveredKey === key || active ? "highlighted" : ""}`}
                        onMouseEnter={() => setHoveredKey(key)}
                        onFocus={() => setHoveredKey(key)}
                        onClick={() => onSelectCategory(c.category)}
                        aria-label={`${c.category}: total ${money(c.total)}, pagado ${money(c.paid)}`}
                      >
                        <span className="annual-bar-amount">
                          {c.total > 0 ? `S/ ${Math.round(c.total / 100)}` : "S/ 0"}
                        </span>
                        <div className="annual-bar-track">
                          <div className="annual-bar-stack">
                            {overH > 0 ? (
                              <span
                                className="bar-segment overdue"
                                style={{ height: `${overH}%` }}
                              />
                            ) : null}
                            {pendH > 0 ? (
                              <span
                                className="bar-segment pending"
                                style={{ height: `${pendH}%` }}
                              />
                            ) : null}
                            {paidH > 0 ? (
                              <span
                                className="bar-segment paid"
                                style={{ height: `${paidH}%` }}
                              />
                            ) : null}
                          </div>
                        </div>
                        <strong className="annual-bar-label detail-vbar-title">
                          {c.category}
                        </strong>
                        <small>
                          {c.count} {c.count === 1 ? "deuda" : "deudas"}
                        </small>
                      </button>
                    );
                  })}
            </div>
          </div>
        )}

        <div className="chart-legend">
          <span>
            <i className="legend-dot paid" /> Pagado
          </span>
          <span>
            <i className="legend-dot pending" /> Pendiente
          </span>
          <span>
            <i className="legend-dot overdue" /> Vencido
          </span>
        </div>
      </div>
    </div>
  );
}
