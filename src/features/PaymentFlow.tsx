import { useState, useEffect, useId, useRef } from "react";
import {
  CreditCard,
  Smartphone,
  CheckCircle2,
  Zap,
  ExternalLink,
  ShieldCheck,
  Sparkles,
  Lock,
} from "lucide-react";
import {
  Field,
  FormError,
  Submit,
  formData,
  useModalLock,
} from "../components/ui";
import { api, send, money, localToday } from "../lib/api";
import {
  loadMercadoPagoSdk,
  loadMercadoPagoDeviceSecurity,
  getMercadoPagoDeviceId,
  type MercadoPagoInstance,
} from "../lib/mercadopago-sdk";
import { createCulqiCardToken, type CulqiStatus } from "../lib/culqi-sdk";
import { receiptPayload } from "./Reviews";
import { VoucherPreview } from "../components/VoucherPreview";
import type { Bill, User, CashData, PaymentMethodConfig } from "../types";

type InlinePayTab = "yape" | "card" | "saved";

export function DirectProviderPayment({
  bill,
  onChanged,
  notify,
}: {
  bill: Bill;
  onChanged: () => void;
  notify: (message: string) => void;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const brickContainerId = `mp-card-brick-${uid}`;
  const securityFieldId = `mp-saved-cvv-${uid}`;
  const mpVaultRef = useRef<MercadoPagoInstance | null>(null);
  const [methods, setMethods] = useState<PaymentMethodConfig[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [selectedVaultCardId, setSelectedVaultCardId] = useState<number | null>(
    null,
  );
  const [useNewCardBrick, setUseNewCardBrick] = useState(false);
  const [cvvNotice, setCvvNotice] = useState("");
  const [cvvReady, setCvvReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [mpBusy, setMpBusy] = useState(false);
  const [mpRefAmount, setMpRefAmount] = useState<number>(2);
  const [payTab, setPayTab] = useState<InlinePayTab>("card");
  const [yapePhone, setYapePhone] = useState(() => {
    try {
      return window.localStorage.getItem("luciana:yape-phone") || "";
    } catch {
      return "";
    }
  });
  const [yapeOtp, setYapeOtp] = useState("");
  const [payerEmail, setPayerEmail] = useState(() => {
    try {
      return (
        window.localStorage.getItem("luciana:payer-email") ||
        "pagos@luciana.pe"
      );
    } catch {
      return "pagos@luciana.pe";
    }
  });
  const [brickLoading, setBrickLoading] = useState(false);
  const [culqiStatus, setCulqiStatus] = useState<CulqiStatus | null>(null);
  const [newCardNumber, setNewCardNumber] = useState("");
  const [newCardExpiry, setNewCardExpiry] = useState("");
  const [newCardCvv, setNewCardCvv] = useState("");
  const [newCardHolder, setNewCardHolder] = useState("");
  const [mpStatus, setMpStatus] = useState<{
    configured: boolean;
    publicKey?: string;
    inlineReady?: boolean;
    mode: string;
  } | null>(null);
  const [error, setError] = useState("");
  useModalLock(busy || mpBusy);

  useEffect(() => {
    let live = true;
    void loadMercadoPagoDeviceSecurity();
    void Promise.all([
      api<PaymentMethodConfig[]>("/payment-methods"),
      api<{
        configured: boolean;
        publicKey?: string;
        inlineReady?: boolean;
        mode: string;
      }>("/mercado-pago/status").catch(() => null),
      api<CulqiStatus>("/culqi/status").catch(() => null),
    ])
      .then(([list, mp, culqi]) => {
        if (!live) return;
        const activeList = list.filter((m) => m.active);
        setMethods(activeList);
        const def = activeList.find((m) => m.is_default) || activeList[0];
        setSelectedId(def ? def.id : null);
        const cardRank = (m: PaymentMethodConfig) =>
          m.culqi_vault && m.culqi_card_id
            ? 3
            : m.mp_vault && m.mp_card_id
              ? 2
              : 1;
        const cardsOnly = activeList
          .filter((m) => m.type === "card")
          .sort(
            (a, b) =>
              cardRank(b) - cardRank(a) ||
              Number(b.is_default) - Number(a.is_default) ||
              a.id - b.id,
          );
        const defCard =
          cardsOnly.find((m) => m.is_default && m.culqi_vault) ||
          cardsOnly.find((m) => m.culqi_vault) ||
          cardsOnly.find((m) => m.is_default) ||
          cardsOnly[0] ||
          null;
        setSelectedVaultCardId(defCard ? defCard.id : null);
        if (defCard?.culqi_payer_email) {
          setPayerEmail(defCard.culqi_payer_email);
        } else if (defCard?.mp_payer_email) {
          setPayerEmail(defCard.mp_payer_email);
        }
        setUseNewCardBrick(cardsOnly.length === 0);
        setMpStatus(mp);
        setCulqiStatus(culqi);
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

  const cardRank = (m: PaymentMethodConfig) =>
    m.culqi_vault && m.culqi_card_id
      ? 3
      : m.mp_vault && m.mp_card_id
        ? 2
        : 1;
  const savedCards = methods
    .filter((m) => m.type === "card")
    .sort(
      (a, b) =>
        cardRank(b) - cardRank(a) ||
        Number(b.is_default) - Number(a.is_default) ||
        a.id - b.id,
    );
  const selectedCard =
    savedCards.find((m) => m.id === selectedVaultCardId) ||
    savedCards[0] ||
    null;
  const isSelectedVaultCulqi = Boolean(
    selectedCard?.culqi_vault && selectedCard?.culqi_card_id,
  );
  const isSelectedVaultMp = Boolean(
    !isSelectedVaultCulqi &&
      selectedCard?.mp_vault &&
      selectedCard?.mp_card_id &&
      selectedCard?.mp_customer_id,
  );
  const showingSideBySideCards = Boolean(
    payTab === "card" && savedCards.length > 0 && !useNewCardBrick && selectedCard,
  );

  // Mount compact Mercado Pago Secure CVV Field automatically for Bóveda MP cards
  // (Mercado Pago Perú requires security_code_id on saved-card payments)
  useEffect(() => {
    if (
      !showingSideBySideCards ||
      !isSelectedVaultMp ||
      !mpStatus?.publicKey ||
      !selectedCard
    ) {
      setCvvReady(false);
      return;
    }
    let cancelled = false;
    let field: { unmount?: () => void } | null = null;
    setCvvReady(false);

    void loadMercadoPagoSdk()
      .then((MercadoPago) => {
        if (cancelled) return;
        const container = document.getElementById(securityFieldId);
        if (!container) return;
        container.innerHTML = "";
        const mp = new MercadoPago(mpStatus.publicKey!, { locale: "es-PE" });
        mpVaultRef.current = mp;
        const created = mp.fields.create("securityCode", {
          placeholder:
            selectedCard.mp_security_code_length === 4
              ? "CVV (4 dígitos)"
              : "CVV (3 dígitos)",
          style: {
            fontSize: "15px",
            height: "42px",
          },
        });
        created.mount(securityFieldId);
        field = created;
        setCvvReady(true);
      })
      .catch((err) => {
        if (!cancelled) setError((err as Error).message);
      });

    return () => {
      cancelled = true;
      try {
        field?.unmount?.();
      } catch {
        // ignore unmount errors
      }
      mpVaultRef.current = null;
    };
  }, [
    showingSideBySideCards,
    isSelectedVaultMp,
    mpStatus?.publicKey,
    selectedCard?.id,
    selectedCard?.mp_card_id,
    selectedCard?.mp_security_code_length,
    securityFieldId,
  ]);

  // Mount Mercado Pago Card Payment Brick only when Culqi is not configured
  useEffect(() => {
    if (
      payTab !== "card" ||
      showingSideBySideCards ||
      culqiStatus?.configured ||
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
        const container = document.getElementById(brickContainerId);
        if (!container) return;
        container.innerHTML = "";
        const mp = new MercadoPago(mpStatus.publicKey!, { locale: "es-PE" });
        const bricks = mp.bricks();
        controller = await bricks.create("cardPayment", brickContainerId, {
          initialization: {
            amount: mpRefAmount,
            payer: {
              email: payerEmail || "pagos@luciana.pe",
            },
          },
          customization: {
            visual: {
              style: {
                theme: "default",
              },
              texts: {
                formSubmit: `Pagar S/ ${mpRefAmount.toFixed(2)} ahora`,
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
              setMpBusy(true);
              try {
                const res = await send<{
                  ok: boolean;
                  operation: string;
                  method_label: string;
                }>("/mercado-pago/pagar-directo", {
                  bill_id: bill.id,
                  token: cardFormData.token,
                  payment_method_id: cardFormData.payment_method_id,
                  issuer_id: cardFormData.issuer_id,
                  installments: Number(cardFormData.installments || 1),
                  transaction_amount: mpRefAmount,
                  device_id:
                    getMercadoPagoDeviceId() ||
                    (await loadMercadoPagoDeviceSecurity()),
                  payer: cardFormData.payer || { email: payerEmail },
                });
                onChanged();
                notify(
                  `¡Pago real aprobado (${res.operation}) sin salir de Luciana! Voucher PDF generado.`,
                );
              } catch (err) {
                setError((err as Error).message);
                throw err;
              } finally {
                setMpBusy(false);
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
    payTab,
    showingSideBySideCards,
    culqiStatus?.configured,
    mpStatus?.inlineReady,
    mpStatus?.publicKey,
    mpRefAmount,
    brickContainerId,
    bill.id,
  ]);

  async function handleNewCulqiCardPay(e: React.FormEvent) {
    e.preventDefault();
    if (!culqiStatus?.publicKey) {
      setError("Falta configurar CULQI_PUBLIC_KEY en el servidor.");
      return;
    }
    setMpBusy(true);
    setError("");
    try {
      const cleanEmail = payerEmail.trim() || "pagos@luciana.pe";
      const token = await createCulqiCardToken({
        publicKey: culqiStatus.publicKey,
        cardNumber: newCardNumber,
        cvv: newCardCvv,
        expiry: newCardExpiry,
        email: cleanEmail,
      });
      const res = await send<{
        ok: boolean;
        operation: string;
        method_label: string;
      }>("/culqi/pagar-token", {
        bill_id: bill.id,
        token_id: token.id,
        email: cleanEmail,
        holder: newCardHolder.trim() || "Cliente Luciana",
      });
      setNewCardNumber("");
      setNewCardExpiry("");
      setNewCardCvv("");
      onChanged();
      notify(
        `¡Pago aprobado con Culqi (${res.operation})! Voucher PDF generado.`,
      );
    } catch (err) {
      setError((err as Error).message || "No se pudo procesar el pago con Culqi.");
    } finally {
      setMpBusy(false);
    }
  }

  async function handleSavedCardPay(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedCard) {
      setError("Selecciona una tarjeta de la lista lateral.");
      return;
    }
    setMpBusy(true);
    setError("");
    setCvvNotice("");
    try {
      if (isSelectedVaultCulqi && selectedCard.culqi_card_id) {
        const cleanEmail =
          payerEmail.trim() ||
          selectedCard.culqi_payer_email ||
          "pagos@luciana.pe";
        try {
          window.localStorage.setItem("luciana:payer-email", cleanEmail);
        } catch {
          // ignore
        }
        const res = await send<{
          ok: boolean;
          operation: string;
          method_label: string;
        }>("/culqi/pagar-tarjeta-guardada", {
          bill_id: bill.id,
          saved_method_id: selectedCard.id,
          payer_email: cleanEmail,
        });
        onChanged();
        notify(
          `¡Cobro aprobado en 1 clic sin CVV con Bóveda Culqi (${res.operation})! Voucher PDF generado.`,
        );
      } else if (isSelectedVaultMp && selectedCard.mp_card_id) {
        if (!mpVaultRef.current) {
          throw new Error(
            "El campo seguro de CVV aún se está cargando. Espera un segundo e intenta de nuevo.",
          );
        }
        const tokenResult = await mpVaultRef.current.fields.createCardToken({
          cardId: selectedCard.mp_card_id,
        });
        if (!tokenResult?.id) {
          throw new Error(
            "Ingresa los 3 dígitos del CVV de tu tarjeta para confirmar el pago.",
          );
        }
        const cleanEmail =
          payerEmail.trim() || selectedCard.mp_payer_email || "pagos@luciana.pe";
        try {
          window.localStorage.setItem("luciana:payer-email", cleanEmail);
        } catch {
          // ignore
        }
        const res = await send<{
          ok: boolean;
          requires_cvv?: boolean;
          message?: string;
          operation?: string;
          method_label?: string;
        }>("/mercado-pago/pagar-tarjeta-guardada", {
          bill_id: bill.id,
          saved_method_id: selectedCard.id,
          transaction_amount: mpRefAmount,
          payer_email: cleanEmail,
          device_id:
            getMercadoPagoDeviceId() ||
            (await loadMercadoPagoDeviceSecurity()),
          token: tokenResult.id,
        });
        if (!res.ok && res.requires_cvv) {
          setCvvNotice(
            res.message ||
              "Ingresa el CVV de 3 dígitos de tu tarjeta para autorizar el pago.",
          );
          return;
        }
        onChanged();
        notify(
          `¡Pago real aprobado (${res.operation}) con ${selectedCard.label}! Voucher PDF generado.`,
        );
      } else {
        const res = await send<{
          ok: boolean;
          operation: string;
          method_label: string;
        }>(`/bills/${bill.id}/direct-pay`, {
          payment_method_id: selectedCard.id,
          amount_cents: bill.remaining_cents,
        });
        onChanged();
        notify(
          `¡Pago directo aprobado en 1 clic (${res.operation}) con ${res.method_label}! Voucher PDF generado.`,
        );
      }
    } catch (err) {
      const msg =
        (err as Error)?.message ||
        "No se pudo procesar el pago con la tarjeta seleccionada.";
      setError(msg);
    } finally {
      setMpBusy(false);
    }
  }

  async function handleInlineYapePay(e: React.FormEvent) {
    e.preventDefault();
    if (!mpStatus?.publicKey) {
      setError("Falta MP_PUBLIC_KEY en el servidor para pagos directos en página.");
      return;
    }
    const cleanPhone = yapePhone.replace(/\D/g, "");
    const cleanOtp = yapeOtp.replace(/\D/g, "");
    if (!/^9\d{8}$/.test(cleanPhone)) {
      setError("Ingresa un número de celular Yape válido de 9 dígitos.");
      return;
    }
    if (!/^\d{6}$/.test(cleanOtp)) {
      setError("Ingresa el código de aprobación Yape de 6 dígitos.");
      return;
    }
    setMpBusy(true);
    setError("");
    try {
      try {
        window.localStorage.setItem("luciana:yape-phone", cleanPhone);
        window.localStorage.setItem("luciana:payer-email", payerEmail.trim());
      } catch {
        // ignore
      }
      const MercadoPago = await loadMercadoPagoSdk();
      const mp = new MercadoPago(mpStatus.publicKey, { locale: "es-PE" });
      const yapeToken = await mp
        .yape({ phoneNumber: cleanPhone, otp: cleanOtp })
        .create();
      if (!yapeToken?.id) {
        throw new Error("Mercado Pago no devolvió un token válido de Yape.");
      }
      const res = await send<{
        ok: boolean;
        operation: string;
        method_label: string;
      }>("/mercado-pago/pagar-directo", {
        bill_id: bill.id,
        token: yapeToken.id,
        payment_method_id: "yape",
        installments: 1,
        transaction_amount: mpRefAmount,
        device_id:
          getMercadoPagoDeviceId() || (await loadMercadoPagoDeviceSecurity()),
        payer: { email: payerEmail.trim() || "pagos@luciana.pe" },
      });
      setYapeOtp("");
      onChanged();
      notify(
        `¡Pago real con Yape aprobado (${res.operation}) aquí mismo! Voucher PDF generado.`,
      );
    } catch (err) {
      const msg =
        (err as Error)?.message ||
        "No se pudo procesar el pago con Yape. Verifica el celular y el código de 6 dígitos.";
      setError(msg);
    } finally {
      setMpBusy(false);
    }
  }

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
          <Zap size={18} /> Pagar directo al proveedor (sin salir de Luciana)
        </h3>
        <span className="badge green">Proveedores · PEN</span>
      </div>

      <div className="inline-pay-tabs" role="tablist" aria-label="Modo de pago directo">
        <button
          type="button"
          role="tab"
          aria-selected={payTab === "yape"}
          className={`inline-pay-tab ${payTab === "yape" ? "active" : ""}`}
          onClick={() => {
            setPayTab("yape");
            setError("");
          }}
        >
          <Smartphone size={15} />
          Yape aquí mismo
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={payTab === "card"}
          className={`inline-pay-tab ${payTab === "card" ? "active" : ""}`}
          onClick={() => {
            setPayTab("card");
            setError("");
          }}
        >
          <CreditCard size={15} />
          Tarjeta aquí mismo
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={payTab === "saved"}
          className={`inline-pay-tab ${payTab === "saved" ? "active" : ""}`}
          onClick={() => {
            setPayTab("saved");
            setError("");
          }}
        >
          <ShieldCheck size={15} />
          Medios del admin / Checkout Pro
        </button>
      </div>

      {payTab !== "saved" ? (
        <div className="mp-inline-card">
          {payTab === "card" && (isSelectedVaultCulqi || (useNewCardBrick && culqiStatus?.configured)) ? (
            <div className="mp-inline-top">
              <small className="muted">
                Cobro directo vía <strong>Culqi Perú ({culqiStatus?.mode === "production" ? "Producción" : "Integración"})</strong>{" "}
                para liquidar <strong>{money(bill.remaining_cents)}</strong> sin salir de Luciana:
              </small>
              <span className="badge green">
                {isSelectedVaultCulqi ? "Bóveda Culqi · 1 clic sin CVV" : "Culqi API v2 · PEN"}
              </span>
            </div>
          ) : (
            <div className="mp-inline-top">
              <small className="muted">
                Cobro real directo vía Mercado Pago Perú (sin salir de esta página)
                para liquidar la deuda de <strong>{money(bill.remaining_cents)}</strong>:
              </small>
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
            </div>
          )}

          {payTab === "yape" && !mpStatus?.inlineReady ? (
            <div className="notice">
              Configura <code>MP_ACCESS_TOKEN</code> y <code>MP_PUBLIC_KEY</code>{" "}
              para habilitar pagos con Yape en esta página.
            </div>
          ) : payTab === "card" && !culqiStatus?.configured && !mpStatus?.inlineReady ? (
            <div className="notice">
              Configura <code>CULQI_PUBLIC_KEY</code> / <code>CULQI_SECRET_KEY</code>{" "}
              para habilitar pagos con tarjeta en esta página.
            </div>
          ) : payTab === "yape" ? (
            <form onSubmit={handleInlineYapePay} className="inline-yape-form">
              <div className="form-grid">
                <Field
                  label="Celular Yape (9 dígitos)"
                  hint="Se recuerda automáticamente en este navegador para futuros pagos."
                >
                  <input
                    type="tel"
                    autoComplete="tel"
                    value={yapePhone}
                    onChange={(e) =>
                      setYapePhone(e.target.value.replace(/\D/g, "").slice(0, 9))
                    }
                    placeholder="987654321"
                    pattern="9[0-9]{8}"
                    maxLength={9}
                    required
                    disabled={mpBusy}
                  />
                </Field>
                <Field
                  label="Código de aprobación Yape (6 dígitos)"
                  hint="Ábrelo en tu app Yape → Aprobar compras."
                >
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    value={yapeOtp}
                    onChange={(e) =>
                      setYapeOtp(e.target.value.replace(/\D/g, "").slice(0, 6))
                    }
                    placeholder="123456"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    required
                    disabled={mpBusy}
                  />
                </Field>
              </div>
              <Field label="Correo del comprobante">
                <input
                  type="email"
                  autoComplete="email"
                  value={payerEmail}
                  onChange={(e) => setPayerEmail(e.target.value)}
                  placeholder="pagos@luciana.pe"
                  required
                  disabled={mpBusy}
                />
              </Field>
              <FormError message={error} />
              <button
                type="submit"
                className="button mp-pay-button"
                disabled={mpBusy}
              >
                <Smartphone size={17} />
                {mpBusy
                  ? "Procesando cobro real con Yape…"
                  : `Pagar S/ ${mpRefAmount.toFixed(2)} con Yape ahora`}
              </button>
            </form>
          ) : (
            <div className="cards-side-by-side">
              <aside
                className="cards-sidebar-picker"
                aria-label="Tarjetas guardadas del Gerente"
              >
                <div className="cards-sidebar-title">
                  <strong>Tarjetas guardadas</strong>
                  <small>Presiona una para llenar todos los campos</small>
                </div>
                {savedCards.map((c) => {
                  const active = !useNewCardBrick && selectedCard?.id === c.id;
                  const brandTone = c.provider.toLowerCase().includes("master")
                    ? "brand-mastercard"
                    : c.provider.toLowerCase().includes("amex")
                      ? "brand-amex"
                      : "brand-visa";
                  return (
                    <button
                      key={c.id}
                      type="button"
                      disabled={mpBusy || busy}
                      className={`side-card-tile ${brandTone} ${active ? "selected" : ""}`}
                      onClick={() => {
                        setSelectedVaultCardId(c.id);
                        if (c.culqi_payer_email) {
                          setPayerEmail(c.culqi_payer_email);
                        } else if (c.mp_payer_email) {
                          setPayerEmail(c.mp_payer_email);
                        }
                        setUseNewCardBrick(false);
                        setCvvNotice("");
                        setError("");
                      }}
                    >
                      <div className="side-card-top">
                        <span>{c.provider}</span>
                        <span className="side-card-pill">
                          {c.culqi_vault && c.culqi_card_id
                            ? "Culqi · 1 clic"
                            : c.mp_vault && c.mp_card_id
                              ? "Bóveda MP"
                              : "Directa"}
                        </span>
                      </div>
                      <div className="side-card-num">•••• {c.last4}</div>
                      <div className="side-card-meta">
                        <span>{c.label}</span>
                        <small>{c.expiry}</small>
                      </div>
                    </button>
                  );
                })}
                <button
                  type="button"
                  disabled={mpBusy || busy}
                  className={`side-card-new-btn ${useNewCardBrick ? "selected" : ""}`}
                  onClick={() => {
                    setUseNewCardBrick(true);
                    setCvvNotice("");
                    setError("");
                  }}
                >
                  <CreditCard size={15} />
                  + Escribir otra tarjeta nueva
                </button>
              </aside>

              <div className="cards-form-panel">
                {showingSideBySideCards && selectedCard ? (
                  <form onSubmit={handleSavedCardPay} className="vault-checkout-form">
                    <div className="vault-checkout-head">
                      <span className="badge green">
                        <Sparkles size={13} /> Todos los campos autocompletados
                      </span>
                      <span className="badge">
                        {isSelectedVaultCulqi
                          ? `Bóveda Culqi · ${money(bill.remaining_cents)}`
                          : isSelectedVaultMp
                            ? `Cobro real MP · S/ ${mpRefAmount.toFixed(2)}`
                            : `Pago directo · ${money(bill.remaining_cents)}`}
                      </span>
                    </div>

                    <div className="autofill-inputs-grid">
                      <Field label="Número de tarjeta">
                        <input
                          type="text"
                          readOnly
                          className="autofilled-input"
                          value={`••••  ••••  ••••  ${selectedCard.last4}`}
                        />
                      </Field>
                      <Field label="Marca y tipo">
                        <input
                          type="text"
                          readOnly
                          className="autofilled-input"
                          value={`${selectedCard.provider} · ${selectedCard.card_type || "Crédito"}${selectedCard.culqi_issuer_name ? ` (${selectedCard.culqi_issuer_name})` : selectedCard.mp_issuer_name ? ` (${selectedCard.mp_issuer_name})` : ""}`}
                        />
                      </Field>
                      <Field label="Titular de la tarjeta">
                        <input
                          type="text"
                          readOnly
                          className="autofilled-input"
                          value={selectedCard.holder}
                        />
                      </Field>
                      <Field label="Vencimiento (MM/AA)">
                        <input
                          type="text"
                          readOnly
                          className="autofilled-input"
                          value={selectedCard.expiry || "09/29"}
                        />
                      </Field>
                      <Field label="Correo del comprobante (editable)">
                        <input
                          type="email"
                          autoComplete="email"
                          value={payerEmail}
                          onChange={(e) => setPayerEmail(e.target.value)}
                          placeholder="pagos@luciana.pe"
                          required
                          disabled={mpBusy}
                        />
                      </Field>
                      {isSelectedVaultMp ? (
                        <div className="vault-cvv-field-wrap">
                          <label htmlFor={securityFieldId}>
                            <Lock size={13} /> Código de seguridad (CVV) — único campo por escribir
                          </label>
                          <div
                            id={securityFieldId}
                            className="mp-secure-cvv-box"
                          />
                          {!cvvReady ? (
                            <small className="muted">Cargando campo seguro CVV…</small>
                          ) : null}
                        </div>
                      ) : (
                        <Field label="Código de seguridad (CVV)">
                          <input
                            type="text"
                            readOnly
                            className="autofilled-input cvv-ok"
                            value={
                              isSelectedVaultCulqi
                                ? "•••  (Bóveda Culqi · Sin CVV)"
                                : "•••  (Listo · 1 clic)"
                            }
                          />
                        </Field>
                      )}
                    </div>

                    {cvvNotice ? (
                      <div className="notice">{cvvNotice}</div>
                    ) : null}
                    <FormError message={error} />

                    <button
                      type="submit"
                      className="button mp-pay-button"
                      disabled={mpBusy || (isSelectedVaultMp && !cvvReady)}
                    >
                      <CreditCard size={17} />
                      {mpBusy
                        ? "Procesando pago…"
                        : isSelectedVaultCulqi
                          ? `Pagar ${money(bill.remaining_cents)} ahora con Culqi (1 clic · sin CVV)`
                          : isSelectedVaultMp
                            ? `Pagar S/ ${mpRefAmount.toFixed(2)} ahora con Mercado Pago`
                            : `Pagar ${money(bill.remaining_cents)} ahora (1 clic)`}
                    </button>
                  </form>
                ) : culqiStatus?.configured ? (
                  <form
                    onSubmit={handleNewCulqiCardPay}
                    className="vault-checkout-form"
                  >
                    <div className="vault-checkout-head">
                      <span className="badge green">
                        <Zap size={13} /> Pago directo con tarjeta · Culqi Perú
                      </span>
                      {culqiStatus.mode === "sandbox" ? (
                        <button
                          type="button"
                          className="text-button"
                          disabled={mpBusy}
                          onClick={() => {
                            setNewCardNumber("4111 1111 1111 1111");
                            setNewCardHolder("Gerente Luciana");
                            setNewCardExpiry("09/29");
                            setNewCardCvv("123");
                            setError("");
                          }}
                        >
                          Rellenar Visa prueba Culqi
                        </button>
                      ) : null}
                    </div>
                    <div className="autofill-inputs-grid">
                      <Field label="Número de tarjeta">
                        <input
                          value={newCardNumber}
                          onChange={(e) => {
                            const d = e.target.value
                              .replace(/\D/g, "")
                              .slice(0, 16);
                            setNewCardNumber(
                              d.replace(/(.{4})/g, "$1 ").trim(),
                            );
                          }}
                          placeholder="4111 1111 1111 1111"
                          inputMode="numeric"
                          required
                          disabled={mpBusy}
                        />
                      </Field>
                      <Field label="Titular de la tarjeta">
                        <input
                          value={newCardHolder}
                          onChange={(e) => setNewCardHolder(e.target.value)}
                          placeholder="Nombre y apellido"
                          required
                          disabled={mpBusy}
                        />
                      </Field>
                      <Field label="Vencimiento (MM/AA)">
                        <input
                          value={newCardExpiry}
                          onChange={(e) => {
                            const d = e.target.value
                              .replace(/\D/g, "")
                              .slice(0, 4);
                            setNewCardExpiry(
                              d.length <= 2
                                ? d
                                : `${d.slice(0, 2)}/${d.slice(2)}`,
                            );
                          }}
                          placeholder="09/29"
                          pattern="(0[1-9]|1[0-2])/[0-9]{2}"
                          maxLength={5}
                          inputMode="numeric"
                          required
                          disabled={mpBusy}
                        />
                      </Field>
                      <Field label="CVV">
                        <input
                          type="password"
                          value={newCardCvv}
                          onChange={(e) =>
                            setNewCardCvv(
                              e.target.value.replace(/\D/g, "").slice(0, 4),
                            )
                          }
                          placeholder="123"
                          inputMode="numeric"
                          minLength={3}
                          maxLength={4}
                          required
                          disabled={mpBusy}
                        />
                      </Field>
                      <Field label="Correo del comprobante">
                        <input
                          type="email"
                          value={payerEmail}
                          onChange={(e) => setPayerEmail(e.target.value)}
                          placeholder="pagos@luciana.pe"
                          required
                          disabled={mpBusy}
                        />
                      </Field>
                    </div>
                    <FormError message={error} />
                    <button
                      type="submit"
                      className="button mp-pay-button"
                      disabled={mpBusy}
                    >
                      <CreditCard size={17} />
                      {mpBusy
                        ? "Procesando cobro en Culqi…"
                        : `Pagar ${money(bill.remaining_cents)} ahora con Culqi`}
                    </button>
                  </form>
                ) : (
                  <div className="inline-card-brick-wrap">
                    <p className="muted">
                      Ingresa una tarjeta nueva directamente aquí (o elige una tarjeta
                      guardada a la izquierda para autocompletar todos los campos):
                    </p>
                    {brickLoading ? (
                      <p className="muted">Cargando formulario seguro de tarjeta…</p>
                    ) : null}
                    <div id={brickContainerId} />
                    <FormError message={error} />
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="mp-checkout-box">
            <div className="mp-checkout-copy">
              <strong>
                <CreditCard size={16} /> Abrir pasarela externa Mercado Pago
                Checkout Pro
              </strong>
              <small>
                Alternativa con redirección a Mercado Pago Perú (S/{" "}
                {mpRefAmount.toFixed(2)} referencial).
              </small>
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
                : `Ir a Checkout Pro (S/ ${mpRefAmount.toFixed(2)})`}
              <ExternalLink size={15} />
            </button>
          </div>

          <p className="muted mp-or-divider">
            O paga en 1 clic con una billetera digital / tarjeta preconfigurada por
            el administrador:
          </p>

          {loading ? (
            <p className="muted">Cargando medios configurados…</p>
          ) : !methods.length ? (
            <div className="notice">
              <strong>Sin medios configurados</strong>
              <p>
                El administrador debe registrar al menos una billetera digital (Yape
                / Plin) o tarjeta en{" "}
                <b>Configuración → Billeteras digitales y tarjetas</b>.
              </p>
            </div>
          ) : (
            <form onSubmit={handleDirectPay} className="direct-pay-form">
              <div
                className="pm-selector-list"
                role="radiogroup"
                aria-label="Medios de pago configurados"
              >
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
        </>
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
