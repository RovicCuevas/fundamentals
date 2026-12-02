import nodemailer from "nodemailer";

const BADGES = {
  amber: { background: "#fff4d6", foreground: "#8a4b08" },
  blue: { background: "#e8f1ff", foreground: "#1d4ed8" },
  green: { background: "#e8f7ed", foreground: "#166534" },
  red: { background: "#feecec", foreground: "#b42318" },
};

function row(label, value, options = {}) {
  return { label, value, ...options };
}

function formatAppointmentDateTime(date, time, clinicTz) {
  const formattedDate = formatAppointmentDate(date, clinicTz);
  const formattedTime = formatAppointmentTime(time);
  return formattedDate && formattedTime ? `${formattedDate} at ${formattedTime}` : "";
}

function appointmentRows(data) {
  return [
    row("Reference", data.reference),
    row("Date", formatAppointmentDate(data.date, data.clinicTz)),
    row("Time", formatAppointmentTime(data.startTime)),
    row("Dentist", data.dentistName),
    row("Service", data.serviceName),
  ];
}

const APPOINTMENT_TEMPLATES = {
  booking_received: {
    title: "Booking request received",
    badge: "Pending confirmation",
    badgeColor: "amber",
    intro: "We received your appointment request. Our team will confirm it shortly.",
    rows: appointmentRows,
    buttonLabel: "View or change booking",
    buttonPath: "/patient/appointments",
  },
  payment_received: {
    title: "Payment received",
    badge: "Paid",
    badgeColor: "green",
    intro: "Your appointment payment has been received.",
    rows: (data) => [
      row("Reference", data.reference),
      row("Amount paid", formatPhpCentavos(data.amountPaidCentavos)),
      row("Payment method", data.paymentMethod),
      row("Date paid", formatClinicTimestamp(data.paymentPaidAt, data.clinicTz)),
      row("Remaining balance", data.remainingBalanceCentavos > 0
        ? formatPhpCentavos(data.remainingBalanceCentavos)
        : null),
      row("Appointment date", formatAppointmentDate(data.date, data.clinicTz)),
      row("Appointment time", formatAppointmentTime(data.startTime)),
      row("Dentist", data.dentistName),
      row("Service", data.serviceName),
    ],
    buttonLabel: "View or change booking",
    buttonPath: "/patient/appointments",
  },
  appointment_confirmed: {
    title: "Appointment confirmed",
    badge: "Confirmed",
    badgeColor: "green",
    intro: "Your appointment is confirmed. We look forward to seeing you.",
    rows: appointmentRows,
    buttonLabel: "View or change booking",
    buttonPath: "/patient/appointments",
  },
  appointment_rescheduled: {
    title: "Appointment rescheduled",
    badge: "Rescheduled",
    badgeColor: "blue",
    intro: "Your appointment has been rescheduled. The updated appointment details are below.",
    rows: (data) => [
      row("Reference", data.reference),
      row("Previous date and time", formatAppointmentDateTime(
        data.previousDate,
        data.previousStartTime,
        data.clinicTz,
      ), { strikethrough: true }),
      row("New date", formatAppointmentDate(data.date, data.clinicTz)),
      row("New time", formatAppointmentTime(data.startTime)),
      row("Dentist", data.dentistName),
      row("Service", data.serviceName),
    ],
    buttonLabel: "View or change booking",
    buttonPath: "/patient/appointments",
  },
  appointment_cancelled: {
    title: "Appointment cancelled",
    badge: "Cancelled",
    badgeColor: "red",
    intro: "Your appointment has been cancelled.",
    rows: appointmentRows,
    buttonLabel: "View or change booking",
    buttonPath: "/patient/appointments",
  },
  reminder_24h: {
    title: "Appointment reminder",
    badge: "Tomorrow",
    badgeColor: "blue",
    intro: "This is a reminder that your appointment is tomorrow.",
    rows: appointmentRows,
    buttonLabel: "View or change booking",
    buttonPath: "/patient/appointments",
  },
  reminder_2h: {
    title: "Appointment reminder",
    badge: "Today",
    badgeColor: "blue",
    intro: "This is a reminder that your appointment is today.",
    rows: appointmentRows,
    buttonLabel: "View or change booking",
    buttonPath: "/patient/appointments",
  },
  follow_up_reminder: {
    title: "Dental follow-up reminder",
    badge: "Follow-up",
    badgeColor: "blue",
    intro: "Your dentist recommends scheduling a follow-up visit.",
    rows: (data) => [
      row("Reference", data.reference),
      row("Recommended date", formatAppointmentDate(data.recommendedDate, data.clinicTz)),
      row("Service", data.serviceName),
    ],
    buttonLabel: "View or change booking",
    buttonPath: "/patient/appointments",
  },
  appointment_completed: {
    title: "Thank you for your visit",
    badge: "Completed",
    badgeColor: "green",
    intro: "Thank you for visiting our clinic.",
    rows: appointmentRows,
    buttonLabel: "View or change booking",
    buttonPath: "/patient/appointments",
  },
  payment_failed: {
    title: "Payment could not be completed",
    badge: "Payment failed",
    badgeColor: "red",
    intro: "We could not confirm the payment for your appointment.",
    rows: (data) => [
      row("Reference", data.reference),
      row("Deposit amount", formatPhpCentavos(data.depositAmountCentavos)),
      row("Appointment date", formatAppointmentDate(data.date, data.clinicTz)),
      row("Appointment time", formatAppointmentTime(data.startTime)),
      row("Dentist", data.dentistName),
      row("Service", data.serviceName),
    ],
    buttonLabel: "View or change booking",
    buttonPath: "/patient/appointments",
  },
};

const TEMPLATES = {
  ...Object.fromEntries(
    Object.entries(APPOINTMENT_TEMPLATES).map(([name, definition]) => [
      name,
      { kind: "appointment", ...definition },
    ]),
  ),
  password_reset: {
    kind: "text",
    subject: "Reset your SmartCare password",
    body: ({ resetUrl }) => `Use this link to reset your password: ${resetUrl}`,
  },
  password_reset_otp: {
    kind: "text",
    subject: "Your SmartCare password reset code",
    body: ({ otp, expiresAt }) => [
      `Your password reset code is ${otp}.`,
      `This code expires at ${expiresAt} (10 minutes from issue).`,
      "If you didn't request this, please ignore this email.",
    ].join("\n\n"),
  },
  email_verification: {
    kind: "text",
    subject: "Verify your SmartCare email",
    body: ({ verificationUrl }) => `Use this link to verify your email: ${verificationUrl}`,
  },
};

export const APPOINTMENT_EMAIL_TYPES = Object.keys(APPOINTMENT_TEMPLATES);

function cleanText(value) {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const text = String(value).trim();
  if (!text || /^(undefined|null)$/i.test(text)) return null;
  return text;
}

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;",
  })[character]);
}

function validDateParts(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(cleanText(value) ?? "");
  if (!match) return null;
  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const check = new Date(Date.UTC(year, month - 1, day, 12));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) return null;
  return { year, month, day };
}

export function formatAppointmentDate(value, clinicTz = "Asia/Manila") {
  const parts = validDateParts(value);
  if (!parts) return "";
  const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day, 12));
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: clinicTz,
  }).format(date);
}

export function formatAppointmentTime(value) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(cleanText(value) ?? "");
  if (!match) return "";
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return "";
  const hour12 = hour % 12 || 12;
  return `${hour12}:${String(minute).padStart(2, "0")} ${hour >= 12 ? "PM" : "AM"}`;
}

export function formatClinicTimestamp(value, clinicTz = "Asia/Manila") {
  const timestamp = cleanText(value);
  if (!timestamp) return "";
  const normalized = timestamp.includes("T") ? timestamp : timestamp.replace(" ", "T");
  const withZone = /(?:Z|[+-]\d{2}:\d{2})$/i.test(normalized) ? normalized : `${normalized}Z`;
  const date = new Date(withZone);
  if (!Number.isFinite(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hourCycle: "h12",
    timeZone: clinicTz,
  }).format(date);
}

export function formatPhpCentavos(value) {
  if (value === null || value === undefined || value === "") return "";
  const centavos = Number(value);
  if (!Number.isSafeInteger(centavos)) return "";
  const pesos = Math.floor(Math.abs(centavos) / 100);
  const cents = Math.abs(centavos) % 100;
  const formattedPesos = new Intl.NumberFormat("en-PH", { maximumFractionDigits: 0 }).format(pesos);
  return `${centavos < 0 ? "-" : ""}PHP ${formattedPesos}.${String(cents).padStart(2, "0")}`;
}

function firstName(value) {
  return cleanText(value)?.split(/\s+/)[0] ?? "";
}

function renderAppointmentEmail(template, data, config) {
  const definition = APPOINTMENT_TEMPLATES[template];
  if (!definition) throw new Error(`Unknown appointment email template: ${template}`);
  const reference = cleanText(data.reference);
  if (!reference) throw new Error(`Appointment email ${template} requires a reference`);

  const clinicName = cleanText(config.notificationFromName);
  const greetingName = firstName(data.patientName);
  const greeting = greetingName ? `Hello ${greetingName},` : "Hello,";
  const rows = definition.rows(data)
    .map((item) => ({ ...item, label: cleanText(item.label), value: cleanText(item.value) }))
    .filter((item) => item.label && item.value);
  const badgeColors = BADGES[definition.badgeColor];
  const manageUrl = config.frontendUrl
    ? new URL(definition.buttonPath, config.frontendUrl).toString()
    : null;
  if (manageUrl && !["http:", "https:"].includes(new URL(manageUrl).protocol)) {
    throw new Error("Appointment email booking URL must use HTTP or HTTPS");
  }
  const subject = `${definition.title} · ${reference}`;
  const textRows = rows.map((item) => `${item.label}: ${item.value}`);
  const text = [
    greeting,
    "",
    definition.intro,
    "",
    ...textRows,
    "",
    ...(manageUrl ? [`${definition.buttonLabel}: ${manageUrl}`, ""] : []),
    clinicName ? `This is an automated message from ${clinicName}.` : "This is an automated message.",
  ].join("\n");
  const htmlRows = rows.map((item) => {
    const safeValue = escapeHtml(item.value);
    const valueHtml = item.strikethrough ? `<s>${safeValue}</s>` : safeValue;
    return `<tr>
      <td style="padding:10px 12px;border-bottom:1px solid #e8edf2;color:#64748b;font-size:14px;vertical-align:top;">${escapeHtml(item.label)}</td>
      <td style="padding:10px 12px;border-bottom:1px solid #e8edf2;color:#172033;font-size:14px;font-weight:600;vertical-align:top;">${valueHtml}</td>
    </tr>`;
  }).join("");
  const buttonHtml = manageUrl
    ? `<tr><td style="padding:24px 24px 8px;text-align:center;">
        <a href="${escapeHtml(manageUrl)}" style="display:inline-block;padding:12px 20px;border-radius:6px;background:#155eef;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;">${escapeHtml(definition.buttonLabel)}</a>
      </td></tr>`
    : "";
  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px 12px;background:#f4f6f8;font-family:Arial,Helvetica,sans-serif;color:#172033;">
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-collapse:collapse;">
      <tr><td align="center">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="560" style="width:100%;max-width:560px;border-collapse:separate;border-spacing:0;background:#ffffff;border:1px solid #e5e9ef;border-radius:10px;overflow:hidden;">
          <tr><td style="padding:24px 24px 16px;">
            ${clinicName ? `<div style="font-size:13px;font-weight:700;letter-spacing:.04em;color:#526174;">${escapeHtml(clinicName)}</div>` : ""}
            <h1 style="margin:12px 0 12px;font-size:22px;line-height:1.3;color:#172033;">${escapeHtml(definition.title)}</h1>
            <span style="display:inline-block;padding:5px 10px;border-radius:999px;background:${badgeColors.background};color:${badgeColors.foreground};font-size:12px;font-weight:700;">${escapeHtml(definition.badge)}</span>
            <p style="margin:18px 0 0;font-size:15px;line-height:1.55;">${escapeHtml(greeting)}</p>
            <p style="margin:8px 0 0;font-size:15px;line-height:1.55;color:#344054;">${escapeHtml(definition.intro)}</p>
          </td></tr>
          <tr><td style="padding:0 24px;">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-collapse:collapse;border-top:1px solid #e8edf2;">
              ${htmlRows}
            </table>
          </td></tr>
          ${buttonHtml}
          <tr><td style="padding:20px 24px 24px;color:#667085;font-size:12px;line-height:1.5;">
            ${clinicName ? `<div style="font-weight:600;color:#526174;">${escapeHtml(clinicName)}</div>` : ""}
            <div>This is an automated message. Please do not reply to this email.</div>
          </td></tr>
        </table>
      </td></tr>
    </table>
  </body>
</html>`;
  return { subject, text, html };
}

export function renderNotificationEmail(template, data = {}, config = {}) {
  const definition = TEMPLATES[template];
  if (!definition) throw new Error(`Unknown notification template: ${template}`);
  if (definition.kind === "appointment") {
    return renderAppointmentEmail(template, data, config);
  }
  return {
    subject: definition.subject,
    text: definition.body(data),
    html: null,
  };
}

function loadAppointmentEmailData(db, appointmentId) {
  const record = db.prepare(
    `SELECT a.reference, a.date, a.start_time,
            p.full_name AS patient_name,
            du.full_name AS dentist_name,
            s.name AS service_name, s.price_php,
            ap.amount_centavos AS expected_deposit_centavos,
            ap.paid_at AS payment_paid_at,
            pt.status AS transaction_status, pt.amount_paid_centavos,
            pt.paid_at AS transaction_paid_at,
            cp.amount_centavos AS counter_paid_centavos
     FROM appointments a
     JOIN patients p ON p.id = a.patient_id
     LEFT JOIN dentists d ON d.id = a.dentist_id
     LEFT JOIN users du ON du.id = d.user_id
     LEFT JOIN services s ON s.id = a.service_id
     LEFT JOIN appointment_payments ap ON ap.appointment_id = a.id
     LEFT JOIN payment_transactions pt ON pt.appointment_id = a.id
     LEFT JOIN appointment_counter_payments cp ON cp.appointment_id = a.id
     WHERE a.id = ?`,
  ).get(appointmentId);
  if (!record) throw new Error("Appointment notification data could not be loaded");

  const servicePricePhp = record.price_php === null || record.price_php === undefined
    ? Number.NaN
    : Number(record.price_php);
  const serviceValueCentavos = Number.isSafeInteger(servicePricePhp) &&
    Number.isSafeInteger(servicePricePhp * 100)
    ? servicePricePhp * 100
    : null;
  const transactionAmountCentavos = record.amount_paid_centavos === null || record.amount_paid_centavos === undefined
    ? Number.NaN
    : Number(record.amount_paid_centavos);
  const amountPaidCentavos = record.transaction_status === "paid" &&
    Number.isSafeInteger(transactionAmountCentavos)
    ? transactionAmountCentavos
    : null;
  const counterPaidCentavos = record.counter_paid_centavos === null || record.counter_paid_centavos === undefined
    ? 0
    : Number(record.counter_paid_centavos);
  const depositValue = record.expected_deposit_centavos ?? record.amount_paid_centavos;
  const depositAmountCentavos = depositValue === null || depositValue === undefined
    ? null
    : Number(depositValue);
  const remainingBalanceCentavos = Number.isSafeInteger(serviceValueCentavos) &&
    Number.isSafeInteger(amountPaidCentavos) && Number.isSafeInteger(counterPaidCentavos)
    ? Math.max(0, serviceValueCentavos - amountPaidCentavos - counterPaidCentavos)
    : null;

  return {
    reference: record.reference,
    patientName: record.patient_name,
    date: record.date,
    startTime: record.start_time,
    dentistName: record.dentist_name,
    serviceName: record.service_name,
    amountPaidCentavos,
    depositAmountCentavos,
    paymentPaidAt: record.transaction_paid_at ?? record.payment_paid_at,
    remainingBalanceCentavos,
  };
}

function mergeAppointmentData(db, appointmentId, data) {
  const loaded = appointmentId === null ? {} : loadAppointmentEmailData(db, appointmentId);
  return {
    reference: loaded.reference ?? data.reference,
    patientName: loaded.patientName ?? data.patientName ?? data.patient_name,
    date: loaded.date ?? data.date,
    startTime: loaded.startTime ?? data.startTime ?? data.start_time,
    dentistName: loaded.dentistName ?? data.dentistName ?? data.dentist_name,
    serviceName: loaded.serviceName ?? data.serviceName ?? data.service_name,
    amountPaidCentavos: loaded.amountPaidCentavos ?? data.amountPaidCentavos,
    depositAmountCentavos: loaded.depositAmountCentavos ?? data.depositAmountCentavos,
    paymentMethod: data.paymentMethod,
    paymentPaidAt: loaded.paymentPaidAt ?? data.paymentPaidAt,
    remainingBalanceCentavos: loaded.remainingBalanceCentavos ?? data.remainingBalanceCentavos,
    previousDate: data.previousDate,
    previousStartTime: data.previousStartTime,
    recommendedDate: data.recommendedDate,
    clinicTz: data.clinicTz,
  };
}

function recipientFor(db, userId) {
  return db.prepare("SELECT email, phone FROM users WHERE id = ? AND active = 1").get(userId);
}

function consoleProvider({ channel, subject }) {
  console.info("[notification]", { channel, subject });
}

async function brevoFailureMessage(status, responseText) {
  let details = "";
  try {
    const payload = responseText ? JSON.parse(responseText) : null;
    const code = typeof payload?.code === "string" ? payload.code : "";
    const message = typeof payload?.message === "string" ? payload.message : "";
    details = [code, message].filter(Boolean).join(": ");
  } catch {
    // Brevo may return an empty or non-JSON error body.
  }
  const safeDetails = details.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 240);
  return `Brevo API returned HTTP ${status}${safeDetails ? `: ${safeDetails}` : ""}`;
}

function createBrevoApiProvider(config) {
  return async ({ recipient, subject, text }) => {
    const controller = new AbortController();
    const timeoutMs = Number.isInteger(config.brevoTimeoutMs) && config.brevoTimeoutMs >= 1000
      ? config.brevoTimeoutMs
      : 15_000;
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(config.brevoApiUrl, {
        method: "POST",
        headers: { "accept": "application/json", "api-key": config.brevoApiKey, "content-type": "application/json" },
        body: JSON.stringify({
          sender: { email: config.notificationFromEmail, name: config.notificationFromName },
          to: [{ email: recipient }],
          subject,
          textContent: text,
        }),
        signal: controller.signal,
      });
      const responseText = await response.text();
      if (!response.ok) {
        throw new Error(await brevoFailureMessage(response.status, responseText));
      }
    } catch (error) {
      if (error?.name === "AbortError") {
        throw new Error("Brevo API request timed out");
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  };
}

function createBrevoSmtpProvider(config) {
  const transport = nodemailer.createTransport({
    host: config.brevoSmtpHost,
    port: config.brevoSmtpPort,
    secure: config.brevoSmtpPort === 465,
    auth: { user: config.brevoSmtpUser, pass: config.brevoSmtpPassword },
  });
  return async ({ recipient, subject, text, html }) => {
    if (!config.brevoSmtpUser || !config.brevoSmtpPassword || !config.notificationFromEmail) {
      throw new Error("Brevo SMTP is not configured for appointment notifications");
    }
    await transport.sendMail({
      from: { address: config.notificationFromEmail, name: config.notificationFromName },
      to: recipient,
      subject,
      text,
      ...(html ? { html } : {}),
    });
  };
}

export function createNotifier({ db, config = {}, provider } = {}) {
  if (!db) throw new Error("Notifier requires a database");
  const providerMode = config.notificationProvider ?? "console";
  console.info("[notifications] runtime", {
    provider: providerMode,
    notificationFromName: config.notificationFromName ?? "",
  });
  const configuredProvider = config.notificationProvider === "brevo-api"
    ? createBrevoApiProvider(config)
    : config.notificationProvider === "brevo-smtp"
      ? createBrevoSmtpProvider(config)
      : consoleProvider;
  const appointmentProvider = provider ?? configuredProvider;
  const sendProvider = provider ?? configuredProvider;

  return {
    async send({ userId, appointmentId = null, template, dedupeKey, data = {}, channel = "email" }) {
      const definition = TEMPLATES[template];
      if (!definition) throw new Error(`Unknown notification template: ${template}`);
      const recipient = recipientFor(db, userId);
      if (!recipient) return false;
      const address = channel === "sms" ? recipient.phone : recipient.email;
      if (!address) return false;
      const key = dedupeKey ?? `${appointmentId ? `appointment:${appointmentId}` : `user:${userId}`}:${template}:${channel}`;
      const claim = db.prepare(
        `INSERT INTO notification_log
         (appointment_id, user_id, channel, template, recipient, dedupe_key, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'sending', datetime('now'))
         ON CONFLICT(dedupe_key) DO NOTHING`,
      ).run(appointmentId, userId, channel, template, address, key);
      let claimed = claim.changes === 1;
      if (!claimed) {
        claimed = db.prepare(
          `UPDATE notification_log
           SET status = 'sending', created_at = datetime('now'), sent_at = NULL
           WHERE dedupe_key = ? AND status = 'failed'`,
        ).run(key).changes === 1;
      }
      if (!claimed) return false;

      try {
        const appointmentData = definition.kind === "appointment"
          ? { ...mergeAppointmentData(db, appointmentId, data), clinicTz: config.clinicTz }
          : data;
        const content = renderNotificationEmail(template, appointmentData, config);
        const sender = definition.kind === "appointment" ? appointmentProvider : sendProvider;
        await sender({
          channel,
          recipient: address,
          subject: content.subject,
          body: content.text,
          text: content.text,
          html: content.html,
          template,
          appointmentId,
          dedupeKey: key,
        });
      } catch (error) {
        db.prepare(
          "UPDATE notification_log SET status = 'failed' WHERE dedupe_key = ? AND status = 'sending'",
        ).run(key);
        if (definition.kind === "appointment") {
          console.error("Could not send appointment notification", {
            appointmentId,
            template,
            error: error instanceof Error ? error.message : String(error),
          });
          return false;
        }
        const detail = error instanceof Error &&
          (error.message.startsWith("Brevo API returned HTTP ") ||
            error.message === "Brevo API request timed out" ||
            error.message === "Brevo SMTP is not configured for appointment notifications")
          ? error.message
          : "provider or template error";
        throw new Error(`Notification delivery failed for ${template}: ${detail}`, { cause: error });
      }
      db.prepare(
        "UPDATE notification_log SET status = 'sent', sent_at = datetime('now') WHERE dedupe_key = ? AND status = 'sending'",
      ).run(key);
      return true;
    },
  };
}

export { TEMPLATES };
