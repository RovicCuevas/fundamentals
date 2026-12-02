import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
import { hashPassword, hashToken, signToken } from "../src/lib/security.js";

let server;
let base;
let nextUserId = 1;
const notifications = [];

async function api(method, path, { body, headers = {} } = {}) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  return {
    status: response.status,
    body: text ? JSON.parse(text) : null,
  };
}

function testIp(lastOctet) {
  return { "X-Forwarded-For": `192.0.2.${lastOctet}` };
}

function createUser(email) {
  const id = nextUserId++;
  server.app.db.prepare(
    `INSERT INTO users (id, role, email, password_hash, full_name, phone)
     VALUES (?, 'patient', ?, ?, 'OTP Test Patient', '+639175550123')`,
  ).run(id, email, hashPassword("OldPassw0rd"));
  return id;
}

async function requestOtp(email, ip) {
  const response = await api("POST", "/api/auth/forgot-password", {
    body: { email },
    headers: testIp(ip),
  });
  return response;
}

function latestOtp(email) {
  const message = notifications
    .filter((item) => item.template === "password_reset_otp" && item.recipient === email)
    .at(-1);
  assert.ok(message);
  const match = /code is (\d{6})/.exec(message.text);
  assert.ok(match);
  return match[1];
}

before(async () => {
  server = createApp({
    dbPath: ":memory:",
    seedOnStart: false,
    jwtSecret: "t".repeat(40),
    faceDescriptorKey: "a".repeat(64),
    trustProxy: 1,
    notificationProvider: (message) => notifications.push(message),
  });
  await new Promise((resolve) => server.server.listen(0, resolve));
  base = `http://localhost:${server.server.address().port}`;
});

after(async () => {
  await server.close();
});

test("registered and unknown emails receive the same forgot-password response", async () => {
  const email = "otp-generic@example.test";
  createUser(email);

  const unknown = await requestOtp("missing-otp@example.test", 11);
  const registered = await requestOtp(email, 12);

  assert.equal(unknown.status, 200);
  assert.deepEqual(registered, unknown);
  assert.equal(registered.body.message, "If the email is registered, an OTP has been sent.");
  assert.match(notifications.at(-1).text, /expires at .+ UTC/);
  assert.match(notifications.at(-1).text, /If you didn't request this/);
  const storedOtp = server.app.db.prepare(
    "SELECT otp_hash, expires_at, attempt_count, used_at, created_at FROM password_reset_otps WHERE email = ?",
  ).get(email);
  assert.match(storedOtp.otp_hash, /^[\da-f]{64}$/);
  assert.notEqual(storedOtp.otp_hash, latestOtp(email));
  assert.ok(storedOtp.expires_at);
  assert.equal(storedOtp.attempt_count, 0);
  assert.equal(storedOtp.used_at, null);
  assert.ok(storedOtp.created_at);
});

test("verified OTP resets the password once and invalidates existing sessions", async () => {
  const email = "otp-valid@example.test";
  const userId = createUser(email);
  const oldSession = signToken(
    { sub: userId, role: "patient", sessionVersion: 1 },
    server.app.config.jwtSecret,
    server.app.config.tokenTtlSec,
  );
  await requestOtp(email, 13);
  const otp = latestOtp(email);

  const verified = await api("POST", "/api/auth/verify-otp", {
    body: { email, otp },
    headers: testIp(13),
  });
  assert.equal(verified.status, 200);
  assert.equal(typeof verified.body.resetToken, "string");
  assert.equal((await api("POST", "/api/auth/verify-otp", {
    body: { email, otp },
    headers: testIp(13),
  })).status, 422);
  assert.equal(
    server.app.db.prepare("SELECT token_hash FROM password_reset_tokens WHERE user_id = ?").get(userId).token_hash,
    hashToken(verified.body.resetToken),
  );

  assert.equal((await api("POST", "/api/auth/reset-password", {
    body: {
      resetToken: verified.body.resetToken,
      newPassword: "NewPassw0rd",
      confirmPassword: "NotTheSamePassw0rd",
    },
    headers: testIp(13),
  })).status, 422);
  const reset = await api("POST", "/api/auth/reset-password", {
    body: {
      resetToken: verified.body.resetToken,
      newPassword: "NewPassw0rd",
      confirmPassword: "NewPassw0rd",
    },
    headers: testIp(13),
  });
  assert.equal(reset.status, 200);
  assert.equal((await api("GET", "/api/auth/me", {
    headers: { Authorization: `Bearer ${oldSession}` },
  })).status, 401);
  assert.equal((await api("POST", "/api/auth/reset-password", {
    body: {
      resetToken: verified.body.resetToken,
      newPassword: "OtherPassw0rd",
      confirmPassword: "OtherPassw0rd",
    },
    headers: testIp(13),
  })).status, 422);
  assert.equal((await api("POST", "/api/auth/login", {
    body: { email, password: "NewPassw0rd" },
    headers: testIp(13),
  })).status, 200);
});

test("incorrect OTP increments the attempt count", async () => {
  const email = "otp-wrong@example.test";
  await createUser(email);
  await requestOtp(email, 14);
  const otp = latestOtp(email);
  const wrongOtp = otp === "000000" ? "000001" : "000000";

  const response = await api("POST", "/api/auth/verify-otp", {
    body: { email, otp: wrongOtp },
    headers: testIp(14),
  });

  assert.equal(response.status, 422);
  assert.equal(
    server.app.db.prepare("SELECT attempt_count FROM password_reset_otps WHERE email = ?").get(email).attempt_count,
    1,
  );
});

test("expired OTP cannot be verified", async () => {
  const email = "otp-expired@example.test";
  await createUser(email);
  await requestOtp(email, 15);
  const otp = latestOtp(email);
  server.app.db.prepare(
    "UPDATE password_reset_otps SET expires_at = ? WHERE email = ?",
  ).run("2000-01-01 00:00:00", email);

  const response = await api("POST", "/api/auth/verify-otp", {
    body: { email, otp },
    headers: testIp(15),
  });

  assert.equal(response.status, 422);
});

test("fifth incorrect attempt invalidates OTP and a correct code cannot then be reused", async () => {
  const email = "otp-attempts@example.test";
  await createUser(email);
  await requestOtp(email, 16);
  const otp = latestOtp(email);
  const wrongOtp = otp === "000000" ? "000001" : "000000";

  for (let attempt = 0; attempt < 5; attempt++) {
    const response = await api("POST", "/api/auth/verify-otp", {
      body: { email, otp: wrongOtp },
      headers: testIp(16),
    });
    assert.equal(response.status, 422);
  }

  const row = server.app.db.prepare(
    "SELECT attempt_count, used_at FROM password_reset_otps WHERE email = ?",
  ).get(email);
  assert.equal(row.attempt_count, 5);
  assert.ok(row.used_at);
  assert.equal((await api("POST", "/api/auth/verify-otp", {
    body: { email, otp },
    headers: testIp(16),
  })).status, 422);
});

test("resend cooldown and per-email request limit are enforced", async () => {
  const email = "otp-throttle@example.test";
  await createUser(email);
  const beforeCount = notifications.length;

  assert.equal((await requestOtp(email, 17)).status, 200);
  assert.equal((await requestOtp(email, 17)).status, 200);
  assert.equal(notifications.length, beforeCount + 1);
  assert.equal((await requestOtp(email, 17)).status, 200);
  assert.equal((await requestOtp(email, 17)).status, 429);
});
