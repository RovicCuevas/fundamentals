import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
import { addDays, clinicNow, weekdayOf } from "../src/lib/time.js";

const app = createApp({
  dbPath: ":memory:",
  seedOnStart: true,
  demoMode: true,
  jwtSecret: "t".repeat(40),
  faceDescriptorKey: "a".repeat(64),
  port: 0,
  bootstrapAdminEmail: "bootstrap-admin@example.test",
  bootstrapAdminPassword: "BootstrapAdmin123!",
  payMongoSecretKey: "",
  payMongoWebhookSecret: "whsec_mock",
  notificationProvider: () => {},
});

let base;

async function request(method, path, token, body) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

function futureWorkday() {
  let date = addDays(clinicNow(app.app.config).date, 7);
  while (![2, 3, 4, 5].includes(weekdayOf(date))) date = addDays(date, 1);
  return date;
}

await new Promise((resolve) => app.server.listen(0, resolve));
base = `http://localhost:${app.server.address().port}`;

after(async () => {
  await app.close();
});

test("reschedule slot holds can ignore the appointment being moved", async () => {
  const login = await fetch(`${base}/api/auth/demo-login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ role: "patient" }),
  });
  const { token } = await login.json();
  const dentist = app.app.db.prepare("SELECT id FROM dentists WHERE active = 1 ORDER BY id LIMIT 1").get();
  const service = app.app.db.prepare("SELECT id FROM services WHERE active = 1 ORDER BY id LIMIT 1").get();
  const date = futureWorkday();
  const booking = await request("POST", "/api/appointments", token, {
    serviceId: service.id,
    dentistId: dentist.id,
    date,
    startTime: "14:00",
  });
  assert.equal(booking.status, 201);
  app.app.db.prepare("UPDATE appointments SET status = 'confirmed' WHERE id = ?").run(booking.body.id);

  const hold = await request("POST", "/api/slot-holds", token, {
    serviceId: service.id,
    dentistId: dentist.id,
    date,
    startTime: "14:00",
    ignoreApptId: booking.body.id,
  });
  assert.equal(hold.status, 201, JSON.stringify(hold.body));
});

test("reschedule availability excludes the current booking and rejects occupied slots", async () => {
  const login = await fetch(`${base}/api/auth/demo-login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ role: "patient" }),
  });
  const { token } = await login.json();
  const registration = await fetch(`${base}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      fullName: "Reschedule Competitor",
      email: "reschedule-competitor@example.test",
      password: "Passw0rdOK",
      phone: "09175550000",
      consent: true,
    }),
  });
  const registrationBody = await registration.json();
  assert.equal(registration.status, 201, JSON.stringify(registrationBody));
  const { token: otherToken } = registrationBody;
  const dentist = app.app.db.prepare("SELECT id FROM dentists WHERE active = 1 ORDER BY id LIMIT 1").get();
  const service = app.app.db.prepare("SELECT id FROM services WHERE active = 1 ORDER BY id LIMIT 1").get();
  const date = futureWorkday();
  const day = await request(
    "GET",
    `/api/dentists/${dentist.id}/availability?date=${date}&serviceId=${service.id}`,
    token,
  );
  const openSlots = day.body.slots.filter((slot) => slot.available);
  assert.ok(openSlots.length >= 3, "the test date should have at least three open slots");
  const [currentSlot, occupiedSlot, moveSlot] = openSlots;
  const current = await request("POST", "/api/appointments", token, {
    serviceId: service.id,
    dentistId: dentist.id,
    date,
    startTime: currentSlot.startTime,
  });
  assert.equal(current.status, 201, JSON.stringify(current.body));
  const competing = await request("POST", "/api/appointments", otherToken, {
    serviceId: service.id,
    dentistId: dentist.id,
    date,
    startTime: occupiedSlot.startTime,
  });
  assert.equal(competing.status, 201, JSON.stringify(competing.body));

  const availability = await request(
    "GET",
    `/api/appointments/${current.body.id}/availability?date=${date}`,
    token,
  );
  assert.equal(availability.status, 200, JSON.stringify(availability.body));
  assert.equal(availability.body.slots.find((slot) => slot.startTime === currentSlot.startTime).available, true);
  assert.deepEqual(
    availability.body.slots.find((slot) => slot.startTime === occupiedSlot.startTime),
    { ...occupiedSlot, available: false, reason: "booked" },
  );

  const privateAvailability = await request(
    "GET",
    `/api/appointments/${current.body.id}/availability?date=${date}`,
    otherToken,
  );
  assert.equal(privateAvailability.status, 404);
  const unauthenticatedAvailability = await fetch(
    `${base}/api/appointments/${current.body.id}/availability?date=${date}`,
  );
  assert.equal(unauthenticatedAvailability.status, 401);

  const rejected = await request("POST", `/api/appointments/${current.body.id}/reschedule`, token, {
    date,
    startTime: occupiedSlot.startTime,
  });
  assert.equal(rejected.status, 409, JSON.stringify(rejected.body));
  assert.equal(rejected.body.error.code, "slot_unavailable");

  const hold = await request("POST", "/api/slot-holds", token, {
    serviceId: service.id,
    dentistId: dentist.id,
    date,
    startTime: moveSlot.startTime,
    ignoreApptId: current.body.id,
  });
  assert.equal(hold.status, 201, JSON.stringify(hold.body));
  const updated = await request("POST", `/api/appointments/${current.body.id}/reschedule`, token, {
    date,
    startTime: moveSlot.startTime,
    holdId: hold.body.id,
  });
  assert.equal(updated.status, 200, JSON.stringify(updated.body));
  assert.equal(updated.body.date, date);
  assert.equal(updated.body.startTime, moveSlot.startTime);
  assert.equal(updated.body.endTime, moveSlot.endTime);
});
