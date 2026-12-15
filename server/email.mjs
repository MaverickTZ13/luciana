export function getEmailProviderStatus(env) {
  if (env.BREVO_API_KEY) {
    return {
      configured: true,
      provider: "brevo",
      label: "Brevo API",
      sender: env.EMAIL_FROM || "",
    };
  }
  if (env.RESEND_API_KEY) {
    return {
      configured: true,
      provider: "resend",
      label: "Resend API",
      sender: env.EMAIL_FROM || "onboarding@resend.dev",
    };
  }
  return {
    configured: false,
    provider: "local",
    label: "Simulación local (sin API configurada)",
    sender: "",
  };
}

function parseSender(raw) {
  const value = String(raw || "").trim();
  const match = value.match(/^(.*)<([^>]+)>$/);
  if (match) {
    return {
      name: match[1].trim().replace(/^"|"$/g, "") || "Luciana Gestión de Pagos",
      email: match[2].trim(),
    };
  }
  return { name: "Luciana Gestión de Pagos", email: value };
}

export async function sendMonthlyReportEmail(
  env,
  {
    to,
    month,
    filename,
    pdfBytes,
    totalCount,
    paidCount,
    unpaidCount,
    unpaidMonthCount = unpaidCount,
    prevUnpaidCount = 0,
  },
) {
  const base64Pdf = Buffer.from(pdfBytes).toString("base64");
  const subject = `Luciana · Reporte mensual de deudas (${month})`;
  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;color:#17332b;line-height:1.5">
    <h2 style="color:#087c5a;margin-bottom:8px">Luciana · Reporte mensual de deudas (${month})</h2>
    <p>Hola,</p>
    <p>Adjuntamos el reporte mensual en formato <strong>PDF</strong> correspondiente al periodo <strong>${month}</strong> (incluye pagadas y no pagadas del mes más deudas vencidas/sin pagar de meses anteriores).</p>
    <ul>
      <li><strong>Total de deudas en el reporte:</strong> ${totalCount}</li>
      <li><strong>Deudas pagadas del mes:</strong> ${paidCount}</li>
      <li><strong>Deudas no pagadas del mes:</strong> ${unpaidMonthCount}</li>
      <li><strong>Deudas vencidas / sin pagar de meses anteriores:</strong> ${prevUnpaidCount}</li>
    </ul>
    <p style="color:#65766f;font-size:12px">Enviado automáticamente desde Luciana Gestión de Pagos.</p>
  </div>`;

  if (env.BREVO_API_KEY) {
    const sender = parseSender(env.EMAIL_FROM);
    if (!sender.email) {
      throw Object.assign(
        new Error(
          "Falta configurar EMAIL_FROM (correo remitente verificado en Brevo).",
        ),
        { status: 500 },
      );
    }
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "api-key": env.BREVO_API_KEY,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        sender,
        to: [{ email: to }],
        subject,
        htmlContent: html,
        attachment: [{ name: filename, content: base64Pdf }],
      }),
    });
    if (!res.ok) {
      const detail = await res.json().catch(() => ({}));
      throw Object.assign(
        new Error(
          `Error de Brevo (${res.status}): ${detail.message || "verifica BREVO_API_KEY y EMAIL_FROM."}`,
        ),
        { status: 502 },
      );
    }
    const data = await res.json().catch(() => ({}));
    return {
      deliveryMode: "email_api",
      statusLabel: "Enviado al correo (Brevo)",
      providerId: data.messageId || null,
    };
  }

  if (env.RESEND_API_KEY) {
    const fromAddress =
      env.EMAIL_FROM || "Luciana Gestión de Pagos <onboarding@resend.dev>";
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: fromAddress,
        to: [to],
        subject,
        html,
        attachments: [{ filename, content: base64Pdf }],
      }),
    });
    if (!res.ok) {
      const detail = await res.json().catch(() => ({}));
      throw Object.assign(
        new Error(
          `Error de Resend (${res.status}): ${detail.message || "verifica RESEND_API_KEY o el correo destinatario."}`,
        ),
        { status: 502 },
      );
    }
    const data = await res.json().catch(() => ({}));
    return {
      deliveryMode: "email_api",
      statusLabel: "Enviado al correo (Resend)",
      providerId: data.id || null,
    };
  }

  return {
    deliveryMode: "local_simulated",
    statusLabel: "Archivado (sin API de correo configurada)",
    providerId: null,
  };
}
