export type CulqiStatus = {
  configured: boolean;
  publicKey: string;
  mode: "production" | "sandbox" | "unconfigured";
};

type CulqiWindowToken = {
  id: string;
  email?: string;
  card_number?: string;
  last_four?: string;
  iin?: { card_brand?: string };
};

type CulqiWindowError = {
  user_message?: string;
  merchant_message?: string;
};

type CulqiGlobal = {
  publicKey: string;
  settings: (opts: {
    title: string;
    currency: string;
    amount: number;
    description?: string;
  }) => void;
  options?: (opts: Record<string, unknown>) => void;
  open: () => void;
  close?: () => void;
  token?: CulqiWindowToken | null;
  error?: CulqiWindowError | null;
};

declare global {
  interface Window {
    Culqi?: CulqiGlobal;
    culqi?: () => void;
  }
}

let culqiScriptPromise: Promise<CulqiGlobal> | null = null;

export function loadCulqiCheckoutV4(): Promise<CulqiGlobal> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Culqi Checkout solo está disponible en el navegador."));
  }
  if (window.Culqi) {
    return Promise.resolve(window.Culqi);
  }
  if (!culqiScriptPromise) {
    culqiScriptPromise = new Promise((resolve, reject) => {
      const existing = document.querySelector<HTMLScriptElement>(
        'script[src="https://checkout.culqi.com/js/v4"]',
      );
      if (existing) {
        const check = () => {
          if (window.Culqi) resolve(window.Culqi);
          else reject(new Error("No se inicializó Culqi Checkout v4."));
        };
        existing.addEventListener("load", check);
        existing.addEventListener("error", () =>
          reject(new Error("No se pudo cargar Culqi Checkout v4.")),
        );
        setTimeout(() => {
          if (window.Culqi) resolve(window.Culqi);
        }, 400);
        return;
      }
      const script = document.createElement("script");
      script.src = "https://checkout.culqi.com/js/v4";
      script.async = true;
      script.onload = () => {
        if (window.Culqi) resolve(window.Culqi);
        else reject(new Error("No se inicializó Culqi Checkout v4."));
      };
      script.onerror = () =>
        reject(new Error("No se pudo descargar el script de Culqi Checkout v4."));
      document.head.appendChild(script);
    });
  }
  return culqiScriptPromise;
}

export async function openCulqiCheckoutForToken(params: {
  publicKey: string;
  title: string;
  amountCents?: number;
}): Promise<{ id: string; email: string; last4: string; brand: string }> {
  const Culqi = await loadCulqiCheckoutV4();
  return new Promise((resolve, reject) => {
    let settled = false;
    let sawVisibleFrame = false;
    let hiddenSince = 0;

    const cleanup = () => {
      window.clearInterval(pollId);
      window.removeEventListener("message", onMessage);
    };

    const finishResolve = (value: {
      id: string;
      email: string;
      last4: string;
      brand: string;
    }) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };

    const finishReject = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const onMessage = (event: MessageEvent) => {
      if (settled) return;
      if (!String(event.origin || "").includes("culqi.com")) return;
      const raw =
        typeof event.data === "string"
          ? event.data
          : JSON.stringify(event.data || "");
      if (raw.includes("checkout_cerrado")) {
        window.setTimeout(() => {
          if (!settled && !window.Culqi?.token?.id && !window.Culqi?.error) {
            finishReject(
              new Error("Ventana de Culqi cerrada antes de completar la tarjeta."),
            );
          }
        }, 700);
      }
    };
    window.addEventListener("message", onMessage);

    const pollId = window.setInterval(() => {
      if (settled) return;
      const frame =
        document.getElementById("culqi_checkout_frame") ||
        document.querySelector<HTMLIFrameElement>(
          'iframe[src*="checkout.culqi.com"], iframe[id*="culqi"]',
        );
      const isVisible =
        Boolean(frame) &&
        window.getComputedStyle(frame as Element).display !== "none" &&
        window.getComputedStyle(frame as Element).visibility !== "hidden";
      if (isVisible) {
        sawVisibleFrame = true;
        hiddenSince = 0;
      } else if (sawVisibleFrame) {
        if (!hiddenSince) {
          hiddenSince = Date.now();
        } else if (Date.now() - hiddenSince >= 1500) {
          if (!window.Culqi?.token?.id && !window.Culqi?.error) {
            finishReject(
              new Error("Ventana de Culqi cerrada antes de completar la tarjeta."),
            );
          }
        }
      }
    }, 450);

    Culqi.token = null;
    Culqi.error = null;
    Culqi.publicKey = params.publicKey;
    Culqi.settings({
      title: params.title || "Luciana · Gestión de pagos",
      currency: "PEN",
      amount: Math.max(300, params.amountCents || 500),
    });
    if (typeof Culqi.options === "function") {
      Culqi.options({
        lang: "es",
        installments: false,
        paymentMethods: {
          tarjeta: true,
          yape: false,
          bancaMovil: false,
          agente: false,
          billetera: false,
          cuotealo: false,
        },
        style: {
          bannerColor: "#087c5a",
          buttonBackground: "#087c5a",
          menuColor: "#087c5a",
          linksColor: "#087c5a",
          buttonTextColor: "#ffffff",
          priceColor: "#17332b",
        },
      });
    }
    window.culqi = () => {
      if (settled) return;
      if (window.Culqi?.token?.id) {
        const tok = window.Culqi.token;
        try {
          window.Culqi.close?.();
        } catch {
          // ignore
        }
        finishResolve({
          id: tok.id,
          email: tok.email || "pagos@luciana.pe",
          last4:
            tok.last_four ||
            String(tok.card_number || "").replace(/\D/g, "").slice(-4) ||
            "",
          brand: tok.iin?.card_brand || "Visa",
        });
      } else if (window.Culqi?.error) {
        const err = window.Culqi.error;
        try {
          window.Culqi.close?.();
        } catch {
          // ignore
        }
        finishReject(
          new Error(
            err.user_message ||
              err.merchant_message ||
              "Culqi no pudo tokenizar la tarjeta.",
          ),
        );
      } else {
        finishReject(new Error("Operación cancelada en Culqi."));
      }
    };
    Culqi.open();
  });
}
