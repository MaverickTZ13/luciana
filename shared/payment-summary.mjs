import { PDFDocument, StandardFonts, rgb, PageSizes } from "pdf-lib";

export function summaryTotals(bills) {
  return bills.reduce(
    (sum, b) => ({
      total: sum.total + (b.amount_cents ?? 0),
      paid: sum.paid + b.paid_cents,
      pending: sum.pending + (b.remaining_cents ?? 0),
      undefined: sum.undefined + Number(b.amount_cents == null),
      overdue: sum.overdue + Number(b.status === "Vencido"),
    }),
    { total: 0, paid: 0, pending: 0, undefined: 0, overdue: 0 },
  );
}

export function selectMonthlyReportBills(bills, month) {
  return bills
    .filter(
      (b) =>
        b.month === month || (b.month < month && b.status !== "Pagado"),
    )
    .sort((a, b) => a.due_date.localeCompare(b.due_date) || a.id - b.id);
}

export async function createPaymentSummary(
  bills,
  month,
  generatedAt = new Date(),
) {
  const rows = selectMonthlyReportBills(bills, month);
  const paidCount = rows.filter((b) => b.status === "Pagado").length;
  const prevUnpaidCount = rows.filter(
    (b) => b.month < month && b.status !== "Pagado",
  ).length;
  const unpaidMonthCount = rows.length - paidCount - prevUnpaidCount;
  const totals = summaryTotals(rows),
    pdf = await PDFDocument.create();
  pdf.setTitle(`Luciana - Resumen de pagos ${month}`);
  pdf.setAuthor("Luciana Gestión de Pagos");
  pdf.setCreator("Luciana Gestión de Pagos");
  pdf.setProducer("Luciana Gestión de Pagos");
  pdf.setLanguage("es-PE");
  pdf.setCreationDate(generatedAt);
  const [font, bold] = await Promise.all([
    pdf.embedFont(StandardFonts.Helvetica),
    pdf.embedFont(StandardFonts.HelveticaBold),
  ]);
  const characters = new Set(font.getCharacterSet());
  const clean = (value) =>
    [
      ...String(value ?? "")
        .normalize("NFKC")
        .replace(/\s+/g, " "),
    ]
      .map((c) => (characters.has(c.codePointAt(0)) ? c : "?"))
      .join("");
  const pen = (cents) =>
    cents == null
      ? "Por definir"
      : "S/ " +
        new Intl.NumberFormat("es-PE", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        }).format(cents / 100);
  const date = (value) =>
    value ? value.slice(0, 10).split("-").reverse().join("/") : "Sin registro";
  const ink = rgb(0.08, 0.19, 0.16),
    green = rgb(0.04, 0.43, 0.33),
    muted = rgb(0.36, 0.44, 0.41),
    line = rgb(0.85, 0.9, 0.87),
    pale = rgb(0.95, 0.98, 0.96);
  const [portraitWidth, portraitHeight] = PageSizes.A4;
  const width = portraitHeight,
    height = portraitWidth,
    margin = 36,
    tableWidth = width - margin * 2;
  const columns = [255, 80, 80, 90, 90, 90, tableWidth - 685];
  let page, y;
  const text = (value, x, top, size = 9, weight = font, color = ink) =>
    page.drawText(clean(value), {
      x,
      y: height - top - size,
      size,
      font: weight,
      color,
    });
  const right = (value, x, top, size = 9, weight = font) =>
    text(
      value,
      x - weight.widthOfTextAtSize(clean(value), size),
      top,
      size,
      weight,
    );
  function wrap(value, maxWidth, size = 9, weight = font) {
    const result = [];
    let part = "";
    for (const character of clean(value)) {
      if (part && weight.widthOfTextAtSize(part + character, size) > maxWidth) {
        result.push(part.trim());
        part = character.trimStart();
      } else part += character;
    }
    if (part || !result.length) result.push(part.trim());
    return result;
  }
  function newPage(first) {
    page = pdf.addPage([width, height]);
    text("LUCIANA", margin, 27, 12, bold, green);
    text("Gestión de pagos", margin + 68, 29, 9, font, muted);
    text("Resumen mensual de pagos", margin, 55, 22, bold);
    text(
      `Periodo ${month} | ${rows.length} obligaciones: ${paidCount} pagadas, ${unpaidMonthCount} sin pagar del mes, ${prevUnpaidCount} de meses anteriores`,
      margin,
      88,
      10,
      font,
      muted,
    );
    if (first) {
      const cards = [
        ["Importe registrado", pen(totals.total)],
        ["Pagado", pen(totals.paid)],
        ["Pendiente", pen(totals.pending)],
      ];
      cards.forEach(([label, amount], index) => {
        const x = margin + index * (tableWidth / 3 + 4),
          w = tableWidth / 3 - 8;
        page.drawRectangle({
          x,
          y: height - 174,
          width: w,
          height: 58,
          color: pale,
        });
        text(label, x + 12, 125, 9, font, muted);
        text(amount, x + 12, 141, 18, bold, green);
      });
      text(
        totals.undefined
          ? `${totals.undefined} importes por definir, excluidos de los totales.`
          : "Incluye deudas pagadas y no pagadas del mes actual más deudas vencidas/sin pagar de meses anteriores.",
        margin,
        185,
        9,
        font,
        muted,
      );
      y = 211;
    } else y = 117;
    page.drawRectangle({
      x: margin,
      y: height - y - 29,
      width: tableWidth,
      height: 29,
      color: green,
    });
    let x = margin;
    [
      "Concepto / entidad",
      "Vencimiento",
      "Último pago",
      "Importe",
      "Pagado",
      "Pendiente",
      "Estado",
    ].forEach((label, index) => {
      text(label, x + 8, y + 8, 9, bold, rgb(1, 1, 1));
      x += columns[index];
    });
    y += 29;
  }
  newPage(true);
  if (!rows.length) {
    text(
      "No hay obligaciones registradas para este periodo.",
      margin + 8,
      y + 22,
      11,
    );
  }
  for (const [index, b] of rows.entries()) {
    const supplierLine =
      b.month < month
        ? `${b.supplier} · Mes anterior (${b.month})`
        : b.supplier;
    const names = wrap(b.title, columns[0] - 16, 10, bold),
      entities = wrap(supplierLine, columns[0] - 16);
    const rowHeight = Math.max(45, (names.length + entities.length) * 13 + 16);
    if (y + rowHeight > height - 51) newPage(false);
    if (index % 2 === 0)
      page.drawRectangle({
        x: margin,
        y: height - y - rowHeight,
        width: tableWidth,
        height: rowHeight,
        color: rgb(0.98, 0.99, 0.98),
      });
    let top = y + 8;
    names.forEach((value) => {
      text(value, margin + 8, top, 10, bold);
      top += 13;
    });
    entities.forEach((value) => {
      text(value, margin + 8, top, 9, font, muted);
      top += 13;
    });
    let x = margin + columns[0];
    [
      date(b.due_date),
      date(b.last_payment_date),
      pen(b.amount_cents),
      pen(b.paid_cents),
      pen(b.remaining_cents),
      b.status,
    ].forEach((value, column) => {
      const w = columns[column + 1];
      if (column >= 2 && column <= 4) right(value, x + w - 8, y + 11);
      else
        text(
          value,
          x + 8,
          y + 11,
          9,
          column === 5 ? bold : font,
          column === 5 && b.status === "Vencido" ? rgb(0.66, 0.2, 0.2) : ink,
        );
      x += w;
    });
    y += rowHeight;
    page.drawLine({
      start: { x: margin, y: height - y },
      end: { x: width - margin, y: height - y },
      color: line,
      thickness: 0.5,
    });
  }
  const issued = new Intl.DateTimeFormat("es-PE", {
    timeZone: "America/Lima",
    dateStyle: "short",
    timeStyle: "short",
  }).format(generatedAt);
  pdf.getPages().forEach((p, index, pages) => {
    page = p;
    text(
      `Emitido ${issued} (Lima) | Montos en soles (PEN) | Control administrativo`,
      margin,
      height - 30,
      8,
      font,
      muted,
    );
    right(
      `Página ${index + 1} de ${pages.length}`,
      width - margin,
      height - 30,
      8,
    );
  });
  return pdf.save();
}

export async function createDirectPaymentVoucher({
  billTitle,
  supplier,
  category,
  amountCents,
  methodLabel,
  operation,
  paymentDate,
  actor,
  generatedAt = new Date(),
}) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Luciana - Comprobante de pago ${operation}`);
  pdf.setAuthor("Luciana Gestión de Pagos");
  pdf.setLanguage("es-PE");
  pdf.setCreationDate(generatedAt);
  const [font, bold] = await Promise.all([
    pdf.embedFont(StandardFonts.Helvetica),
    pdf.embedFont(StandardFonts.HelveticaBold),
  ]);
  const characters = new Set(font.getCharacterSet());
  const clean = (value) =>
    [
      ...String(value ?? "")
        .normalize("NFKC")
        .replace(/\s+/g, " "),
    ]
      .map((c) => (characters.has(c.codePointAt(0)) ? c : "?"))
      .join("");
  const page = pdf.addPage([420, 520]);
  const ink = rgb(0.08, 0.19, 0.16),
    green = rgb(0.04, 0.43, 0.33),
    muted = rgb(0.36, 0.44, 0.41),
    pale = rgb(0.95, 0.98, 0.96);
  const pen =
    "S/ " +
    new Intl.NumberFormat("es-PE", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format((amountCents || 0) / 100);
  page.drawRectangle({ x: 0, y: 440, width: 420, height: 80, color: green });
  page.drawText(clean("LUCIANA · Comprobante de pago directo"), {
    x: 28,
    y: 484,
    size: 15,
    font: bold,
    color: rgb(1, 1, 1),
  });
  page.drawText(clean("Pago ejecutado desde el sistema para Proveedores"), {
    x: 28,
    y: 462,
    size: 10,
    font,
    color: rgb(0.88, 0.97, 0.93),
  });
  page.drawRectangle({ x: 28, y: 356, width: 364, height: 64, color: pale });
  page.drawText(clean("Importe pagado"), {
    x: 42,
    y: 398,
    size: 10,
    font,
    color: muted,
  });
  page.drawText(clean(pen), {
    x: 42,
    y: 370,
    size: 22,
    font: bold,
    color: green,
  });
  const rows = [
    ["Operación", operation],
    ["Concepto", billTitle],
    ["Proveedor", supplier],
    ["Categoría", category],
    ["Medio configurado", methodLabel],
    ["Fecha de pago", paymentDate],
    ["Registrado por", actor],
    ["Estado", "Pagado y verificado"],
  ];
  let y = 324;
  for (const [label, value] of rows) {
    page.drawText(clean(label), { x: 28, y, size: 10, font, color: muted });
    page.drawText(clean(value), { x: 150, y, size: 10, font: bold, color: ink });
    y -= 28;
  }
  const issued = new Intl.DateTimeFormat("es-PE", {
    timeZone: "America/Lima",
    dateStyle: "short",
    timeStyle: "short",
  }).format(generatedAt);
  page.drawText(clean(`Emitido ${issued} (Lima) · Luciana Gestión de Pagos`), {
    x: 28,
    y: 32,
    size: 8,
    font,
    color: muted,
  });
  return pdf.save();
}

export async function createCulqiVoucherPdf({
  billTitle,
  supplier,
  category,
  debtAmountCents,
  chargedAmountCents = 500,
  currencyCode = "PEN",
  chargeId,
  referenceCode,
  authorizationCode,
  outcomeCode = "AUT0000",
  outcomeMessage = "La operación de venta ha sido autorizada exitosamente.",
  cardBrand = "Visa",
  cardType = "Débito",
  issuerName = "",
  cardMask = "•••• •••• •••• ••••",
  holder = "",
  payerEmail = "pagos@luciana.pe",
  culqiMode = "Producción",
  chargeDateIso,
  actor,
  generatedAt = new Date(),
}) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Culqi - Voucher de pago ${referenceCode || chargeId}`);
  pdf.setAuthor("Culqi Perú · Luciana Gestión de Pagos");
  pdf.setCreator("Luciana Gestión de Pagos");
  pdf.setLanguage("es-PE");
  pdf.setCreationDate(generatedAt);

  const [font, bold] = await Promise.all([
    pdf.embedFont(StandardFonts.Helvetica),
    pdf.embedFont(StandardFonts.HelveticaBold),
  ]);
  const characters = new Set(font.getCharacterSet());
  const clean = (value) =>
    [
      ...String(value ?? "")
        .normalize("NFKC")
        .replace(/\s+/g, " "),
    ]
      .map((c) => (characters.has(c.codePointAt(0)) ? c : "*"))
      .join("");

  const formatPen = (cents) =>
    `${currencyCode === "PEN" ? "S/ " : `${currencyCode} `}` +
    new Intl.NumberFormat("es-PE", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format((cents || 0) / 100);

  const width = 440;
  const height = 650;
  const margin = 28;
  const page = pdf.addPage([width, height]);

  const culqiNavy = rgb(0.05, 0.12, 0.2);
  const culqiTeal = rgb(0.0, 0.63, 0.56);
  const culqiLight = rgb(0.93, 0.98, 0.97);
  const ink = rgb(0.09, 0.14, 0.19);
  const muted = rgb(0.39, 0.45, 0.5);
  const border = rgb(0.86, 0.9, 0.92);
  const badgeBg = rgb(0.85, 0.96, 0.92);

  function wrapLines(value, maxWidth, size = 9.5, weight = bold) {
    const words = clean(value).split(" ");
    const lines = [];
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (weight.widthOfTextAtSize(candidate, size) <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        if (weight.widthOfTextAtSize(word, size) <= maxWidth) {
          current = word;
        } else {
          let chunk = "";
          for (const ch of word) {
            if (chunk && weight.widthOfTextAtSize(chunk + ch, size) > maxWidth) {
              lines.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          current = chunk;
        }
      }
    }
    if (current || !lines.length) lines.push(current);
    return lines;
  }

  // Header band (Culqi official dark navy + teal accent)
  page.drawRectangle({ x: 0, y: height - 92, width, height: 92, color: culqiNavy });
  page.drawRectangle({ x: 0, y: height - 96, width, height: 4, color: culqiTeal });
  page.drawText(clean("CULQI"), {
    x: margin,
    y: height - 42,
    size: 22,
    font: bold,
    color: culqiTeal,
  });
  page.drawText(clean("VOUCHER OFICIAL DE TRANSACCIÓN"), {
    x: margin + 78,
    y: height - 38,
    size: 11,
    font: bold,
    color: rgb(1, 1, 1),
  });
  page.drawText(
    clean(`Comprobante electrónico · Culqi Perú (${culqiMode}) · Luciana`),
    {
      x: margin,
      y: height - 68,
      size: 9.5,
      font,
      color: rgb(0.76, 0.85, 0.89),
    },
  );

  // Approved status + amount card
  const boxTop = height - 112;
  const boxHeight = 96;
  page.drawRectangle({
    x: margin,
    y: boxTop - boxHeight,
    width: width - margin * 2,
    height: boxHeight,
    color: culqiLight,
    borderColor: culqiTeal,
    borderWidth: 1,
  });
  page.drawRectangle({
    x: margin + 14,
    y: boxTop - 28,
    width: 148,
    height: 18,
    color: badgeBg,
  });
  page.drawText(clean(`APROBADA · ${outcomeCode}`), {
    x: margin + 22,
    y: boxTop - 22,
    size: 8.5,
    font: bold,
    color: culqiTeal,
  });
  page.drawText(clean("Importe cobrado en Culqi"), {
    x: margin + 14,
    y: boxTop - 48,
    size: 9,
    font,
    color: muted,
  });
  page.drawText(clean(formatPen(chargedAmountCents)), {
    x: margin + 14,
    y: boxTop - 78,
    size: 24,
    font: bold,
    color: culqiNavy,
  });
  const debtLabel = `Deuda liquidada: ${formatPen(debtAmountCents)}`;
  const debtW = bold.widthOfTextAtSize(clean(debtLabel), 9.5);
  page.drawText(clean(debtLabel), {
    x: width - margin - 14 - debtW,
    y: boxTop - 68,
    size: 9.5,
    font: bold,
    color: culqiTeal,
  });
  const refTag = `Ref: ${referenceCode || chargeId}`;
  const refW = font.widthOfTextAtSize(clean(refTag), 8.5);
  page.drawText(clean(refTag), {
    x: width - margin - 14 - refW,
    y: boxTop - 84,
    size: 8.5,
    font,
    color: muted,
  });

  const chargeDate = chargeDateIso ? new Date(chargeDateIso) : generatedAt;
  const formattedDate = new Intl.DateTimeFormat("es-PE", {
    timeZone: "America/Lima",
    dateStyle: "medium",
    timeStyle: "medium",
  }).format(Number.isNaN(chargeDate.getTime()) ? generatedAt : chargeDate);

  const cardDisplay = [
    cardBrand,
    cardType,
    issuerName ? `(${issuerName})` : "",
    cardMask,
  ]
    .filter(Boolean)
    .join(" · ");

  const sections = [
    {
      title: "DATOS OFICIALES DEL CARGO CULQI",
      rows: [
        ["ID Cargo Culqi", chargeId || "-"],
        ["N° de referencia", referenceCode || "-"],
        ["Cód. autorización", authorizationCode || "-"],
        ["Fecha y hora", `${formattedDate} (Lima)`],
        ["Tarjeta utilizada", cardDisplay],
        ...(holder ? [["Titular", holder]] : []),
        ["Correo comprobante", payerEmail],
        ["Respuesta Culqi", `${outcomeCode} · ${outcomeMessage}`],
      ],
    },
    {
      title: "OBLIGACIÓN LIQUIDADA EN LUCIANA",
      rows: [
        ["Concepto", billTitle],
        ["Proveedor", supplier],
        ["Categoría", category],
        ["Total liquidado", formatPen(debtAmountCents)],
        ["Registrado por", actor],
      ],
    },
  ];

  let y = boxTop - boxHeight - 22;
  const labelX = margin;
  const valueX = margin + 126;
  const valueMaxW = width - margin - valueX;

  for (const section of sections) {
    page.drawText(clean(section.title), {
      x: labelX,
      y,
      size: 8.5,
      font: bold,
      color: culqiTeal,
    });
    y -= 8;
    page.drawLine({
      start: { x: margin, y },
      end: { x: width - margin, y },
      color: border,
      thickness: 0.7,
    });
    y -= 15;
    for (const [label, value] of section.rows) {
      const lines = wrapLines(value, valueMaxW, 9.2, bold);
      page.drawText(clean(label), {
        x: labelX,
        y,
        size: 9.2,
        font,
        color: muted,
      });
      lines.forEach((line, idx) => {
        page.drawText(line, {
          x: valueX,
          y: y - idx * 12,
          size: 9.2,
          font: bold,
          color: ink,
        });
      });
      y -= Math.max(19, lines.length * 12 + 7);
    }
    y -= 8;
  }

  page.drawLine({
    start: { x: margin, y: 40 },
    end: { x: width - margin, y: 40 },
    color: border,
    thickness: 0.6,
  });
  page.drawText(
    clean(
      "Comprobante generado automáticamente desde la respuesta oficial de Culqi API v2.",
    ),
    {
      x: margin,
      y: 26,
      size: 7.8,
      font,
      color: muted,
    },
  );
  page.drawText(clean("Luciana · Gestión de Pagos | Pasarela Culqi Perú"), {
    x: margin,
    y: 14,
    size: 7.8,
    font,
    color: muted,
  });

  return pdf.save();
}
