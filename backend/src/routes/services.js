import { HttpError, invalid, notFound } from "../lib/errors.js";
import { RAW, created, requireRole } from "../lib/router.js";
import { clientIp } from "../lib/security.js";
import { parse } from "../lib/validate.js";
import { serviceView } from "../services/lookup.js";

const serviceSchema = (required) => ({
  name: { type: "string", required, min: 2, max: 100 },
  category: { type: "string", required, min: 2, max: 60 },
  description: { type: "string", max: 1000 },
  pricePhp: { type: "int", required, min: 0, max: 1_000_000 },
  durationMin: { type: "int", required, min: 5, max: 480 },
  prepGuidelines: { type: "string", max: 2000 },
  active: { type: "bool" },

  // Follow-up configuration
  followUpEnabled: { type: "bool" },
  followUpIntervalDays: { type: "int", min: 1, max: 365 },
});

// Validate and resolve follow-up settings.
function resolveFollowUpSettings(data, current = null) {
  const enabled =
    data.followUpEnabled === undefined
      ? Boolean(current?.follow_up_enabled ?? 0)
      : data.followUpEnabled;

  const intervalDays =
    data.followUpIntervalDays ??
    current?.follow_up_interval_days ??
    null;

  if (
    enabled &&
    (!Number.isInteger(intervalDays) ||
      intervalDays < 1 ||
      intervalDays > 365)
  ) {
    throw invalid("Invalid follow-up settings", {
      followUpIntervalDays:
        "Enter a follow-up interval between 1 and 365 days",
    });
  }

  return {
    enabled: Number(enabled),
    intervalDays: enabled ? intervalDays : null,
  };
}

export default function register(router, app) {
  router.get("/api/catalog/stream", (ctx) => {
    const ip = clientIp(ctx.req, ctx.config.trustProxy);
    const state = app.publicSse ??= { total: 0, byIp: new Map() };
    const ipCount = state.byIp.get(ip) ?? 0;

    if (
      state.total >= ctx.config.publicSseMaxConnections ||
      ipCount >= ctx.config.publicSseMaxPerIp
    ) {
      throw new HttpError(
        503,
        "sse_capacity",
        "Catalog updates are temporarily unavailable",
      );
    }

    state.total++;
    state.byIp.set(ip, ipCount + 1);

    let cleaned = false;

    const cleanup = () => {
      if (cleaned) return;

      cleaned = true;
      state.total--;

      const remaining = (state.byIp.get(ip) ?? 1) - 1;

      if (remaining > 0) state.byIp.set(ip, remaining);
      else state.byIp.delete(ip);
    };

    ctx.res.once("close", cleanup);

    ctx.res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      ...(ctx.res.getHeader("Access-Control-Allow-Origin")
        ? {
            "Access-Control-Allow-Origin":
              ctx.res.getHeader("Access-Control-Allow-Origin"),
            "Access-Control-Allow-Credentials": "true",
          }
        : {}),
    });

    ctx.res.write("retry: 3000\nevent: ready\ndata: {}\n\n");

    app.hub.addPublic(ctx.res);

    return RAW;
  });

  // Public service catalog
  router.get("/api/services", (ctx) => {
    const includeInactive =
      ctx.user?.role === "admin" &&
      ctx.query.includeInactive === "1";

    const params = [];

    let sql = "SELECT * FROM services WHERE 1=1";

    if (!includeInactive) sql += " AND active = 1";

    if (ctx.query.category) {
      sql += " AND category = ?";
      params.push(ctx.query.category);
    }

    if (ctx.query.q) {
      sql += " AND (name LIKE ? OR description LIKE ?)";
      params.push(`%${ctx.query.q}%`, `%${ctx.query.q}%`);
    }

    const items = ctx.db
      .prepare(`${sql} ORDER BY category, name`)
      .all(...params)
      .map(serviceView);

    const categories = [
      ...new Set(items.map((s) => s.category)),
    ];

    return { items, categories };
  });

  router.get("/api/services/:id", (ctx) => {
    const s = ctx.db
      .prepare(
        "SELECT * FROM services WHERE id = ? AND active = 1",
      )
      .get(ctx.params.id);

    if (!s) throw notFound("Service");

    return serviceView(s);
  });

  // Create a service with optional follow-up settings.
  router.post("/api/services", requireRole("admin"), (ctx) => {
    const d = parse(ctx.body, serviceSchema(true));

    const followUp = resolveFollowUpSettings(d);

    const r = ctx.db
      .prepare(
        `INSERT INTO services (
          name,
          category,
          description,
          price_php,
          duration_min,
          prep_guidelines,
          follow_up_enabled,
          follow_up_interval_days
        ) VALUES (?,?,?,?,?,?,?,?)`,
      )
      .run(
        d.name,
        d.category,
        d.description ?? "",
        d.pricePhp,
        d.durationMin,
        d.prepGuidelines ?? "",
        followUp.enabled,
        followUp.intervalDays,
      );

    const item = serviceView(
      ctx.db
        .prepare("SELECT * FROM services WHERE id = ?")
        .get(r.lastInsertRowid),
    );

    ctx.hub.toCatalog("clinic.catalog.updated", {
      kind: "service",
      action: "created",
      id: item.id,
    });

    return created(item);
  });

  // Update a service and its follow-up settings.
  router.patch("/api/services/:id", requireRole("admin"), (ctx) => {
    const cur = ctx.db
      .prepare("SELECT * FROM services WHERE id = ?")
      .get(ctx.params.id);

    if (!cur) throw notFound("Service");

    const d = parse(ctx.body, serviceSchema(false));

    const followUp = resolveFollowUpSettings(d, cur);

    ctx.db.prepare(
      `UPDATE services SET
        name = ?,
        category = ?,
        description = ?,
        price_php = ?,
        duration_min = ?,
        prep_guidelines = ?,
        active = ?,
        follow_up_enabled = ?,
        follow_up_interval_days = ?
      WHERE id = ?`,
    ).run(
      d.name ?? cur.name,
      d.category ?? cur.category,
      d.description ?? cur.description,
      d.pricePhp ?? cur.price_php,
      d.durationMin ?? cur.duration_min,
      d.prepGuidelines ?? cur.prep_guidelines,
      d.active === undefined
        ? cur.active
        : Number(d.active),
      followUp.enabled,
      followUp.intervalDays,
      cur.id,
    );

    const item = serviceView(
      ctx.db
        .prepare("SELECT * FROM services WHERE id = ?")
        .get(cur.id),
    );

    ctx.hub.toCatalog("clinic.catalog.updated", {
      kind: "service",
      action: d.active === false ? "deleted" : "updated",
      id: item.id,
    });

    return item;
  });

  // Soft delete: keeps history of past appointments intact.
  router.delete("/api/services/:id", requireRole("admin"), (ctx) => {
    const r = ctx.db
      .prepare("UPDATE services SET active = 0 WHERE id = ?")
      .run(ctx.params.id);

    if (!r.changes) throw notFound("Service");

    ctx.hub.toCatalog("clinic.catalog.updated", {
      kind: "service",
      action: "deleted",
      id: Number(ctx.params.id),
    });

    return undefined;
  });
}