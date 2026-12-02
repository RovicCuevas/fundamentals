import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
import { addDays, clinicNow } from "../src/lib/time.js";
import { formatAppointmentDate, formatAppointmentTime } from "../src/services/notifier.js";
import { getDaySlots } from "../src/services/scheduling.js";

let app;
let base;
let adminToken;
let patientToken;
let patient;
let dentist;
let service;
const delivered = [];

async function request(method, route, { token, body } = {}) {
  const response = await fetch(`${base}${route}`, {
    method,
    headers: {
      ...(body ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

function insertAppointment({ reference, date, startTime, endTime, status, source }) {
  return Number(app.app.db.prepare(
    `INSERT INTO appointments
     (reference, patient_id, dentist_id, service_id, date, start_time, end_time, status, source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    reference,
    patient.patient_id,
    dentist.id,
    service.id,
    date,
    startTime,
    endTime,
    status,
    source,
  ).lastInsertRowid);
}

describe("appointment email triggers", { concurrency: false }, () => {
  before(async () => {
    app = createApp({
      dbPath: ":memory:",
      seedOnStart: true,
      demoMode: true,
      jwtSecret: "t".repeat(40),
      faceDescriptorKey: "a".repeat(64),
      notificationProvider: (message) => delivered.push(message),
    });
    await new Promise((resolve) => app.server.listen(0, resolve));
    base = `http://localhost:${app.server.address().port}`;
    adminToken = (await request("POST", "/api/auth/demo-login", { body: { role: "admin" } })).body.token;
    patientToken = (await request("POST", "/api/auth/demo-login", { body: { role: "patient" } })).body.token;
    patient = app.app.db.prepare(
      `SELECT p.id AS patient_id, p.user_id
       FROM patients p
       JOIN users u ON u.id = p.user_id
       WHERE u.email = 'maria.santos@smartcare.test' AND u.active = 1`,
    ).get();
    dentist = app.app.db.prepare(
      `SELECT d.id
       FROM dentists d
       JOIN users u ON u.id = d.user_id
       WHERE d.active = 1 AND u.active = 1
       ORDER BY d.id LIMIT 1`,
    ).get();
    service = app.app.db.prepare(
      "SELECT id FROM services WHERE active = 1 ORDER BY id LIMIT 1",
    ).get();
  });

  after(async () => {
    await app.close();
  });

  test("first transition to completed sends an HTML and plain-text email", async () => {
    const yesterday = addDays(clinicNow(app.app.config).date, -1);
    const appointmentId = insertAppointment({
      reference: "SC-EMAIL-COMPLETED",
      date: yesterday,
      startTime: "08:00",
      endTime: "09:00",
      status: "confirmed",
      source: "walk_in",
    });
    const response = await request("PATCH", `/api/appointments/${appointmentId}/status`, {
      token: adminToken,
      body: { status: "completed" },
    });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const email = delivered.find((message) =>
      message.template === "appointment_completed" && message.appointmentId === appointmentId);
    assert.ok(email);
    assert.match(email.subject, /^Thank you for your visit · SC-EMAIL-COMPLETED$/);
    assert.ok(email.html.includes("Completed"));
    assert.ok(email.text.includes("Service:"));
  });

  test("reschedule email includes the appointment date and time before the change", async () => {
    let date = addDays(clinicNow(app.app.config).date, 7);
    let openSlots = [];
    for (let offset = 0; offset < 21 && openSlots.length < 2; offset += 1) {
      date = addDays(clinicNow(app.app.config).date, 7 + offset);
      openSlots = getDaySlots(app.app, {
        dentistId: dentist.id,
        date,
        durationMin: 60,
      }).slots.filter((slot) => slot.available);
    }
    assert.ok(openSlots.length >= 2, "seeded schedule should have two open slots");
    const previousSlot = openSlots[0];
    const newSlot = openSlots[1];
    const appointmentId = insertAppointment({
      reference: "SC-EMAIL-RESCHEDULE",
      date,
      startTime: previousSlot.startTime,
      endTime: previousSlot.endTime,
      status: "confirmed",
      source: "walk_in",
    });
    const response = await request("POST", `/api/appointments/${appointmentId}/reschedule`, {
      token: adminToken,
      body: { date, startTime: newSlot.startTime, dentistId: dentist.id },
    });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const email = delivered.find((message) =>
      message.template === "appointment_rescheduled" && message.appointmentId === appointmentId);
    assert.ok(email);
    assert.ok(email.text.includes(
      `Previous date and time: ${formatAppointmentDate(date)} at ${formatAppointmentTime(previousSlot.startTime)}`,
    ));
    assert.ok(email.text.includes(`New time: ${formatAppointmentTime(newSlot.startTime)}`));
  });

  test("patient payment abandonment sends one cancellation email", async () => {
    const date = addDays(clinicNow(app.app.config).date, 10);
    const appointmentId = insertAppointment({
      reference: "SC-EMAIL-ABANDONED",
      date,
      startTime: "10:00",
      endTime: "11:00",
      status: "pending",
      source: "online_portal",
    });
    const response = await request("POST", `/api/appointments/${appointmentId}/abandon-payment`, {
      token: patientToken,
    });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const email = delivered.find((message) =>
      message.template === "appointment_cancelled" && message.appointmentId === appointmentId);
    assert.ok(email);
    assert.match(email.subject, /^Appointment cancelled · SC-EMAIL-ABANDONED$/);
    assert.equal(
      app.app.db.prepare(
        "SELECT status FROM notification_log WHERE dedupe_key = ?",
      ).get(`appointment:${appointmentId}:cancelled:payment-abandoned`).status,
      "sent",
    );
  });
});
