import { useEffect, useState } from "react";
import {
  CreditCard,
  Smartphone,
  Plus,
  Trash2,
  Star,
  Power,
} from "lucide-react";
import { Field, FormError, Submit } from "../components/ui";
import { api, send } from "../lib/api";
import type { PaymentMethodConfig } from "../types";

export function PaymentMethodsSettings({
  notify,
}: {
  notify: (message: string) => void;
}) {
  const [methods, setMethods] = useState<PaymentMethodConfig[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showForm, setShowForm] = useState(false);

  const [type, setType] = useState<"wallet" | "card">("wallet");
  const [provider, setProvider] = useState("Yape");
  const [cardType, setCardType] = useState<"Débito" | "Crédito">("Crédito");
  const [label, setLabel] = useState("");
  const [holder, setHolder] = useState("");
  const [phone, setPhone] = useState("");
  const [last4, setLast4] = useState("");
  const [expiry, setExpiry] = useState("");
  const [isDefault, setIsDefault] = useState(false);

  const load = async () => {
    try {
      const list = await api<PaymentMethodConfig[]>("/payment-methods");
      setMethods(list);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await send(
        "/payment-methods",
        type === "wallet"
          ? {
              type: "wallet",
              provider,
              label,
              holder,
              phone,
              is_default: isDefault,
            }
          : {
              type: "card",
              provider,
              card_type: cardType,
              label,
              holder,
              last4,
              expiry,
              is_default: isDefault,
            },
      );
      setLabel("");
      setHolder("");
      setPhone("");
      setLast4("");
      setExpiry("");
      setIsDefault(false);
      setShowForm(false);
      await load();
      notify("Medio de pago configurado para proveedores.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(m: PaymentMethodConfig) {
    setBusy(true);
    setError("");
    try {
      await send(`/payment-methods/${m.id}`, { active: !m.active }, "PATCH");
      await load();
      notify(m.active ? "Medio de pago desactivado." : "Medio de pago activado.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function setAsDefault(m: PaymentMethodConfig) {
    setBusy(true);
    setError("");
    try {
      await send(`/payment-methods/${m.id}`, { is_default: true }, "PATCH");
      await load();
      notify(`${m.label} marcado como medio predeterminado.`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function removeMethod(m: PaymentMethodConfig) {
    setBusy(true);
    setError("");
    try {
      await send(`/payment-methods/${m.id}`, {}, "DELETE");
      await load();
      notify("Medio de pago eliminado.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel settings-panel full-span">
      <div className="section-head">
        <div>
          <h2>
            <CreditCard size={20} /> Billeteras digitales y tarjetas (Proveedores)
          </h2>
          <p className="muted">
            Configura las billeteras digitales (Yape / Plin) o tarjetas habilitadas
            para pagar deudas de categoría <strong>Proveedores</strong> directo
            desde el sistema.
          </p>
        </div>
        <button
          type="button"
          className="button primary"
          onClick={() => setShowForm((v) => !v)}
        >
          <Plus size={16} />
          {showForm ? "Cancelar" : "Agregar medio"}
        </button>
      </div>

      <FormError message={error} />

      {showForm ? (
        <form onSubmit={handleCreate} className="pm-form">
          <div className="form-grid">
            <Field label="Tipo de medio">
              <select
                value={type}
                disabled={busy}
                onChange={(e) => {
                  const next = e.target.value as "wallet" | "card";
                  setType(next);
                  setProvider(next === "wallet" ? "Yape" : "Visa");
                }}
              >
                <option value="wallet">Billetera digital (Yape / Plin)</option>
                <option value="card">Tarjeta (Débito / Crédito)</option>
              </select>
            </Field>
            <Field label={type === "wallet" ? "Billetera" : "Marca de tarjeta"}>
              <select
                value={provider}
                disabled={busy}
                onChange={(e) => setProvider(e.target.value)}
              >
                {type === "wallet" ? (
                  <>
                    <option value="Yape">Yape</option>
                    <option value="Plin">Plin</option>
                  </>
                ) : (
                  <>
                    <option value="Visa">Visa</option>
                    <option value="Mastercard">Mastercard</option>
                    <option value="Amex">Amex</option>
                  </>
                )}
              </select>
            </Field>
          </div>

          <div className="form-grid">
            <Field label="Alias o etiqueta">
              <input
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder={
                  type === "wallet" ? "Ej. Yape Principal" : "Ej. Visa Corporativa"
                }
                minLength={2}
                maxLength={80}
                required
                disabled={busy}
              />
            </Field>
            <Field label="Titular">
              <input
                value={holder}
                onChange={(e) => setHolder(e.target.value)}
                placeholder="Nombre del titular o empresa"
                minLength={2}
                maxLength={100}
                required
                disabled={busy}
              />
            </Field>
          </div>

          {type === "wallet" ? (
            <Field
              label="Número de celular (9 dígitos)"
              hint="Se almacena enmascarado por seguridad (ej. 987 *** 321)."
            >
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="987654321"
                pattern="9[0-9]{8}"
                maxLength={9}
                required
                disabled={busy}
              />
            </Field>
          ) : (
            <div className="form-grid">
              <Field label="Tipo de tarjeta">
                <select
                  value={cardType}
                  disabled={busy}
                  onChange={(e) =>
                    setCardType(e.target.value as "Débito" | "Crédito")
                  }
                >
                  <option value="Crédito">Crédito</option>
                  <option value="Débito">Débito</option>
                </select>
              </Field>
              <Field label="Últimos 4 dígitos">
                <input
                  value={last4}
                  onChange={(e) => setLast4(e.target.value.replace(/\D/g, "").slice(0, 4))}
                  placeholder="4582"
                  pattern="[0-9]{4}"
                  maxLength={4}
                  required
                  disabled={busy}
                />
              </Field>
              <Field label="Vencimiento (MM/AA)">
                <input
                  value={expiry}
                  onChange={(e) => setExpiry(e.target.value)}
                  placeholder="09/29"
                  pattern="(0[1-9]|1[0-2])/[0-9]{2}"
                  maxLength={5}
                  required
                  disabled={busy}
                />
              </Field>
            </div>
          )}

          <label className="checkbox-line">
            <input
              type="checkbox"
              checked={isDefault}
              onChange={(e) => setIsDefault(e.target.checked)}
              disabled={busy}
            />
            Establecer como medio predeterminado para pagos a proveedores
          </label>

          <Submit busy={busy}>Guardar medio de pago</Submit>
        </form>
      ) : null}

      {loading ? (
        <p className="muted">Cargando medios configurados…</p>
      ) : methods.length ? (
        <div className="pm-list">
          {methods.map((m) => (
            <div
              key={m.id}
              className={`pm-card ${m.active ? "" : "inactive"} ${m.is_default ? "default" : ""}`}
            >
              <div className="pm-card-main">
                <span className="pm-icon">
                  {m.type === "wallet" ? (
                    <Smartphone size={20} />
                  ) : (
                    <CreditCard size={20} />
                  )}
                </span>
                <div>
                  <strong>
                    {m.label}{" "}
                    <span className="badge">{m.provider}</span>
                    {m.is_default ? (
                      <span className="badge green">Predeterminado</span>
                    ) : null}
                    {!m.active ? (
                      <span className="badge gray">Inactivo</span>
                    ) : null}
                  </strong>
                  <small>
                    {m.type === "wallet"
                      ? `Billetera digital · Celular ${m.phone_masked}`
                      : `Tarjeta ${m.card_type || ""} · •••• ${m.last4} · Vence ${m.expiry}`}{" "}
                    · Titular: {m.holder}
                  </small>
                </div>
              </div>
              <div className="pm-card-actions">
                {m.active && !m.is_default ? (
                  <button
                    type="button"
                    className="text-button"
                    disabled={busy}
                    onClick={() => void setAsDefault(m)}
                  >
                    <Star size={14} />
                    Predeterminar
                  </button>
                ) : null}
                <button
                  type="button"
                  className="text-button"
                  disabled={busy}
                  onClick={() => void toggleActive(m)}
                >
                  <Power size={14} />
                  {m.active ? "Desactivar" : "Activar"}
                </button>
                <button
                  type="button"
                  className="text-button danger-text"
                  disabled={busy}
                  onClick={() => void removeMethod(m)}
                >
                  <Trash2 size={14} />
                  Eliminar
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <p className="muted">
          No hay billeteras ni tarjetas configuradas todavía. Agrega una para
          habilitar pagos directos a proveedores.
        </p>
      )}
    </section>
  );
}
