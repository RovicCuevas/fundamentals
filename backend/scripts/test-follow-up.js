import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import { sendFollowUpReminders } from "../src/services/follow-up.js";

const db = new DatabaseSync(":memory:");

db.exec(`
  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    active INTEGER,
    notification_opt_out INTEGER,
    email_verified_at TEXT
  );

  CREATE TABLE patients (
    id INTEGER PRIMARY KEY,
    user_id INTEGER,
    full_name TEXT
  );

  CREATE TABLE appointments (
    id INTEGER PRIMARY KEY,
    patient_id INTEGER,
    service_id INTEGER,
    date TEXT,
    status TEXT,
    follow_up_id INTEGER
  );

  CREATE TABLE appointment_follow_ups (
    id INTEGER PRIMARY KEY,
    appointment_id INTEGER,
    recommended_date TEXT,
    status TEXT
  );

  CREATE TABLE notification_log (
    dedupe_key TEXT PRIMARY KEY,
    status TEXT,
    created_at TEXT
  );

  INSERT INTO users
  VALUES (1, 1, 0, '2026-11-29');

  INSERT INTO patients
  VALUES (1, 1, 'Test Patient');

  INSERT INTO appointments
  VALUES (1, 1, 1, '2027-01-02', 'completed', NULL);

  INSERT INTO appointment_follow_ups
  VALUES (1, 1, '2027-02-01', 'active');
`);

const sentEmails = [];

const notifier = {
  async send(message) {
    sentEmails.push(message);

    db.prepare(`
      INSERT INTO notification_log
      (dedupe_key, status, created_at)
      VALUES (?, 'sent', datetime('now'))
    `).run(message.dedupeKey);
  },
};

const config = {
  clinicTz: "Asia/Manila",
  frontendUrl: "http://localhost:3000",
  clock: () => new Date("2027-01-25T10:00:00+08:00"),
};

async function runTest(name, bookingStatus, expectedEmails, followUpStatus = "active") {
  sentEmails.length = 0;

  db.exec(`
    DELETE FROM notification_log;
    DELETE FROM appointments WHERE id = 2;
  `);

  db.prepare(`
    UPDATE appointment_follow_ups
    SET status = ?
    WHERE id = 1
  `).run(followUpStatus);

  if (bookingStatus) {
    db.prepare(`
      INSERT INTO appointments
      VALUES (2, 1, 1, '2027-02-01', ?, 1)
    `).run(bookingStatus);
  }

  await sendFollowUpReminders({
    db,
    notifier,
    config,
  });

  assert.equal(
    sentEmails.length,
    expectedEmails,
    `${name}: unexpected number of reminders`
  );

  console.log(`PASS: ${name}`);
}

try {
  await runTest("No booking - send reminder", null, 1);

  await runTest("Pending booking - suppress reminder", "pending", 0);

  await runTest("Confirmed booking - suppress reminder", "confirmed", 0);

  await runTest("Cancelled booking - resume reminder", "cancelled", 1);

  await runTest("Declined booking - resume reminder", "declined", 1);

  await runTest("No-show booking - resume reminder", "no_show", 1);

  await runTest("Completed booking - suppress reminder", "completed", 0);

  await runTest("Completed recommendation - stop reminder", null, 0, "completed");

  console.log("\nALL 8 TESTS PASSED!");
} finally {
  db.close();
}