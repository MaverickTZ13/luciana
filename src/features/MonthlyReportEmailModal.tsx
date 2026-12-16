import { useEffect, useMemo, useState } from "react";
import {
  Mail,
  FileText,
  Download,
  CheckCircle2,
  ExternalLink,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { Modal, Field, FormError, Submit } from "../components/ui";
import { api, send, dateTime } from "../lib/api";
import type { Bill, EmailReportRecord } from "../types";

const MONTH_NAMES = [
  ["01", "Enero"],
  ["02", "Febrero"],
  ["03", "Marzo"],
  ["04", "Abril"],
  ["05", "Mayo"],
  ["06", "Junio"],
  ["07", "Julio"],
  ["08", "Agosto"],
  ["09", "Septiembre"],
  ["10", "Octubre"],
  ["11", "Noviembre"],
  ["12", "Diciembre"],
] as const;

const formatMonthLabel = (ym: string) => {
  if (!/^\d{4}-\d{2}$/.test(ym)) return ym;
  const raw = new Intl.DateTimeFormat("es-PE", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${ym}-15T12:00:00Z`));
  return `${raw.charAt(0).toUpperCase() + raw.slice(1)} (${ym})`;
};

export function MonthlyReportEmailModal({
  month,
  bills,
  defaultEmail,
  onClose,
  notify,
}: {
  month: string;
  bills: Bill[];
  defaultEmail: string;
  onClose: () => void;
  notify: (message: string) => void;
}) {
  const initialYear = /^\d{4}-\d{2}$/.test(month)
    ? Number(month.slice(0, 4))
    : new Date().getFullYear();
  const initialMonthNum = /^\d{4}-\d{2}$/.test(month)
    ? month.slice(5, 7)
    : "01";
  const [selectedYear, setSelectedYear] = useState(initialYear);
  const [selectedMonthNum, setSelectedMonthNum] = useState(initialMonthNum);
  const [email, setEmail] = useState(defaultEmail || "");
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState("");
  const [lastSent, setLastSent] = useState<EmailReportRecord | null>(null);
  const [history, setHistory] = useState<EmailReportRecord[]>([]);
  const [providerStatus, setProviderStatus] = useState<{
    configured: boolean;
    provider: string;
    label: string;
    sender: string;
  } | null>(null);

  useEffect(() => {
    if (/^\d{4}-\d{2}$/.test(month)) {
      setSelectedYear(Number(month.slice(0, 4)));
      setSelectedMonthNum(month.slice(5, 7));
    }
  }, [month]);

  const yearOptions = useMemo(() => {
    let minYear = 2000;
    let maxYear = Math.max(2040, initialYear + 10);
    if (selectedYear < minYear) minYear = selectedYear;
    if (selectedYear > maxYear) maxYear = selectedYear;
    for (const b of bills) {
      if (b.month && /^\d{4}-\d{2}$/.test(b.month)) {
        const y = Number(b.month.slice(0, 4));
        if (y < minYear) minYear = y;
        if (y > maxYear) maxYear = y;
      }
    }
    const list: number[] = [];
    for (let y = maxYear; y >= minYear; y--) {
      list.push(y);
    }
    return list;
  }, [bills, initialYear, selectedYear]);

  const minSelectableYear = yearOptions[yearOptions.length - 1] ?? 2000;
  const maxSelectableYear = yearOptions[0] ?? 2040;
  const selectedMonth = `${selectedYear}-${selectedMonthNum}`;

  const reportBills = bills.filter(
    (b) =>
      b.month === selectedMonth ||
      (b.month < selectedMonth && b.status !== "Pagado"),
  );
  const paidCount = reportBills.filter((b) => b.status === "Pagado").length;
  const prevUnpaidCount = reportBills.filter(
    (b) => b.month < selectedMonth && b.status !== "Pagado",
  ).length;
  const unpaidMonthCount = reportBills.length - paidCount - prevUnpaidCount;

  useEffect(() => {
    let active = true;
    void Promise.all([
      api<EmailReportRecord[]>("/reports/emails").catch(() => []),
      api<{
        configured: boolean;
        provider: string;
        label: string;
        sender: string;
      }>("/reports/email-status").catch(() => null),
    ]).then(([rows, st]) => {
      if (!active) return;
      setHistory(rows);
      setProviderStatus(st);
    });
    return () => {
      active = false;
    };
  }, []);

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await send<{ ok: boolean; report: EmailReportRecord }>(
        "/reports/send-email",
        { month: selectedMonth, email: email.trim() },
      );
      setLastSent(res.report);
      setHistory((prev) => [res.report, ...prev.filter((x) => x.id !== res.report.id)]);
      notify(
        `Reporte mensual PDF (${selectedMonth}) enviado a ${res.report.email}.`,
      );
    } catch (err) {
      setError((err as Error).message || "No se pudo enviar el reporte PDF.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDownload() {
    setDownloading(true);
    setError("");
    try {
      const { downloadPaymentSummary } = await import("../lib/payment-summary");
      await downloadPaymentSummary(reportBills, selectedMonth);
    } catch (err) {
      setError((err as Error).message || "No se pudo descargar el PDF.");
    } finally {
      setDownloading(false);
    }
  }

  return (
    <Modal
      title={`Reporte mensual PDF · ${selectedMonth}`}
      onClose={onClose}
      busy={busy || downloading}
      wide
    >
      <div className="form-body">
        <div className="notice">
          <strong>Incluye pagadas y no pagadas del mes + vencidas de otros meses</strong>
          <p>
            Este reporte PDF correspondiente a{" "}
            <strong>{formatMonthLabel(selectedMonth)}</strong> incluye:{" "}
            <b>{paidCount}</b> pagadas del mes, <b>{unpaidMonthCount}</b> no
            pagadas del mes y <b>{prevUnpaidCount}</b> vencidas/sin pagar de
            meses anteriores ({reportBills.length} obligaciones en total).
          </p>
          {providerStatus ? (
            <small>
              Servicio de correo:{" "}
              <strong>
                {providerStatus.configured
                  ? `${providerStatus.label} activa (${providerStatus.sender || "remitente configurado"})`
                  : providerStatus.label}
              </strong>
            </small>
          ) : null}
        </div>

        <form onSubmit={handleSend} className="email-report-form">
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "minmax(0, 1.3fr) minmax(0, 1fr)",
              gap: 12,
            }}
          >
            <Field
              label="Mes del reporte"
              hint="Elige el mes del periodo."
            >
              <select
                aria-label="Mes del reporte mensual"
                value={selectedMonthNum}
                onChange={(e) => {
                  setSelectedMonthNum(e.target.value);
                  setLastSent(null);
                  setError("");
                }}
                disabled={busy || downloading}
              >
                {MONTH_NAMES.map(([num, name]) => (
                  <option key={num} value={num}>
                    {name}
                  </option>
                ))}
              </select>
            </Field>
            <Field
              label="Año del reporte"
              hint="Usa las flechas o desplaza la lista para elegir el año."
            >
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "38px minmax(0, 1fr) 38px",
                  gap: 6,
                  alignItems: "center",
                }}
              >
                <button
                  type="button"
                  className="button outline-green"
                  aria-label="Año anterior"
                  disabled={
                    busy || downloading || selectedYear <= minSelectableYear
                  }
                  onClick={() => {
                    setSelectedYear((y) => Math.max(minSelectableYear, y - 1));
                    setLastSent(null);
                    setError("");
                  }}
                  style={{
                    padding: 0,
                    height: 42,
                    justifyContent: "center",
                  }}
                >
                  <ChevronLeft size={16} />
                </button>
                <select
                  aria-label="Año del reporte mensual"
                  value={String(selectedYear)}
                  onChange={(e) => {
                    setSelectedYear(Number(e.target.value));
                    setLastSent(null);
                    setError("");
                  }}
                  disabled={busy || downloading}
                  style={{ textAlign: "center", fontWeight: 600 }}
                >
                  {yearOptions.map((y) => (
                    <option key={y} value={String(y)}>
                      {y}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="button outline-green"
                  aria-label="Año siguiente"
                  disabled={
                    busy || downloading || selectedYear >= maxSelectableYear
                  }
                  onClick={() => {
                    setSelectedYear((y) => Math.min(maxSelectableYear, y + 1));
                    setLastSent(null);
                    setError("");
                  }}
                  style={{
                    padding: 0,
                    height: 42,
                    justifyContent: "center",
                  }}
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            </Field>
          </div>
          <Field
            label="Correo destinatario para el reporte mensual en PDF"
            hint="Se adjunta automáticamente el archivo PDF generado del periodo seleccionado."
          >
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="gerente@empresa.pe"
              required
              disabled={busy}
            />
          </Field>
          <FormError message={error} />
          <div className="form-actions">
            <button
              type="button"
              className="button outline-green"
              disabled={downloading || busy}
              onClick={() => void handleDownload()}
            >
              <Download size={16} />
              {downloading
                ? "Generando PDF…"
                : `Descargar PDF (${selectedMonth})`}
            </button>
            <Submit busy={busy}>
              <Mail size={16} />
              Enviar reporte PDF ({selectedMonth})
            </Submit>
          </div>
        </form>

        {lastSent ? (
          <div className="direct-success-box" role="status">
            <CheckCircle2 size={20} />
            <div>
              <strong>{lastSent.status}</strong>
              <p>
                Destinatario: <b>{lastSent.email}</b> · Archivo:{" "}
                <code>{lastSent.filename}</code> ({lastSent.paid_count} pagadas,{" "}
                {lastSent.unpaid_count} pendientes)
              </p>
              <a
                className="text-button"
                href={`/api/receipts/${lastSent.receipt_id}`}
                target="_blank"
                rel="noreferrer"
              >
                <ExternalLink size={14} />
                Abrir PDF enviado
              </a>
            </div>
          </div>
        ) : null}

        {history.length ? (
          <section className="detail-section">
            <h3>Reportes PDF enviados recientemente</h3>
            <div className="email-history-list">
              {history.slice(0, 6).map((item) => (
                <div className="email-history-row" key={item.id}>
                  <div>
                    <strong>
                      <FileText size={14} /> Periodo {item.month} → {item.email}
                    </strong>
                    <small>
                      {item.status} · {item.paid_count} pagadas / {item.unpaid_count}{" "}
                      pendientes · {dateTime(item.sent_at)}
                    </small>
                  </div>
                  <a
                    className="text-button"
                    href={`/api/receipts/${item.receipt_id}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Ver PDF
                    <ExternalLink size={13} />
                  </a>
                </div>
              ))}
            </div>
          </section>
        ) : null}
      </div>
    </Modal>
  );
}
