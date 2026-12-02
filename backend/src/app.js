import http from "node:http";
import { loadConfig, COOKIE_NAME } from "./config.js";
import { openDb } from "./db.js";
import { HttpError, notFound } from "./lib/errors.js";
import { Router, Reply, RAW } from "./lib/router.js";
import { Hub } from "./lib/events.js";
import { parseCookies, verifyToken, RateLimiter } from "./lib/security.js";
import { seedIfEmpty } from "./seed.js";
import { expireUnpaidPendingAppointments, markOverdueAppointmentsNeedsAttention, sendAppointmentReminders } from "./services/appointment-lifecycle.js";
import { createNotifier } from "./services/notifier.js";
import { sendFollowUpReminders } from "./services/follow-up.js";

import authRoutes from "./routes/auth.js";
import catalogRoutes from "./routes/services.js";
import dentistRoutes from "./routes/dentists.js";
import patientRoutes from "./routes/patients.js";
import appointmentRoutes from "./routes/appointments.js";
import messageRoutes from "./routes/messages.js";
import adminRoutes from "./routes/admin.js";
import paymentRoutes from "./routes/payments.js";
import identityVerificationRoutes from "./routes/identity-verification.js";


const MAX_BODY = 100 * 1024;
const MAX_IMAGE_BODY = 16 * 1024 * 1024;

export function createApp(overrides = {}) {
  const { notificationProvider, ...configOverrides } = overrides;
  const config = loadConfig({
    ...configOverrides,
    ...(configOverrides.dbPath === ":memory:" ? { supabaseDbUrl: "" } : {}),
  });
  const db = openDb(config.dbPath, config.supabaseDbUrl);
  const hub = new Hub();
  const router = new Router();
  const app = {
    config,
    db,
    hub,
    router,
    notifier: createNotifier({ db, config, provider: notificationProvider }),
    registerLimiter: new RateLimiter(20, 15 * 60_000),
    passwordResetLimiter: new RateLimiter(3, 60 * 60_000),
    passwordResetIpLimiter: new RateLimiter(10, 60 * 60_000),
  };
  app.markOverdueAppointmentsNeedsAttention = () => markOverdueAppointmentsNeedsAttention(app);
  app.expireUnpaidPendingAppointments = () => expireUnpaidPendingAppointments(app);
  app.sendAppointmentReminders = () => sendAppointmentReminders(app);
  app.sendFollowUpReminders = () => sendFollowUpReminders(app);

  router.get("/api/health", () => ({
    status: "ok",
    time: config.clock().toISOString(),
    identityProviders: {
      ocrSpace: Boolean(config.ocrSpaceApiKey),
      facePlusPlus: Boolean(config.facePlusPlusApiKey && config.facePlusPlusApiSecret),
    },
    notifications: {
      provider: config.notificationProvider,
      configured: config.notificationProvider === "brevo-api"
        ? Boolean(config.brevoApiKey && config.notificationFromEmail)
        : config.notificationProvider === "brevo-smtp"
          ? Boolean(config.brevoSmtpUser && config.brevoSmtpPassword && config.notificationFromEmail)
          : true,
    },
  }));
  for (const register of [authRoutes, catalogRoutes, dentistRoutes, patientRoutes, appointmentRoutes, messageRoutes, adminRoutes, paymentRoutes, identityVerificationRoutes]) {
    register(router, app);
  }

  if (config.seedOnStart) seedIfEmpty(app);

  app.markOverdueAppointmentsNeedsAttention();
  app.expireUnpaidPendingAppointments();

  app.sendAppointmentReminders().catch((error) => {
    console.error("Could not send appointment reminders", error);
  });

  // Check follow-up reminders when the backend starts.
  app.sendFollowUpReminders().catch((error) => {
    console.error("Could not send follow-up reminders", error);
  });

  // Existing scheduler: runs every 60 seconds.
  const noShowTimer = setInterval(() => {
    try {
      app.markOverdueAppointmentsNeedsAttention();
      app.expireUnpaidPendingAppointments();

      app.sendAppointmentReminders().catch((error) => {
        console.error("Could not send appointment reminders", error);
      });

      // Check for eligible follow-up reminders.
      app.sendFollowUpReminders().catch((error) => {
        console.error("Could not send follow-up reminders", error);
      });

    } catch (error) {
      console.error("Could not refresh appointment lifecycle", error);
    }
  }, 60_000);

  noShowTimer.unref();

  const server = http.createServer((req, res) => {
    handle(app, req, res).catch((err) => {
      console.error("Unhandled error", err);
      if (!res.headersSent) sendJson(res, 500, { error: { code: "internal_error", message: "Something went wrong" } });
    });
  });

  return {
    app, server,
    close() {
      clearInterval(noShowTimer);
      hub.close();
      server.closeAllConnections?.();
      return new Promise((r) => server.close(() => { db.close(); r(); }));
    },
  };
}

function sendJson(res, status, body, headers = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(payload), ...headers });
  res.end(payload);
}

function isAllowedOrigin(config, origin) {
  if (config.corsOrigins.includes(origin)) return true;
  if (config.isProd) return false;
  try {
    const url = new URL(origin);
    return url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  } catch {
    return false;
  }
}

function applyCommonHeaders(app, req, res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cache-Control", "no-store");
  const origin = req.headers.origin;
  if (origin && isAllowedOrigin(app.config, origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
    res.setHeader("Vary", "Origin");
  }
}

async function readJson(req, maxBody = MAX_BODY) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBody) throw new HttpError(413, "payload_too_large", "Request body too large");
    chunks.push(chunk);
  }
  if (!size) return { body: {}, rawBody: Buffer.alloc(0) };
  const rawBody = Buffer.concat(chunks);
  try {
    return { body: JSON.parse(rawBody.toString("utf8")), rawBody };
  } catch {
    throw new HttpError(400, "invalid_json", "Request body is not valid JSON");
  }
}

function authenticate(app, req, url) {
  const header = req.headers.authorization;
  const token = header?.startsWith("Bearer ") ? header.slice(7) : parseCookies(req.headers.cookie)[COOKIE_NAME];
  const payload = verifyToken(token, app.config.jwtSecret);
  if (!payload) return null;
  const u = app.db.prepare("SELECT id, role, email, full_name, active, session_version FROM users WHERE id = ?").get(payload.sub);
  if (!u || !u.active || payload.sessionVersion !== u.session_version || !["patient", "admin", "clerk", "dentist"].includes(u.role)) return null;
  return { id: u.id, role: u.role, email: u.email, fullName: u.full_name };
}

async function handle(app, req, res) {
  const { config, router } = app;
  applyCommonHeaders(app, req, res);

  const url = new URL(req.url, "http://localhost");
  const { route, params, pathMatched } = router.match(req.method, url.pathname);

  try {
    if (req.headers.origin && !isAllowedOrigin(config, req.headers.origin)) {
      throw new HttpError(403, "bad_origin", "Cross-origin request blocked. Add this frontend origin to CORS_ORIGIN.");
    }
    if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }

    if (!route) {
      if (pathMatched) throw new HttpError(405, "method_not_allowed", "Method not allowed");
      throw notFound("Endpoint");
    }

    const mutating = !["GET", "HEAD"].includes(req.method);
    const isImageUpload = req.method === "POST" && (/^\/api\/conversations\/\d+\/images\/?$/.test(url.pathname) || url.pathname === "/api/identity-verification");
    const requestBody = mutating ? await readJson(req, isImageUpload ? MAX_IMAGE_BODY : MAX_BODY) : undefined;
    const ctx = {
      app, db: app.db, config, hub: app.hub, req, res, url, params,
      body: requestBody?.body, rawBody: requestBody?.rawBody ?? Buffer.alloc(0),
      query: Object.fromEntries(url.searchParams),
      user: authenticate(app, req, url),
      setCookie: [],
    };

    let result;
    for (const handler of route.handlers) result = await handler(ctx);
    if (result === RAW) return;

    const headers = {};
    if (ctx.setCookie.length) headers["Set-Cookie"] = ctx.setCookie;
    if (result === undefined) { res.writeHead(204, headers); return res.end(); }
    if (result instanceof Reply) {
      if (typeof result.body === "string") {
        res.writeHead(result.status, { "Content-Length": Buffer.byteLength(result.body), ...result.headers, ...headers });
        return res.end(result.body);
      }
      return sendJson(res, result.status, result.body, { ...result.headers, ...headers });
    }
    return sendJson(res, 200, result, headers);
  } catch (err) {
    if (err instanceof HttpError) {
      const extra = err.status === 413 ? { Connection: "close" } : {};
      return sendJson(res, err.status, { error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) } }, extra);
    }
    if (["ERR_SQLITE_ERROR", "23505"].includes(err?.code) && /UNIQUE|duplicate key/i.test(err.message)) {
      console.error(`[${req.method} ${url.pathname}] duplicate database record`, {
        code: err.code,
        constraint: err.constraint,
        message: err.message,
      });
      return sendJson(res, 409, { error: { code: "duplicate", message: "A record with these details already exists" } });
    }
    console.error(`[${req.method} ${url.pathname}] internal error`, {
      message: err instanceof Error ? err.message : String(err),
      ...(err instanceof Error && err.stack ? { stack: err.stack } : {}),
      ...(typeof err?.sql === "string" ? { sql: err.sql } : {}),
    });
    return sendJson(res, 500, { error: { code: "internal_error", message: "Something went wrong" } });
  }
}
