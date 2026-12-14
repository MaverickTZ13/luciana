export type MercadoPagoField = {
  mount: (containerId: string) => MercadoPagoField | void;
  unmount?: () => void;
};

export type MercadoPagoInstance = {
  yape: (opts: { otp: string; phoneNumber: string }) => {
    create: () => Promise<{ id: string }>;
  };
  fields: {
    create: (
      type: string,
      options?: Record<string, unknown>,
    ) => MercadoPagoField;
    createCardToken: (opts: { cardId: string }) => Promise<{ id: string }>;
  };
  bricks: () => {
    create: (
      brick: string,
      containerId: string,
      settings: Record<string, unknown>,
    ) => Promise<{ unmount?: () => void }>;
  };
};

declare global {
  interface Window {
    MP_DEVICE_SESSION_ID?: string;
    MercadoPago?: new (
      publicKey: string,
      options?: { locale?: string },
    ) => MercadoPagoInstance;
  }
}

export function loadMercadoPagoDeviceSecurity(): Promise<string> {
  if (typeof window === "undefined") return Promise.resolve("");
  if (window.MP_DEVICE_SESSION_ID) {
    return Promise.resolve(String(window.MP_DEVICE_SESSION_ID));
  }
  return new Promise((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://www.mercadopago.com/v2/security.js"]',
    );
    const done = () => resolve(String(window.MP_DEVICE_SESSION_ID || ""));
    if (existing) {
      setTimeout(done, 400);
      return;
    }
    const script = document.createElement("script");
    script.src = "https://www.mercadopago.com/v2/security.js";
    script.setAttribute("view", "checkout");
    script.async = true;
    script.onload = () => setTimeout(done, 250);
    script.onerror = () => resolve("");
    document.head.appendChild(script);
  });
}

export function getMercadoPagoDeviceId(): string {
  if (typeof window === "undefined") return "";
  return String(window.MP_DEVICE_SESSION_ID || "");
}

let sdkPromise: Promise<NonNullable<Window["MercadoPago"]>> | null = null;

export function loadMercadoPagoSdk(): Promise<
  NonNullable<Window["MercadoPago"]>
> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("SDK disponible solo en el navegador."));
  }
  if (window.MercadoPago) {
    return Promise.resolve(window.MercadoPago);
  }
  if (!sdkPromise) {
    sdkPromise = new Promise((resolve, reject) => {
      const existing = document.querySelector<HTMLScriptElement>(
        'script[src="https://sdk.mercadopago.com/js/v2"]',
      );
      if (existing) {
        existing.addEventListener("load", () => {
          if (window.MercadoPago) resolve(window.MercadoPago);
          else reject(new Error("No se cargó el SDK de Mercado Pago."));
        });
        existing.addEventListener("error", () =>
          reject(new Error("Error cargando el SDK de Mercado Pago.")),
        );
        return;
      }
      const script = document.createElement("script");
      script.src = "https://sdk.mercadopago.com/js/v2";
      script.async = true;
      script.onload = () => {
        if (window.MercadoPago) resolve(window.MercadoPago);
        else reject(new Error("No se inicializó MercadoPago SDK v2."));
      };
      script.onerror = () =>
        reject(new Error("No se pudo descargar el SDK de Mercado Pago."));
      document.head.appendChild(script);
    });
  }
  return sdkPromise;
}
