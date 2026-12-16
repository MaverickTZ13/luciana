import { useEffect, useMemo, useState } from "react";
import { Mail, FileText, Download, CheckCircle2, ExternalLink } from "lucide-react";
import { Modal, Field, FormError, Submit } from "../components/ui";
import { api, send, dateTime } from "../lib/api";
import type { Bill, EmailReportRecord } from "../types";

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
  const [selectedMonth, setSelectedMonth] = useState(month);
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
    setSelectedMonth(month);
  }, [month]);

  const monthOptions = useMemo(() => {
    const set = new Set<string>();
    const baseYear = /^\d{4}-\d{2}$/.test(month)
      ? Number(month.slice(0, 4))
      : new Date().getFullYear();
    for (let m = 1; m <= 12; m++) {
      set.add(`${baseYear}-${String(m).padStart(2, "0")}`);
    }
    if (/^\d{4}-\d{2}$/.test(month)) set.add(month);
    if (/^\d{4}-\d{2}$/.test(selectedMonth)) set.add(selectedMonth);
    for (const b of bills) {
      if (b.month && /^\d{4}-\d{2}$/.test(b.month)) {
        set.add(b.month);
      }
    }
    return [...set].sort((a, b) => b.localeCompare(a));
  }, [bills, month, selectedMonth]);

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
          <Field
            label="Mes del reporte mensual"
            hint="Elige el periodo que deseas incluir en el PDF (se actualizan los totales automáticamente)."
          >
            <select
              aria-label="Mes del reporte mensual"
              value={selectedMonth}
              onChange={(e) => {
                setSelectedMonth(e.target.value);
                setLastSent(null);
                setError("");
              }}
              disabled={busy || downloading}
            >
              {monthOptions.map((ym) => (
                <option key={ym} value={ym}>
                  {formatMonthLabel(ym)}
                </option>
              ))}
            </select>
          </Field>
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
