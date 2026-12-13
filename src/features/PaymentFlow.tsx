import { useState, useEffect } from "react";
import {
  CreditCard,
  Smartphone,
  CheckCircle2,
  Zap,
  ExternalLink,
} from "lucide-react";
import {
  Field,
  FormError,
  Submit,
  formData,
  useModalLock,
} from "../components/ui";
import { api, send, money, localToday } from "../lib/api";
import { receiptPayload } from "./Reviews";
import { VoucherPreview } from "../components/VoucherPreview";
import type { Bill, User, CashData, PaymentMethodConfig } from "../types";

export function DirectProviderPayment({
  bill,
  onChanged,
  notify,
}: {
  bill: Bill;
  onChanged: () => void;
  notify: (message: string) => void;
}) {
  const [methods, setMethods] = useState<PaymentMethodConfig[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [mpBusy, setMpBusy] = useState(false);
  const [mpRefAmount, setMpRefAmount] = useState<number>(2);
  const [mpStatus, setMpStatus] = useState<{
    configured: boolean;
    mode: string;
  } | null>(null);
  const [error, setError] = useState("");
  useModalLock(busy || mpBusy);

  useEffect(() => {
    let live = true;
    void Promise.all([
      api<PaymentMethodConfig[]>("/payment-methods"),
      api<{ configured: boolean; mode: string }>("/mercado-pago/status").catch(
        () => null,
      ),
    ])
      .then(([list, mp]) => {
        if (!live) return;
        const activeList = list.filter((m) => m.active);
        setMethods(activeList);
        const def = activeList.find((m) => m.is_default) || activeList[0];
        setSelectedId(def ? def.id : null);
        setMpStatus(mp);
      })
      .catch((e) => {
        if (live) setError((e as Error).message);
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, []);

  async function handleMercadoPagoCheckout() {
    setMpBusy(true);
    setError("");
    try {
      const res = await send<{
        ok: boolean;
        init_point: string;
        preference_id: string;
      }>("/crear-pago", {
        bill_id: bill.id,
        title: `Pago referencial · ${bill.title} (${bill.supplier})`,
        quantity: 1,
        unit_price: mpRefAmount,
      });
      if (!res.init_point) {
        throw new Error("Mercado Pago no devolvió el enlace de pago.");
      }
      window.location.href = res.init_point;
    } catch (err) {
      setError((err as Error).message);
      setMpBusy(false);
    }
  }

  async function handleDirectPay(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedId) {
      setError("Selecciona una billetera digital o tarjeta configurada.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await send<{
        ok: boolean;
        operation: string;
        method_label: string;
      }>(`/bills/${bill.id}/direct-pay`, {
        payment_method_id: selectedId,
        amount_cents: bill.remaining_cents,
      });
      onChanged();
      notify(
        `Pago directo ejecutado (${res.operation}) con ${res.method_label}. Se generó el comprobante PDF.`,
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="detail-section direct-pay-box">
      <div className="section-head">
        <h3>
          <Zap size={18} /> Pagar directo al proveedor desde el sistema
        </h3>
        <span className="badge green">Proveedores · PEN</span>
      </div>

      <div className="mp-checkout-box">
        <div className="mp-checkout-copy">
          <strong>
            <CreditCard size={16} /> Pagar con tarjeta / Yape vía Mercado Pago
            (Cobro referencial S/ {mpRefAmount.toFixed(2)})
          </strong>
          <small>
            Cobra un monto referencial mínimo en soles (PEN) que supera la
            comisión de Mercado Pago Perú para validar tu tarjeta/Yape y marcar
            como pagada la deuda de {money(bill.remaining_cents)}.
            {mpStatus
              ? mpStatus.configured
                ? ` · Conectado (${mpStatus.mode === "sandbox" ? "Modo prueba" : "Producción"})`
                : " · Configura MP_ACCESS_TOKEN para activar"
              : ""}
          </small>
        </div>
        <div className="chart-mode-pills" role="group" aria-label="Monto referencial Mercado Pago">
          {[2, 5].map((amt) => (
            <button
              key={amt}
              type="button"
              className={`chart-pill ${mpRefAmount === amt ? "active" : ""}`}
              disabled={mpBusy || busy}
              onClick={() => setMpRefAmount(amt)}
            >
              S/ {amt.toFixed(2)} {amt === 2 ? "(Mínimo)" : "(Tarjetas)"}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="button mp-pay-button"
          disabled={mpBusy || busy}
          onClick={() => void handleMercadoPagoCheckout()}
        >
          <CreditCard size={17} />
          {mpBusy
            ? "Conectando con Mercado Pago…"
            : `Pagar S/ ${mpRefAmount.toFixed(2)} referencial con Mercado Pago`}
          <ExternalLink size={15} />
        </button>
      </div>

      <p className="muted mp-or-divider">
        O paga con una billetera digital / tarjeta previamente configurada por el
        administrador:
      </p>

      {loading ? (
        <p className="muted">Cargando medios configurados…</p>
      ) : !methods.length ? (
        <div className="notice">
          <strong>Sin medios configurados</strong>
          <p>
            El administrador debe registrar al menos una billetera digital (Yape /
            Plin) o tarjeta en <b>Configuración → Billeteras digitales y tarjetas</b>.
          </p>
        </div>
      ) : (
        <form onSubmit={handleDirectPay} className="direct-pay-form">
          <div className="pm-selector-list" role="radiogroup" aria-label="Medios de pago configurados">
            {methods.map((m) => (
              <label
                key={m.id}
                className={`pm-selector-option ${selectedId === m.id ? "selected" : ""}`}
              >
                <input
                  type="radio"
                  name="payment_method_id"
                  value={m.id}
                  checked={selectedId === m.id}
                  onChange={() => setSelectedId(m.id)}
                  disabled={busy || mpBusy}
                />
                <span className="pm-icon">
                  {m.type === "wallet" ? (
                    <Smartphone size={18} />
                  ) : (
                    <CreditCard size={18} />
                  )}
                </span>
                <span>
                  <strong>
                    {m.label} ({m.provider})
                  </strong>
                  <small>
                    {m.type === "wallet"
                      ? `Billetera digital · ${m.phone_masked}`
                      : `Tarjeta ${m.card_type || ""} · •••• ${m.last4} · Vence ${m.expiry}`}
                  </small>
                </span>
                {selectedId === m.id ? <CheckCircle2 size={17} /> : null}
              </label>
            ))}
          </div>
          <div className="direct-pay-summary">
            <span>Importe a pagar ahora</span>
            <strong>{money(bill.remaining_cents)}</strong>
          </div>
          <FormError message={error} />
          <Submit busy={busy} disabled={!selectedId || mpBusy}>
            Pagar {money(bill.remaining_cents)} directo (billetera / tarjeta)
          </Submit>
        </form>
      )}
    </section>
  );
}
export function PaymentFlow({
  bill,
  user,
  onChanged,
  notify,
}: {
  bill: Bill;
  user: User;
  onChanged: () => void;
  notify: (message: string) => void;
}) {
  const [method, setMethod] = useState("Transferencia"),
    [funding, setFunding] = useState<"manager_funds" | "other_funds">(
      user.role === "assistant" ? "manager_funds" : "other_funds",
    ),
    [cash, setCash] = useState<CashData | null>(null),
    [holder, setHolder] = useState(""),
    [voucherFile, setVoucherFile] = useState<File | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  useModalLock(busy);
  useEffect(() => {
    if (funding !== "manager_funds") return;
    let live = true;
    setCash(null);
    void api<CashData>("/cash")
      .then((data) => {
        if (live) setCash(data);
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [funding]);
  const available =
    user.role === "assistant"
      ? cash?.balance_cents
      : cash?.people.find((p) => p.id === Number(holder))?.balance_cents;
  const insufficient =
    funding === "manager_funds" &&
    (available == null || available < (bill.remaining_cents || 0));
  return (
    <section className="detail-section payment-flow">
      <h3>Marcar como pagada adjuntando voucher</h3>
      <p className="muted">
        Adjunta el voucher o constancia del pago realizado para marcar esta deuda
        como pagada.
      </p>
      <form
        className="payment-record-form"
        onSubmit={async (e) => {
          const f = formData(e);
          setBusy(true);
          setError("");
          try {
            const receipt = await receiptPayload(f.get("receipt") as File);
            await send(`/bills/${bill.id}/payments`, {
              amount_cents: bill.remaining_cents,
              method,
              funding_source: funding,
              payment_date: f.get("payment_date"),
              operation: f.get("operation"),
              receipt,
              cash_holder_id:
                funding === "manager_funds"
                  ? user.role === "assistant"
                    ? user.id
                    : holder
                      ? Number(holder)
                      : null
                  : undefined,
            });
            onChanged();
            notify(
              funding === "manager_funds"
                ? `Pago registrado. Se descontaron ${money(bill.remaining_cents)} del fondo del asistente.`
                : "Pago registrado con otros fondos. No se descontó del fondo entregado.",
            );
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="form-grid">
          <Field label="Importe a registrar">
            <input type="text" readOnly value={money(bill.remaining_cents)} />
          </Field>
          <Field label="Fecha del pago realizado">
            <input
              type="date"
              name="payment_date"
              min="1900-01-01"
              max={localToday()}
              defaultValue={localToday()}
              required
            />
          </Field>
        </div>
        <Field label="Medio utilizado">
          <select
            value={method}
            disabled={busy}
            onChange={(e) => {
              setMethod(e.target.value);
              setError("");
            }}
          >
            {[
              "Transferencia",
              "Yape",
              "Plin",
              "Efectivo",
              "Ventanilla",
              "Otro",
            ].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </Field>
        <Field
          label="Origen del dinero"
          hint="Elige el fondo utilizado, independientemente de si pagaste en efectivo, por transferencia o billetera."
        >
          <select
            value={funding}
            disabled={busy}
            onChange={(e) => {
              setFunding(e.target.value as "manager_funds" | "other_funds");
              setError("");
            }}
          >
            <option value="manager_funds">
              Dinero entregado por el gerente
            </option>
            <option value="other_funds">
              Otros fondos · sin cargo al fondo del asistente
            </option>
          </select>
        </Field>
        {funding === "manager_funds" ? (
          <div className="notice">
            {user.role === "assistant" ? (
              <p>
                Fondo disponible:{" "}
                <strong>
                  {cash ? money(cash.balance_cents) : "Cargando…"}
                </strong>
                {insufficient
                  ? ". El fondo entregado no alcanza para este pago."
                  : ""}
              </p>
            ) : (
              <Field label="Asistente cuyo fondo se utilizó">
                <select
                  value={holder}
                  disabled={busy}
                  onChange={(e) => setHolder(e.target.value)}
                >
                  <option value="">Selecciona al asistente</option>
                  {cash?.people.map((p) => (
                    <option key={p.id} value={p.id}>
                      A cargo de {p.name} · {money(p.balance_cents)}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <small>
              Se descontará {money(bill.remaining_cents)} al guardar la
              constancia.
              {available != null && !insufficient
                ? ` Quedarán ${money(available - (bill.remaining_cents || 0))} por rendir.`
                : ""}
              {user.role === "owner" && insufficient
                ? " Selecciona un fondo con saldo suficiente."
                : ""}
            </small>
          </div>
        ) : (
          <p className="info-text">
            Este pago aparecerá en Control de efectivo con cargo S/ 0.00 al
            fondo del asistente.
          </p>
        )}
        <Field label="Número de operación o constancia">
          <input
            name="operation"
            minLength={3}
            maxLength={100}
            required
            placeholder="Identificador de la constancia del pago"
          />
        </Field>
        <Field label="Constancia / Voucher del pago" hint="PDF, JPG o PNG · hasta 5 MB (se previsualiza al instante)">
          <input
            name="receipt"
            type="file"
            accept="application/pdf,image/png,image/jpeg"
            required
            onChange={(e) => {
              setVoucherFile(e.currentTarget.files?.[0] || null);
            }}
          />
        </Field>
        {voucherFile ? (
          <div className="voucher-live-draft">
            <small className="muted">Vista previa en vivo del voucher seleccionado:</small>
            <VoucherPreview file={voucherFile} title="Vista previa del voucher" />
          </div>
        ) : null}
        <label className="checkbox-line">
          <input type="checkbox" required />
          Confirmo que el pago ya fue realizado y que esta constancia
          corresponde al recibo y al importe mostrado.
        </label>
        <FormError message={error} />
        <Submit busy={busy} disabled={insufficient}>
          Guardar registro del pago
        </Submit>
      </form>
    </section>
  );
}
