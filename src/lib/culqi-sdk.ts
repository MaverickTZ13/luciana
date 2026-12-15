export type CulqiStatus = {
  configured: boolean;
  publicKey: string;
  mode: "production" | "sandbox" | "unconfigured";
};

export async function createCulqiCardToken(params: {
  publicKey: string;
  cardNumber: string;
  cvv: string;
  expiry: string; // MM/AA
  email: string;
}): Promise<{ id: string; last4: string; brand: string }> {
  const digits = params.cardNumber.replace(/\D/g, "");
  if (digits.length < 13 || digits.length > 19) {
    throw new Error("Ingresa un número de tarjeta válido (13 a 19 dígitos).");
  }
  const cleanCvv = params.cvv.replace(/\D/g, "");
  if (cleanCvv.length < 3 || cleanCvv.length > 4) {
    throw new Error("Ingresa un código CVV válido de 3 o 4 dígitos.");
  }
  const expMatch = params.expiry.trim().match(/^(0[1-9]|1[0-2])\/(\d{2})$/);
  if (!expMatch) {
    throw new Error("Ingresa la fecha de vencimiento en formato MM/AA.");
  }
  const expiration_month = expMatch[1];
  const expiration_year = `20${expMatch[2]}`;

  const res = await fetch("https://secure.culqi.com/v2/tokens", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${params.publicKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      card_number: digits,
      cvv: cleanCvv,
      expiration_month,
      expiration_year,
      email: params.email.trim(),
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    id?: string;
    last_four?: string;
    iin?: { card_brand?: string };
    user_message?: string;
    merchant_message?: string;
  };
  if (!res.ok || !data.id) {
    throw new Error(
      data.user_message ||
        data.merchant_message ||
        "Culqi no pudo tokenizar la tarjeta. Verifica número, vencimiento y CVV.",
    );
  }
  return {
    id: data.id,
    last4: data.last_four || digits.slice(-4),
    brand: data.iin?.card_brand || "Visa",
  };
}
