import { useEffect, useId, useRef, useState } from "react";
import {
  CreditCard,
  Smartphone,
  Plus,
  Trash2,
  Star,
  Power,
  ShieldCheck,
  Lock,
  Sparkles,
} from "lucide-react";
import { Field, FormError, Submit } from "../components/ui";
import { api, send } from "../lib/api";
import { loadMercadoPagoSdk } from "../lib/mercadopago-sdk";
import type { PaymentMethodConfig } from "../types";

function detectCardBrand(digits: string): "Visa" | "Mastercard" | "Amex" | null {
  if (!digits) return null;
  if (digits.startsWith("4")) return "Visa";
  if (/^(5[1-5]|2[2-7])/.test(digits)) return "Mastercard";
  if (/^3[47]/.test(digits)) return "Amex";
  return null;
}

function formatExpiryInput(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 4);
  if (digits.length <= 2) return digits;
  return `${digits.slice(0, 2)}/${digits.slice(2)}`;
}

function maskPreviewPhone(raw: string): string {
  const d = raw.replace(/\D/g, "").slice(0, 9);
  if (!d) return "987 *** 321";
  if (d.length < 4) return d;
  if (d.length < 7) return `${d.slice(0, 3)} ***`;
  return `${d.slice(0, 3)} *** ${d.slice(-3)}`;
}

function brandClass(provider: string): string {
  const p = provider.toLowerCase();
  if (p.includes("visa")) return "brand-visa";
  if (p.includes("master")) return "brand-mastercard";
  if (p.includes("amex")) return "brand-amex";
  if (p.includes("yape")) return "brand-yape";
  if (p.includes("plin")) return "brand-plin";
  return "brand-visa";
}

type CardEntryMode = "mp_vault" | "manual";

export function PaymentMethodsSettings({
  notify,
  standalone = false,
}: {
  notify: (message: string) => void;
  standalone?: boolean;
}) {
  const vaultBrickId = `mp-vault-brick-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const [methods, setMethods] = useState<PaymentMethodConfig[]>([]);
  const [mpStatus, setMpStatus] = useState<{
    configured: boolean;
    publicKey?: string;
    inlineReady?: boolean;
    mode: string;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [brickLoading, setBrickLoading] = useState(false);
  const [brickVersion, setBrickVersion] = useState(0);
  const [error, setError] = useState("");
  const [showForm, setShowForm] = useState(standalone);
  const [filter, setFilter] = useState<"all" | "card" | "wallet">("all");

  const [type, setType] = useState<"wallet" | "card">("card");
  const [cardMode, setCardMode] = useState<CardEntryMode>("mp_vault");
  const [provider, setProvider] = useState("Visa");
  const [cardType, setCardType] = useState<"Débito" | "Crédito">("Débito");
  const [label, setLabel] = useState("");
  const [holder, setHolder] = useState("");
  const [phone, setPhone] = useState("");
  const [cardInput, setCardInput] = useState("");
  const [expiry, setExpiry] = useState("");
  const [isDefault, setIsDefault] = useState(true);

  const labelRef = useRef(label);
  labelRef.current = label;
  const isDefaultRef = useRef(isDefault);
  isDefaultRef.current = isDefault;
  const notifyRef = useRef(notify);
  notifyRef.current = notify;

  const cardDigits = cardInput.replace(/\D/g, "");
  const last4 = cardDigits.slice(-4);

  const load = async () => {
    try {
      const [list, mp] = await Promise.all([
        api<PaymentMethodConfig[]>("/payment-methods"),
        api<{
          configured: boolean;
          publicKey?: string;
          inlineReady?: boolean;
          mode: string;
        }>("/mercado-pago/status").catch(() => null),
      ]);
      setMethods(list);
      setMpStatus(mp);
      if (mp && !mp.inlineReady) {
        setCardMode("manual");
      }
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

  // Mount Mercado Pago Card Payment Brick for vaulting a real card (S/ 0.00 charge)
  useEffect(() => {
    if (
      !showForm ||
      type !== "card" ||
      cardMode !== "mp_vault" ||
      !mpStatus?.inlineReady ||
      !mpStatus.publicKey
    ) {
      return;
    }
    let cancelled = false;
    let controller: { unmount?: () => void } | null = null;
    setBrickLoading(true);
    setError("");

    void loadMercadoPagoSdk()
      .then(async (MercadoPago) => {
        if (cancelled) return;
        const container = document.getElementById(vaultBrickId);
        if (!container) return;
        container.innerHTML = "";
        const mp = new MercadoPago(mpStatus.publicKey!, { locale: "es-PE" });
        const bricks = mp.bricks();
        controller = await bricks.create("cardPayment", vaultBrickId, {
          initialization: {
            amount: 2,
            payer: {
              email: "pagos@luciana.pe",
            },
          },
          customization: {
            visual: {
              hideFormTitle: true,
              style: {
                theme: "default",
              },
              texts: {
                formSubmit: "Guardar tarjeta en Luciana (S/ 0.00 · Sin cobro)",
              },
            },
            paymentMethods: {
              maxInstallments: 1,
            },
          },
          callbacks: {
            onReady: () => {
              if (!cancelled) setBrickLoading(false);
            },
            onSubmit: async (cardFormData: Record<string, unknown>) => {
              setError("");
              setBusy(true);
              try {
                const payer = (cardFormData.payer || {}) as {
                  email?: string;
                  identification?: { type?: string; number?: string };
                };
                const saved = await send<PaymentMethodConfig>(
                  "/mercado-pago/cards",
                  {
                    token: cardFormData.token,
                    email: payer.email || "pagos@luciana.pe",
                    label: labelRef.current.trim(),
                    is_default: isDefaultRef.current,
                    payment_method_id: cardFormData.payment_method_id,
                    issuer_id: cardFormData.issuer_id,
                    identification: payer.identification,
                  },
                );
                setLabel("");
                await load();
                setBrickVersion((v) => v + 1);
                notifyRef.current(
                  `¡Tarjeta ${saved.label} vinculada en la bóveda! Ahora saldrá autocompletada al pagar proveedores.`,
                );
              } catch (err) {
                setError((err as Error).message);
                throw err;
              } finally {
                setBusy(false);
              }
            },
            onError: (err: { message?: string }) => {
              if (!cancelled) {
                setBrickLoading(false);
                if (err?.message) setError(`Mercado Pago: ${err.message}`);
              }
            },
          },
        });
      })
      .catch((err) => {
        if (!cancelled) {
          setBrickLoading(false);
          setError((err as Error).message);
        }
      });

    return () => {
      cancelled = true;
      try {
        controller?.unmount?.();
      } catch {
        // ignore unmount errors
      }
    };
  }, [
    showForm,
    type,
    cardMode,
    mpStatus?.inlineReady,
    mpStatus?.publicKey,
    vaultBrickId,
    brickVersion,
  ]);

  function switchType(next: "wallet" | "card") {
    setType(next);
    setProvider(next === "wallet" ? "Yape" : "Visa");
    setError("");
  }

  function handleCardNumberChange(value: string) {
    const digits = value.replace(/\D/g, "").slice(0, 16);
    const grouped = digits.replace(/(.{4})/g, "$1 ").trim();
    setCardInput(grouped);
    if (digits.length >= 6) {
      const detected = detectCardBrand(digits);
      if (detected) setProvider(detected);
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (type === "card" && last4.length !== 4) {
      setError(
        "Ingresa los últimos 4 dígitos (o el número completo) de la tarjeta.",
      );
      return;
    }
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
              phone: phone.replace(/\D/g, ""),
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
      setCardInput("");
      setExpiry("");
      setIsDefault(false);
      if (!standalone) setShowForm(false);
      await load();
      notify(
        type === "card"
          ? "Tarjeta agregada correctamente para pagos a proveedores."
          : "Billetera digital agregada correctamente para pagos a proveedores.",
      );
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
      notify(
        m.active ? "Medio de pago desactivado." : "Medio de pago activado.",
      );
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

  const activeCards = methods.filter((m) => m.type === "card" && m.active);
  const vaultedCards = activeCards.filter((m) => m.mp_vault && m.mp_card_id);
  const activeWallets = methods.filter((m) => m.type === "wallet" && m.active);
  const defaultMethod = methods.find((m) => m.is_default && m.active);
  const visibleMethods =
    filter === "all" ? methods : methods.filter((m) => m.type === filter);

  return (
    <div className={standalone ? "pm-standalone-wrap" : undefined}>
      {standalone ? (
        <section className="pm-kpi-grid" aria-label="Resumen de medios de pago">
          <div className="pm-kpi-card">
            <span className="pm-kpi-label">Tarjetas en bóveda MP</span>
            <strong>{vaultedCards.length}</strong>
            <small>
              Listas para autocompletarse al pagar ({activeCards.length} total)
            </small>
          </div>
          <div className="pm-kpi-card">
            <span className="pm-kpi-label">Billeteras activas</span>
            <strong>{activeWallets.length}</strong>
            <small>Yape y Plin de empresa</small>
          </div>
          <div className="pm-kpi-card">
            <span className="pm-kpi-label">Medio predeterminado</span>
            <strong className="pm-kpi-default">
              {defaultMethod ? defaultMethod.label : "Sin definir"}
            </strong>
            <small>
              {defaultMethod
                ? defaultMethod.type === "card"
                  ? `${defaultMethod.provider} ${defaultMethod.card_type || ""} · •••• ${defaultMethod.last4}`
                  : `${defaultMethod.provider} · ${defaultMethod.phone_masked}`
                : "Selecciona uno abajo"}
            </small>
          </div>
        </section>
      ) : null}

      <section className="panel settings-panel full-span">
        <div className="section-head">
          <div>
            <h2>
              <CreditCard size={20} />{" "}
              {standalone
                ? "Vincular tarjeta o billetera para pagos"
                : "Billeteras digitales y tarjetas (Proveedores)"}
            </h2>
            <p className="muted">
              Solo el <strong>Gerente</strong> puede agregar, activar o eliminar
              las tarjetas y billeteras digitales usadas para pagar deudas de{" "}
              <strong>Proveedores</strong> directo desde el sistema.
            </p>
          </div>
          <button
            type="button"
            className="button primary"
            onClick={() => setShowForm((v) => !v)}
          >
            <Plus size={16} />
            {showForm ? "Ocultar formulario" : "Agregar tarjeta o billetera"}
          </button>
        </div>

        <FormError message={error} />

        {showForm ? (
          <div className="pm-editor-layout">
            <div className="pm-form">
              <div
                className="pm-mode-switch"
                role="tablist"
                aria-label="Tipo de medio"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={type === "card"}
                  className={`pm-mode-btn ${type === "card" ? "active" : ""}`}
                  disabled={busy}
                  onClick={() => switchType("card")}
                >
                  <CreditCard size={16} />
                  Tarjeta (Débito / Crédito)
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={type === "wallet"}
                  className={`pm-mode-btn ${type === "wallet" ? "active" : ""}`}
                  disabled={busy}
                  onClick={() => switchType("wallet")}
                >
                  <Smartphone size={16} />
                  Billetera digital (Yape / Plin)
                </button>
              </div>

              {type === "card" && mpStatus?.inlineReady ? (
                <div className="pm-submode-row" role="tablist" aria-label="Modo de tarjeta">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={cardMode === "mp_vault"}
                    className={`pm-filter-btn ${cardMode === "mp_vault" ? "active" : ""}`}
                    onClick={() => {
                      setCardMode("mp_vault");
                      setError("");
                    }}
                  >
                    <Sparkles size={13} /> Bóveda Mercado Pago (se autocompleta al pagar)
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={cardMode === "manual"}
                    className={`pm-filter-btn ${cardMode === "manual" ? "active" : ""}`}
                    onClick={() => {
                      setCardMode("manual");
                      setError("");
                    }}
                  >
                    Registro manual rápido (solo últimos 4 dígitos)
                  </button>
                </div>
              ) : null}

              {type === "card" && cardMode === "mp_vault" && mpStatus?.inlineReady ? (
                <div className="pm-vault-box">
                  <div className="pm-vault-intro">
                    <Sparkles size={16} />
                    <div>
                      <strong>
                        Guarda tu tarjeta real 1 sola vez — sin ningún cobro (S/ 0.00)
                      </strong>
                      <p className="muted">
                        Mercado Pago la guarda en su bóveda PCI. Cuando pagues una
                        deuda de <strong>Proveedores</strong>, aparecerá{" "}
                        <strong>autocompletada dentro de Luciana</strong> (número,
                        fecha, titular, DNI y correo ya llenos) y solo pedirán los{" "}
                        <strong>3 dígitos del CVV</strong>. Usa un correo distinto
                        al de la cuenta vendedora.
                      </p>
                    </div>
                  </div>

                  <div className="form-grid">
                    <Field
                      label="Alias de la tarjeta (opcional)"
                      hint="Si lo dejas vacío, Luciana pondrá el banco y los últimos 4 dígitos."
                    >
                      <input
                        value={label}
                        onChange={(e) => setLabel(e.target.value)}
                        placeholder="Ej. BCP Visa Débito Gerencia"
                        maxLength={80}
                        disabled={busy}
                      />
                    </Field>
                    <div className="pm-vault-default-wrap">
                      <label className="checkbox-line">
                        <input
                          type="checkbox"
                          checked={isDefault}
                          onChange={(e) => setIsDefault(e.target.checked)}
                          disabled={busy}
                        />
                        Marcar como tarjeta predeterminada
                      </label>
                    </div>
                  </div>

                  {brickLoading ? (
                    <p className="muted">
                      Cargando formulario seguro de bóveda Mercado Pago…
                    </p>
                  ) : null}
                  <div
                    id={vaultBrickId}
                    className="mp-brick-container"
                  />
                </div>
              ) : (
                <form onSubmit={handleCreate}>
                  <div className="form-grid">
                    <Field
                      label={type === "wallet" ? "Billetera" : "Marca de tarjeta"}
                    >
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
                    {type === "card" ? (
                      <Field label="Tipo de tarjeta">
                        <select
                          value={cardType}
                          disabled={busy}
                          onChange={(e) =>
                            setCardType(e.target.value as "Débito" | "Crédito")
                          }
                        >
                          <option value="Débito">Débito</option>
                          <option value="Crédito">Crédito</option>
                        </select>
                      </Field>
                    ) : (
                      <Field
                        label="Número de celular (9 dígitos)"
                        hint="Se guarda enmascarado (ej. 987 *** 321)."
                      >
                        <input
                          value={phone}
                          onChange={(e) =>
                            setPhone(
                              e.target.value.replace(/\D/g, "").slice(0, 9),
                            )
                          }
                          placeholder="987654321"
                          pattern="9[0-9]{8}"
                          maxLength={9}
                          inputMode="numeric"
                          required
                          disabled={busy}
                        />
                      </Field>
                    )}
                  </div>

                  <div className="form-grid">
                    <Field label="Alias o nombre de la cuenta">
                      <input
                        value={label}
                        onChange={(e) => setLabel(e.target.value)}
                        placeholder={
                          type === "wallet"
                            ? "Ej. Yape Gerencia"
                            : "Ej. BCP Visa Débito Empresa"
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

                  {type === "card" ? (
                    <div className="form-grid">
                      <Field
                        label="Número de tarjeta o últimos 4 dígitos"
                        hint="Puedes ingresar los 16 dígitos o solo los últimos 4; solo se almacenan los últimos 4."
                      >
                        <input
                          value={cardInput}
                          onChange={(e) => handleCardNumberChange(e.target.value)}
                          placeholder="•••• •••• •••• 4582"
                          inputMode="numeric"
                          autoComplete="off"
                          required
                          disabled={busy}
                        />
                      </Field>
                      <Field label="Vencimiento (MM/AA)">
                        <input
                          value={expiry}
                          onChange={(e) =>
                            setExpiry(formatExpiryInput(e.target.value))
                          }
                          placeholder="09/29"
                          pattern="(0[1-9]|1[0-2])/[0-9]{2}"
                          maxLength={5}
                          inputMode="numeric"
                          required
                          disabled={busy}
                        />
                      </Field>
                    </div>
                  ) : null}

                  <div className="pm-security-note">
                    <Lock size={14} />
                    <span>
                      {type === "card"
                        ? "Este registro manual sirve para pagos internos sin pasarela. Si quieres que se autocomplete para cobrar de verdad con Mercado Pago, usa la pestaña 'Bóveda Mercado Pago'."
                        : "El número de billetera se guarda enmascarado para identificar el origen de cada pago a proveedores."}
                    </span>
                  </div>

                  <label className="checkbox-line">
                    <input
                      type="checkbox"
                      checked={isDefault}
                      onChange={(e) => setIsDefault(e.target.checked)}
                      disabled={busy}
                    />
                    Establecer como medio predeterminado para pagos a proveedores
                  </label>

                  <Submit busy={busy}>
                    {type === "card" ? "Guardar tarjeta" : "Guardar billetera"}
                  </Submit>
                </form>
              )}
            </div>

            <div className="pm-preview-col" aria-label="Vista previa del medio">
              <div className={`pm-visual-card ${brandClass(provider)}`}>
                <div className="pm-visual-top">
                  <span className="pm-visual-type">
                    {type === "card"
                      ? cardMode === "mp_vault" && mpStatus?.inlineReady
                        ? "Bóveda Mercado Pago · Autocompletada"
                        : `Tarjeta de ${cardType}`
                      : "Billetera digital"}
                  </span>
                  <strong className="pm-visual-brand">{provider}</strong>
                </div>
                <div className="pm-visual-chip-row">
                  {type === "card" ? (
                    <span className="pm-chip" aria-hidden="true" />
                  ) : (
                    <Smartphone size={24} className="pm-wallet-glyph" />
                  )}
                  {isDefault ? (
                    <span className="pm-visual-pill">Predeterminado</span>
                  ) : null}
                </div>
                <div className="pm-visual-number">
                  {type === "card"
                    ? `••••  ••••  ••••  ${last4.padEnd(4, "•")}`
                    : maskPreviewPhone(phone)}
                </div>
                <div className="pm-visual-bottom">
                  <div>
                    <small>TITULAR</small>
                    <strong>
                      {holder.trim() || label.trim() || "TITULAR DE EMPRESA"}
                    </strong>
                  </div>
                  {type === "card" ? (
                    <div className="pm-visual-exp">
                      <small>VENCE</small>
                      <strong>{expiry || "MM/AA"}</strong>
                    </div>
                  ) : (
                    <div className="pm-visual-exp">
                      <small>ALIAS</small>
                      <strong>{label.trim() || provider}</strong>
                    </div>
                  )}
                </div>
              </div>
              <p className="pm-preview-caption">
                <ShieldCheck size={14} />{" "}
                {type === "card" && cardMode === "mp_vault" && mpStatus?.inlineReady
                  ? "Al guardarla aquí, saldrá pre-seleccionada y autocompletada dentro de Luciana al pagar proveedores."
                  : "Vista previa de cómo aparecerá al pagar deudas de Proveedores."}
              </p>
            </div>
          </div>
        ) : null}

        <div className="pm-list-header">
          <h3>Medios registrados ({methods.length})</h3>
          <div
            className="pm-filter-row"
            role="tablist"
            aria-label="Filtrar medios"
          >
            {(
              [
                ["all", `Todos (${methods.length})`],
                [
                  "card",
                  `Tarjetas (${methods.filter((m) => m.type === "card").length})`,
                ],
                [
                  "wallet",
                  `Billeteras (${methods.filter((m) => m.type === "wallet").length})`,
                ],
              ] as const
            ).map(([key, text]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={filter === key}
                className={`pm-filter-btn ${filter === key ? "active" : ""}`}
                onClick={() => setFilter(key)}
              >
                {text}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <p className="muted">Cargando medios configurados…</p>
        ) : visibleMethods.length ? (
          <div className="pm-list">
            {visibleMethods.map((m) => (
              <div
                key={m.id}
                className={`pm-card ${m.active ? "" : "inactive"} ${m.is_default ? "default" : ""}`}
              >
                <div className="pm-card-main">
                  <span className={`pm-mini-badge ${brandClass(m.provider)}`}>
                    {m.type === "wallet" ? (
                      <Smartphone size={18} />
                    ) : (
                      <CreditCard size={18} />
                    )}
                    <small>{m.provider}</small>
                  </span>
                  <div>
                    <strong>
                      {m.label}{" "}
                      <span className="badge">
                        {m.type === "card"
                          ? `${m.provider} ${m.card_type || ""}`.trim()
                          : m.provider}
                      </span>
                      {m.mp_vault && m.mp_card_id ? (
                        <span className="badge green">
                          Bóveda MP · Autocompletada
                        </span>
                      ) : null}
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
                        : `•••• •••• •••• ${m.last4} · Vence ${m.expiry}${m.mp_issuer_name ? ` · ${m.mp_issuer_name}` : ""}`}{" "}
                      · Titular: {m.holder}
                      {m.mp_payer_email ? ` · ${m.mp_payer_email}` : ""}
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
            {filter === "card"
              ? "Todavía no hay tarjetas registradas. Usa el formulario superior para vincular una."
              : filter === "wallet"
                ? "Todavía no hay billeteras digitales registradas."
                : "No hay billeteras ni tarjetas configuradas todavía. Agrega una para habilitar pagos directos a proveedores."}
          </p>
        )}
      </section>
    </div>
  );
}
