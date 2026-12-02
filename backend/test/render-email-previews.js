import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  APPOINTMENT_EMAIL_TYPES,
  escapeHtml,
  renderNotificationEmail,
} from "../src/services/notifier.js";

const config = {
  clinicTz: "Asia/Manila",
  frontendUrl: "https://smartcare.example.test",
  notificationFromName: "SmartCare Dental Clinic",
};
const fixture = {
  reference: "SC-PREVIEW-204",
  patientName: "Taylor Sample",
  date: "2026-12-29",
  startTime: "08:00",
  dentistName: "Dr. Sample Dentist",
  serviceName: "Routine dental visit",
  amountPaidCentavos: 150000,
  depositAmountCentavos: 150000,
  paymentPaidAt: "2026-12-28 16:05:00",
  remainingBalanceCentavos: 150000,
  recommendedDate: "2027-01-12",
  previousDate: "2026-12-22",
  previousStartTime: "14:30",
  clinicTz: "Asia/Manila",
};

const cards = APPOINTMENT_EMAIL_TYPES.map((template) => {
  const email = renderNotificationEmail(template, fixture, config);
  return `<section>
    <h2>${escapeHtml(template)}</h2>
    <p class="subject">${escapeHtml(email.subject)}</p>
    <iframe title="${escapeHtml(template)}" srcdoc="${escapeHtml(email.html)}"></iframe>
    <details><summary>Plain-text version</summary><pre>${escapeHtml(email.text)}</pre></details>
  </section>`;
}).join("\n");
const gallery = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Appointment email previews</title>
    <style>
      body { margin: 0; padding: 24px; background: #edf1f5; color: #172033; font: 14px Arial, sans-serif; }
      main { max-width: 900px; margin: auto; }
      section { margin: 0 0 24px; padding: 20px; background: white; border: 1px solid #dfe5ec; border-radius: 8px; }
      h2 { margin: 0 0 6px; font-size: 18px; }
      .subject { color: #526174; }
      iframe { display: block; width: 100%; height: 660px; border: 1px solid #dfe5ec; }
      details { margin-top: 12px; }
      pre { white-space: pre-wrap; overflow-wrap: anywhere; }
    </style>
  </head>
  <body><main><h1>Appointment email previews</h1>${cards}</main></body>
</html>`;
const directory = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");
fs.mkdirSync(directory, { recursive: true });
const output = path.join(directory, "appointment-email-previews.html");
fs.writeFileSync(output, gallery, "utf8");
console.info(`Rendered ${APPOINTMENT_EMAIL_TYPES.length} appointment email previews to ${output}`);
