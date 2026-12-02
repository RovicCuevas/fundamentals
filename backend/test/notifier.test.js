import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { createApp } from "../src/app.js";
import { openDb } from "../src/db.js";
import {
  APPOINTMENT_EMAIL_TYPES,
  formatAppointmentDate,
  formatAppointmentTime,
  formatClinicTimestamp,
  formatPhpCentavos,
  renderNotificationEmail,
} from "../src/services/notifier.js";

const config = {
  clinicTz: "Asia/Manila",
  frontendUrl: "https://smartcare.example.test",
  notificationFromName: "SmartCare Dental Clinic",
};

const appointment = {
  reference: "SC-TEST-204",
  patientName: "Taylor Sample",
  date: "2026-12-29",
  startTime: "08:00",
  dentistName: "Dr. Test Dentist",
  serviceName: "Routine dental visit",
  amountPaidCentavos: 150000,
  depositAmountCentavos: 150000,
  paymentPaidAt: "2026-12-28 16:05:00",
  remainingBalanceCentavos: 150000,
  recommendedDate: "2027-01-12",
  clinicTz: "Asia/Manila",
};

test("clinic-local date and time formatting does not shift appointment dates", () => {
  assert.equal(formatAppointmentDate("2026-12-29", "Asia/Manila"), "Tuesday, December 29, 2026");
  assert.equal(formatAppointmentTime("08:00"), "8:00 AM");
  assert.equal(
    formatClinicTimestamp("2026-12-28 16:05:00", "Asia/Manila"),
    "Tuesday, December 29, 2026 at 12:05 AM",
  );
  assert.equal(formatPhpCentavos(150000), "PHP 1,500.00");
});

test("each appointment email renders HTML and plain text with its expected badge and rows", () => {
  const expected = {
    booking_received: ["Pending confirmation", "Date:", "Time:"],
    payment_received: ["Paid", "Amount paid:", "Date paid:", "Remaining balance:"],
    appointment_confirmed: ["Confirmed", "Dentist:", "Service:"],
    appointment_rescheduled: ["Rescheduled", "Previous date and time:", "New date:", "New time:"],
    appointment_cancelled: ["Cancelled", "Date:", "Time:"],
    reminder_24h: ["Tomorrow", "Date:", "Dentist:"],
    reminder_2h: ["Today", "Date:", "Dentist:"],
    follow_up_reminder: ["Follow-up", "Recommended date:"],
    appointment_completed: ["Completed", "Service:"],
    payment_failed: ["Payment failed", "Deposit amount:"],
  };
  assert.deepEqual([...APPOINTMENT_EMAIL_TYPES].sort(), Object.keys(expected).sort());

  for (const [template, [badge, ...rows]] of Object.entries(expected)) {
    const data = template === "appointment_rescheduled"
      ? { ...appointment, previousDate: "2026-12-28", previousStartTime: "14:30" }
      : appointment;
    const email = renderNotificationEmail(template, data, config);
    assert.match(email.subject, new RegExp(` · ${appointment.reference}$`));
    assert.ok(email.html.includes(badge), `${template} should render the ${badge} badge`);
    assert.ok(email.text.includes(`${appointment.reference}`));
    assert.ok(email.html.includes("View or change booking"));
    for (const label of rows) {
      assert.ok(email.text.includes(label), `${template} should include ${label}`);
    }
  }
});

test("missing optional fields hide their rows without printing nullish values", () => {
  const email = renderNotificationEmail("appointment_confirmed", {
    reference: "SC-OPTIONAL-1",
  }, {});
  const paymentEmail = renderNotificationEmail("payment_received", {
    reference: "SC-OPTIONAL-1",
  }, {});
  const rescheduleEmail = renderNotificationEmail("appointment_rescheduled", {
    reference: "SC-OPTIONAL-1",
    date: "2026-12-29",
    startTime: "08:00",
  }, {});
  assert.doesNotMatch(email.text, /Date:|Time:|Dentist:|Service:/);
  assert.doesNotMatch(paymentEmail.text, /Amount paid:|Payment method:|Date paid:|Remaining balance:/);
  assert.doesNotMatch(rescheduleEmail.text, /Previous date and time:/);
  assert.doesNotMatch(email.html, /undefined|null/);
  assert.doesNotMatch(email.text, /undefined|null/);
  assert.equal(formatPhpCentavos(null), "");
});

test("dynamic patient names are escaped in HTML", () => {
  const email = renderNotificationEmail("booking_received", {
    ...appointment,
    patientName: '<script>alert("x")</script> Smith',
  }, config);
  assert.match(email.html, /Hello &lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt;,/);
  assert.doesNotMatch(email.html, /<script>/);
  assert.match(email.text, /Hello <script>alert\("x"\)<\/script>,/);
});

test("rescheduled email contains both the previous and new appointment date and time", () => {
  const email = renderNotificationEmail("appointment_rescheduled", {
    ...appointment,
    previousDate: "2026-12-28",
    previousStartTime: "14:30",
  }, config);
  assert.match(email.text, /Previous date and time: Monday, December 28, 2026 at 2:30 PM/);
  assert.match(email.text, /New date: Tuesday, December 29, 2026/);
  assert.match(email.text, /New time: 8:00 AM/);
  assert.match(email.html, /<s>Monday, December 28, 2026 at 2:30 PM<\/s>/);
});

test("SQLite upgrades the notification log to support concurrent-send reservations", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "smartcare-notifier-"));
  const file = path.join(directory, "test.sqlite");
  try {
    const original = openDb(file);
    original.exec(`
      DELETE FROM schema_migrations WHERE id = '20261201_notification_log_sending_state';
      DROP INDEX idx_notification_log_appointment;
      ALTER TABLE notification_log RENAME TO notification_log_sending;
      CREATE TABLE notification_log (
        id INTEGER PRIMARY KEY,
        appointment_id INTEGER REFERENCES appointments(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        channel TEXT NOT NULL CHECK (channel IN ('email','sms')),
        template TEXT NOT NULL,
        recipient TEXT NOT NULL,
        dedupe_key TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL CHECK (status IN ('sent','failed')),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        sent_at TEXT
      );
      DROP TABLE notification_log_sending;
      CREATE INDEX idx_notification_log_appointment ON notification_log(appointment_id, template);
    `);
    original.close();

    const migrated = openDb(file);
    const table = migrated.prepare(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'notification_log'",
    ).get();
    assert.match(table.sql, /'sending'/);
    assert.ok(migrated.prepare(
      "SELECT 1 FROM schema_migrations WHERE id = '20261201_notification_log_sending_state'",
    ).get());
    migrated.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("database-backed appointment email rendering", () => {
  const delivered = [];
  let app;

  before(() => {
    app = createApp({
      dbPath: ":memory:",
      seedOnStart: true,
      demoMode: true,
      jwtSecret: "t".repeat(40),
      faceDescriptorKey: "a".repeat(64),
      notificationProvider: (message) => delivered.push(message),
    });
  });

  after(async () => {
    await app.close();
  });

  test("payment email uses appointment and payment records and sends both MIME alternatives", async () => {
    const db = app.app.db;
    const patient = db.prepare(
      `SELECT p.id AS patient_id, p.user_id
       FROM patients p
       JOIN users u ON u.id = p.user_id
       WHERE u.active = 1 AND u.email IS NOT NULL
       ORDER BY p.id LIMIT 1`,
    ).get();
    const dentist = db.prepare(
      `SELECT d.id
       FROM dentists d
       JOIN users u ON u.id = d.user_id
       WHERE d.active = 1 AND u.active = 1
       ORDER BY d.id LIMIT 1`,
    ).get();
    const service = db.prepare("SELECT id, name, price_php FROM services WHERE active = 1 ORDER BY id LIMIT 1").get();
    assert.ok(patient?.user_id);
    assert.ok(dentist?.id);
    assert.ok(service?.id);

    const appointmentId = Number(db.prepare(
      `INSERT INTO appointments
       (reference, patient_id, dentist_id, service_id, date, start_time, end_time, status, source)
       VALUES (?, ?, ?, ?, '2099-12-29', '08:00', '09:00', 'confirmed', 'walk_in')`,
    ).run("SC-EMAIL-TEST-1", patient.patient_id, dentist.id, service.id).lastInsertRowid);
    const paidCentavos = Math.floor(Number(service.price_php) * 50);
    db.prepare(
      `INSERT INTO appointment_payments
       (appointment_id, provider_checkout_id, checkout_url, amount_centavos, status, paid_at)
       VALUES (?, ?, ?, ?, 'paid', '2026-12-28 16:05:00')`,
    ).run(appointmentId, "checkout-email-test", "https://checkout.example.test", paidCentavos);
    db.prepare(
      `INSERT INTO payment_transactions
       (appointment_id, provider_checkout_id, amount_paid_centavos, status, paid_at)
       VALUES (?, ?, ?, 'paid', '2026-12-28 16:05:00')`,
    ).run(appointmentId, "checkout-email-test", paidCentavos);

    assert.equal(await app.app.notifier.send({
      userId: patient.user_id,
      appointmentId,
      template: "payment_received",
      dedupeKey: "appointment-email-db-test",
    }), true);
    const email = delivered.find((message) => message.template === "payment_received");
    const appointmentTotalCentavos = Number(service.price_php) * 100;
    assert.ok(email);
    assert.equal(email.subject, "Payment received · SC-EMAIL-TEST-1");
    assert.equal(email.html.includes("SC-EMAIL-TEST-1"), true);
    assert.equal(email.text.includes(formatPhpCentavos(paidCentavos)), true);
    assert.equal(email.text.includes(formatPhpCentavos(appointmentTotalCentavos - paidCentavos)), true);
    assert.equal(email.text.includes("Payment method:"), false);
    assert.equal(typeof email.html, "string");
    assert.equal(typeof email.text, "string");
    assert.equal(
      db.prepare("SELECT status FROM notification_log WHERE dedupe_key = ?").get("appointment-email-db-test").status,
      "sent",
    );
  });

  test("concurrent delivery attempts reserve one deduplication key", async () => {
    const user = app.app.db.prepare(
      "SELECT id FROM users WHERE role = 'patient' AND active = 1 ORDER BY id LIMIT 1",
    ).get();
    const message = {
      userId: user.id,
      template: "booking_received",
      dedupeKey: "appointment-email-concurrent-test",
      data: {
        reference: "SC-EMAIL-CONCURRENT",
        date: "2026-12-29",
        startTime: "08:00",
      },
    };
    const results = await Promise.all([
      app.app.notifier.send(message),
      app.app.notifier.send(message),
    ]);
    assert.deepEqual(results.sort(), [false, true]);
    assert.equal(
      delivered.filter((item) => item.dedupeKey === message.dedupeKey).length,
      1,
    );
    assert.equal(
      app.app.db.prepare("SELECT status FROM notification_log WHERE dedupe_key = ?")
        .get(message.dedupeKey).status,
      "sent",
    );
  });
});
