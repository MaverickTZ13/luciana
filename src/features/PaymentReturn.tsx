import { useEffect, useState } from "react";
import {
  CheckCircle2,
  XCircle,
  Clock3,
  ArrowLeft,
  FileText,
} from "lucide-react";
import { Brand, FormError } from "../components/ui";
import { send, money } from "../lib/api";
import type { User } from "../types";

export type PaymentReturnKind = "exito" | "fallo" | "pendiente";

export function PaymentReturn({
  kind,
  user,
  onDone,
}: {
  kind: PaymentReturnKind;
  user: User | null;
  onDone: (billId?: number) => void;
}) {
  const params = new URLSearchParams(window.location.search);
  const paymentId = params.get("payment_id") || params.get("collection_id") || "";
  const statusParam = params.get("status") || params.get("collection_status") || "";
  const extRef = params.get("external_reference") || "";
  const refBillId = /^bill-(\d+)$/.test(extRef)
    ? Number(extRef.slice(5))
    : undefined;

  const [confirming, setConfirming] = useState(
    kind === "exito" && Boolean(paymentId) && Boolean(user),
  );
  const [confirmed, setConfirmed] = useState<{
    bill_id?: number | null;
    operation?: string;
    amount_cents?: number;
    method_label?: string;
  } | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (kind !== "exito" || !paymentId || !user) return;
    let active = true;
    setConfirming(true);
    setError("");
    void send<{
      ok: boolean;
      bill_id?: number | null;
      operation?: string;
      amount_cents?: number;
      method_label?: string;
    }>("/mercado-pago/confirmar", {
      payment_id: paymentId,
      bill_id: refBillId,
    })
      .then((res) => {
        if (active && res.ok) setConfirmed(res);
      })
      .catch((err) => {
        if (active) setError((err as Error).message);
      })
      .finally(() => {
        if (active) setConfirming(false);
      });
    return () => {
      active = false;
    };
  }, [kind, paymentId, refBillId, user]);

  const targetBillId = confirmed?.bill_id || refBillId;

  return (
    <div className="mp-return-page">
      <div className="panel mp-return-card">
        <Brand />
        <div className={`mp-return-icon ${kind}`}>
          {kind === "exito" ? (
            <CheckCircle2 size={44} />
          ) : kind === "fallo" ? (
            <XCircle size={44} />
          ) : (
            <Clock3 size={44} />
          )}
        </div>
        <h1>
          {kind === "exito"
            ? "¡Pago aprobado con Mercado Pago!"
            : kind === "fallo"
              ? "No se pudo completar el pago"
              : "Pago pendiente de confirmación"}
        </h1>
        <p className="muted">
          {kind === "exito"
            ? confirming
              ? "Verificando tu pago real con Mercado Pago y generando tu comprobante PDF…"
              : "Tu pago en soles (PEN) fue procesado correctamente a través de Mercado Pago Checkout Pro."
            : kind === "fallo"
              ? "El cargo fue rechazado o cancelado en Mercado Pago. Tu deuda sigue pendiente y puedes volver a intentarlo."
              : "Mercado Pago está procesando la acreditación de tu pago. Te avisaremos en cuanto quede confirmado."}
        </p>

        <dl className="mp-return-details">
          {paymentId ? (
            <div>
              <dt>ID de pago Mercado Pago</dt>
              <dd>
                <code>{paymentId}</code>
              </dd>
            </div>
          ) : null}
          {confirmed?.operation ? (
            <div>
              <dt>Operación registrada</dt>
              <dd>
                <code>{confirmed.operation}</code>
              </dd>
            </div>
          ) : null}
          {confirmed?.amount_cents ? (
            <div>
              <dt>Importe pagado</dt>
              <dd>{money(confirmed.amount_cents)}</dd>
            </div>
          ) : null}
          {statusParam ? (
            <div>
              <dt>Estado</dt>
              <dd>{statusParam}</dd>
            </div>
          ) : null}
        </dl>

        <FormError message={error} />

        <div className="mp-return-actions">
          {kind === "exito" && targetBillId ? (
            <button
              type="button"
              className="button primary"
              disabled={confirming}
              onClick={() => onDone(targetBillId)}
            >
              <FileText size={16} />
              Ver pago y voucher
            </button>
          ) : null}
          <button
            type="button"
            className={kind === "exito" && targetBillId ? "button" : "button primary"}
            disabled={confirming}
            onClick={() => onDone()}
          >
            <ArrowLeft size={16} />
            Volver a Luciana
          </button>
        </div>
      </div>
    </div>
  );
}
