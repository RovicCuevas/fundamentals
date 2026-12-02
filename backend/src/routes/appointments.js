import { tx } from "../db.js";
import { conflict, forbidden, HttpError, invalid, notFound } from "../lib/errors.js";
import { created, requireAuth, requireRole } from "../lib/router.js";
import { randomCode } from "../lib/security.js";
import { clinicNow, fromMin, toMin } from "../lib/time.js";
import { parse, parseQuery } from "../lib/validate.js";
import {
  APPT_SELECT, appointmentView, dentistOfUser, getAppointmentRow, getPatientOrThrow, patientOfUser, requirePatientProfile,
} from "../services/lookup.js";
import {
  assertPatientFree, assertServiceDentist, assertSlotBookable, BOOKING_DURATION_MIN, getDaySlots, getDentistOrThrow, getServiceOrThrow, purgeExpiredHolds,
} from "../services/scheduling.js";
import { refundAppointmentDeposit, syncAppointmentPayment } from "./payments.js";
import {
  calculateFollowUpDate,
  getAppointmentFollowUp,
  getServiceFollowUpSettings,
  createAppointmentFollowUp,
} from "../services/follow-up.js";

// from-status -> allowed next statuses
const TRANSITIONS = {
  pending: ["confirmed", "declined", "cancelled"],
  confirmed: ["completed", "no_show", "cancelled"],
};
// who may set which status
const ROLE_CAN_SET = {
  patient: ["cancelled"],
  dentist: ["confirmed", "declined", "completed", "no_show", "cancelled"],
  clerk: ["confirmed", "cancelled", "completed", "no_show"],
  admin: ["confirmed", "declined", "completed", "no_show", "cancelled"],
};

function newReference(db) {
  for (let i = 0; i < 8; i++) {
    const ref = `SC-${randomCode(6)}`;
    if (!db.prepare("SELECT 1 FROM appointments WHERE reference = ?").get(ref)) return ref;
  }
  throw new Error("Could not generate a unique reference");
}

function canAccess(ctx, row) {
  const { user, db } = ctx;
  if (user.role === "admin" || user.role === "clerk") return true;
  if (user.role === "patient") return patientOfUser(db, user.id)?.id === row.patient_id;
  if (user.role === "dentist") return dentistOfUser(db, user.id)?.id === row.dentist_id;
  return false;
}

function appointmentViewForUser(ctx, row, patientReview) {
  const view = appointmentView(
    row,
    patientReview,
    clinicNow(ctx.config),
    ctx.config
  );

  return {
    ...view,
    canCompleteEarly:
      view.canCompleteEarly === true &&
      ["dentist", "admin"].includes(ctx.user.role),
  };
}

function hoursUntilAppointment(ctx, row) {
  const start = Date.parse(`${row.date}T${row.start_time}:00+08:00`);
  return (start - ctx.config.clock().getTime()) / 3_600_000;
}

function notify(ctx, row, event = "appointment.updated") {
  const payload = { id: row.id, reference: row.reference, status: row.status, date: row.date, startTime: row.start_time };
  const pu = ctx.db.prepare("SELECT user_id FROM patients WHERE id = ?").get(row.patient_id)?.user_id;
  const du = ctx.db.prepare("SELECT user_id FROM dentists WHERE id = ?").get(row.dentist_id)?.user_id;
  if (pu) ctx.hub.toUser(pu, event, payload);
  if (du) ctx.hub.toUser(du, event, payload);
  ctx.hub.toRoles(["clerk", "admin"], event, payload);
}

function consumeHold(ctx, holdId, { dentistId, date, startTime }) {
  purgeExpiredHolds(ctx.db, ctx.config);
  const h = ctx.db.prepare("SELECT * FROM slot_holds WHERE id = ? AND user_id = ?").get(holdId, ctx.user.id);
  if (!h) throw conflict("hold_expired", "Your reserved slot expired. Please choose a time again.");
  if (h.dentist_id !== dentistId || h.date !== date || h.start_time !== startTime) {
    throw invalid("The reserved slot does not match this booking", { holdId: "Mismatch" });
  }
  return h;
}

export default function register(router) {
  // ---------- slot holds (reservation countdown while filling the form) ----------
  router.post("/api/slot-holds", requireRole("patient", "clerk", "admin"), (ctx) => {
    const d = parse(ctx.body, {
      serviceId: { type: "int", required: true }, dentistId: { type: "int", required: true },
      date: { type: "date", required: true }, startTime: { type: "time", required: true },
      ignoreApptId: { type: "int" },
    });
    const service = getServiceOrThrow(ctx.db, d.serviceId);
    getDentistOrThrow(ctx.db, d.dentistId);
    assertServiceDentist(ctx.db, service, d.dentistId);
    const hold = tx(ctx.db, () => {
      if (d.ignoreApptId) {
        const appointment = getAppointmentRow(ctx.db, d.ignoreApptId);
        if (!canAccess(ctx, appointment) || !["pending", "confirmed"].includes(appointment.status)) {
          throw notFound("Appointment");
        }
      }
      if (ctx.user.role === "patient") {
        const patient = requirePatientProfile(ctx.db, ctx.user);
        ctx.db.prepare(
          `UPDATE appointments
           SET status = 'cancelled', status_reason = 'booking_retry', updated_at = datetime('now')
           WHERE patient_id = ? AND dentist_id = ? AND date = ? AND start_time = ? AND status = 'pending'
             AND source = 'online_portal'
             AND NOT EXISTS (
               SELECT 1 FROM appointment_payments
               WHERE appointment_payments.appointment_id = appointments.id
             )`,
        ).run(patient.id, d.dentistId, d.date, d.startTime);
      }
      assertSlotBookable(ctx.app, {
        dentistId: d.dentistId,
        date: d.date,
        startTime: d.startTime,
        holdOwnerUserId: ctx.user.id,
        ignoreApptId: d.ignoreApptId,
      });
      ctx.db.prepare("DELETE FROM slot_holds WHERE user_id = ?").run(ctx.user.id);
      const expiresAt = ctx.config.clock().getTime() + ctx.config.slotHoldMin * 60_000;
      const r = ctx.db.prepare("INSERT INTO slot_holds (user_id, dentist_id, date, start_time, end_time, expires_at) VALUES (?,?,?,?,?,?)")
        .run(ctx.user.id, d.dentistId, d.date, d.startTime, fromMin(toMin(d.startTime) + BOOKING_DURATION_MIN), expiresAt);
      return { id: Number(r.lastInsertRowid), expiresAt };
    });
    return created({ id: hold.id, expiresAt: new Date(hold.expiresAt).toISOString(), secondsLeft: ctx.config.slotHoldMin * 60 });
  });

  router.delete("/api/slot-holds/:id", requireRole("patient", "clerk", "admin"), (ctx) => {
    ctx.db.prepare("DELETE FROM slot_holds WHERE id = ? AND user_id = ?").run(ctx.params.id, ctx.user.id);
    return undefined;
  });

  // ---------- create ----------
  router.post("/api/appointments", requireRole("patient", "clerk", "admin"), async (ctx) => {
    const d = parse(ctx.body, {
      serviceId: { type: "int", required: true }, dentistId: { type: "int", required: true },
      date: { type: "date", required: true }, startTime: { type: "time", required: true },
      notes: { type: "string", max: 500 }, holdId: { type: "int" },
      patientId: { type: "int" }, source: { type: "enum", values: ["walk_in", "messenger"] },
      followUpFrom: { type: "int", min: 1 },
    });

    let patient, source, status;
    if (ctx.user.role === "patient") {
      patient = requirePatientProfile(ctx.db, ctx.user);
      source = "online_portal"; status = "pending"; // dentist/clinic confirms booking requests
    } else {
      if (!d.patientId) throw invalid("patientId is required", { patientId: "Required" });
      patient = getPatientOrThrow(ctx.db, d.patientId);
      source = d.source ?? "walk_in"; status = "confirmed"; // staff-entered bookings are confirmed immediately
    }

    const row = tx(ctx.db, () => {
    let followUpId = null;

    if (d.followUpFrom != null) {
      const original = ctx.db.prepare(
        "SELECT * FROM appointments WHERE id = ?"
      ).get(d.followUpFrom);

      if (!original || original.patient_id !== patient.id) {
        throw notFound("Appointment");
      }

      const followUp = getAppointmentFollowUp(
        ctx.db,
        original.id
      );

      if (
        original.status !== "completed" ||
        !followUp ||
        followUp.status !== "active"
      ) {
        throw conflict(
          "invalid_follow_up",
          "This follow-up recommendation is no longer active."
        );
      }

      if (original.service_id !== d.serviceId) {
        throw invalid("Invalid follow-up service", {
          serviceId: "Select the recommended service.",
        });
      }

      if (d.date <= original.date) {
        throw invalid("Invalid follow-up date", {
          date: "Choose a date after the original appointment.",
        });
      }

      const existingBooking = ctx.db.prepare(
        `SELECT id FROM appointments
        WHERE follow_up_id = ?
        AND status IN ('pending', 'confirmed', 'completed')
        LIMIT 1`
      ).get(followUp.id);

      if (existingBooking) {
        throw conflict(
          "follow_up_already_booked",
          "A booking already exists for this follow-up."
        );
      }

      followUpId = followUp.id;
    }

    const service = getServiceOrThrow(ctx.db, d.serviceId);
      getDentistOrThrow(ctx.db, d.dentistId);
      assertServiceDentist(ctx.db, service, d.dentistId);
      if (d.holdId) consumeHold(ctx, d.holdId, d);
      assertSlotBookable(ctx.app, { dentistId: d.dentistId, date: d.date, startTime: d.startTime, holdOwnerUserId: ctx.user.id });
      const endTime = fromMin(toMin(d.startTime) + BOOKING_DURATION_MIN);
      assertPatientFree(ctx.db, { patientId: patient.id, date: d.date, startTime: d.startTime, endTime });
      if (ctx.user.role === "patient") {
        const pending = ctx.db.prepare(
          `SELECT COUNT(*) AS count
           FROM appointments a
           LEFT JOIN appointment_payments pay ON pay.appointment_id = a.id
           WHERE a.patient_id = ? AND a.status = 'pending'
             AND (pay.status IS NULL OR pay.status NOT IN ('paid', 'expired'))`,
        ).get(patient.id).count;
        if (pending >= ctx.config.maxPendingPerPatient) {
          throw new HttpError(429, "pending_booking_limit", `You can have at most ${ctx.config.maxPendingPerPatient} unpaid pending appointments at a time.`);
        }
      }
      const r = ctx.db.prepare(
        `INSERT INTO appointments (
          reference,
          patient_id,
          dentist_id,
          service_id,
          date,
          start_time,
          end_time,
          status,
          source,
          notes,
          created_by,
          follow_up_id
        )
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        newReference(ctx.db),
        patient.id,
        d.dentistId,
        d.serviceId,
        d.date,
        d.startTime,
        endTime,
        status,
        source,
        d.notes ?? null,
        ctx.user.id,
        followUpId
      );
      ctx.db.prepare("DELETE FROM slot_holds WHERE user_id = ?").run(ctx.user.id);
      return getAppointmentRow(ctx.db, r.lastInsertRowid);
    });
    notify(ctx, row, "appointment.created");
    const patientUserId = ctx.db.prepare("SELECT user_id FROM patients WHERE id = ?").get(row.patient_id)?.user_id;
    if (patientUserId) {
      try {
        await ctx.app.notifier.send({
          userId: patientUserId,
          appointmentId: row.id,
          template: "booking_received",
          data: row,
        });
      } catch (error) {
        console.error("Could not send booking notification", {
          appointmentId: row.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return created(appointmentViewForUser(ctx, row, undefined));
  });

  // ---------- list ----------
  router.get("/api/appointments", requireAuth, (ctx) => {
    const q = parseQuery(ctx.query, {
      scope: { type: "enum", values: ["upcoming", "past"] },
      status: { type: "string", max: 100 },
      date: { type: "date" }, from: { type: "date" }, to: { type: "date" },
      year: { type: "int", min: 2000, max: 2100 },
      dentistId: { type: "int" }, patientId: { type: "int" },
      q: { type: "string", max: 100 },
      order: { type: "enum", values: ["asc", "desc"] },
      page: { type: "int", min: 1, default: 1 },
      pageSize: { type: "int", min: 1, max: 100, default: 20 },
    });
    const where = [];
    const args = [];
    const today = clinicNow(ctx.config).date;

    if (ctx.user.role === "patient") { where.push("a.patient_id = ?"); args.push(requirePatientProfile(ctx.db, ctx.user).id); }
    else if (ctx.user.role === "dentist") { where.push("a.dentist_id = ?"); args.push(dentistOfUser(ctx.db, ctx.user.id).id); }
    else {
      where.push("p.is_demo = 0");
      if (q.dentistId) { where.push("a.dentist_id = ?"); args.push(q.dentistId); }
      if (q.patientId) { where.push("a.patient_id = ?"); args.push(q.patientId); }
    }
    if (q.scope === "upcoming") { where.push("a.date >= ? AND a.status IN ('pending','confirmed')"); args.push(today); }
    if (q.scope === "past") { where.push("(a.date < ? OR a.status NOT IN ('pending','confirmed'))"); args.push(today); }
    if (q.status) {
      const list = q.status.split(",").map((s) => s.trim()).filter(Boolean);
      const allowed = ["pending", "confirmed", "declined", "cancelled", "completed", "no_show"];
      if (list.some((s) => !allowed.includes(s))) throw invalid("Invalid status filter", { status: `Use: ${allowed.join(", ")}` });
      where.push(`a.status IN (${list.map(() => "?").join(",")})`); args.push(...list);
    }
    if (q.date) { where.push("a.date = ?"); args.push(q.date); }
    if (q.from) { where.push("a.date >= ?"); args.push(q.from); }
    if (q.to) { where.push("a.date <= ?"); args.push(q.to); }
    if (q.year) { where.push("substr(a.date,1,4) = ?"); args.push(String(q.year)); }
    if (q.q) {
      where.push("(a.reference LIKE ? OR p.full_name LIKE ? OR s.name LIKE ? OR du.full_name LIKE ?)");
      args.push(...Array(4).fill(`%${q.q}%`));
    }
    const order = (q.order ?? (q.scope === "upcoming" ? "asc" : "desc")).toUpperCase();
    const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const total = ctx.db.prepare(`SELECT COUNT(*) AS n FROM (${APPT_SELECT} ${clause}) AS appointment_rows`).get(...args).n;
    const rows = ctx.db.prepare(`${APPT_SELECT} ${clause} ORDER BY a.date ${order}, a.start_time ${order} LIMIT ? OFFSET ?`)
      .all(...args, q.pageSize, (q.page - 1) * q.pageSize);
    const items = rows.map((row) => {
      if (ctx.user.role !== "patient") return appointmentViewForUser(ctx, row, undefined);
      const review = ctx.db.prepare(
        "SELECT rating, comment, is_public, created_at FROM dentist_reviews WHERE appointment_id = ? AND patient_id = ?",
      ).get(row.id, row.patient_id);
      return appointmentViewForUser(ctx, row, review ? {
        rating: review.rating,
        comment: review.comment,
        isPublic: Boolean(review.is_public),
        createdAt: review.created_at,
      } : null);
    });
    return { items, total, page: q.page, pageSize: q.pageSize };
  });

  router.post("/api/appointments/:id/review", requireRole("patient"), (ctx) => {
    const data = parse(ctx.body, {
      rating: { type: "int", required: true, min: 1, max: 5 },
      comment: { type: "string", max: 1000 },
      isPublic: { type: "bool" },
    });
    const patient = requirePatientProfile(ctx.db, ctx.user);
    const appointment = getAppointmentRow(ctx.db, ctx.params.id);
    if (appointment.patient_id !== patient.id) throw notFound("Appointment");
    if (appointment.status !== "completed") {
      throw conflict("review_not_allowed", "You can review an appointment after the clinic marks it completed.");
    }
    const comment = data.comment ?? "";
    if (data.isPublic && !comment.trim()) {
      throw invalid("Add a comment before choosing to publish it", { comment: "A public comment cannot be blank" });
    }
    const result = ctx.db.prepare(
      `INSERT INTO dentist_reviews (appointment_id, patient_id, dentist_id, rating, comment, is_public)
       VALUES (?,?,?,?,?,?)`,
    ).run(appointment.id, patient.id, appointment.dentist_id, data.rating, comment, Number(Boolean(data.isPublic && comment.trim())));
    const review = {
      id: Number(result.lastInsertRowid),
      dentistId: appointment.dentist_id,
      rating: data.rating,
      comment,
      isPublic: Boolean(data.isPublic && comment.trim()),
      createdAt: new Date().toISOString(),
    };
    ctx.hub.toCatalog("dentist.review.updated", { dentistId: appointment.dentist_id });
    return created(review);
  });

    // ---------- follow-up recommendation ----------

    router.get("/api/appointments/:id/follow-up", requireAuth, (ctx) => {
    const row = getAppointmentRow(ctx.db, ctx.params.id);

    if (!canAccess(ctx, row)) {
      throw notFound("Appointment");
    }

    const settings = getServiceFollowUpSettings(
      ctx.db,
      row.service_id,
    );

    const followUp = getAppointmentFollowUp(ctx.db, row.id);

    // Retrieve the existing linked follow-up booking.
    const booking = followUp
      ? ctx.db.prepare(
          `SELECT id, status, date, start_time
          FROM appointments
          WHERE follow_up_id = ?
            AND patient_id = ?
            AND status IN ('pending', 'confirmed', 'completed')
          LIMIT 1`,
        ).get(followUp.id, row.patient_id)
      : null;

    const suggestedDate =
      row.status === "completed" &&
      settings?.enabled &&
      settings.intervalDays
        ? calculateFollowUpDate(row.date, settings.intervalDays)
        : null;

    return {
      appointmentId: row.id,
      appointmentStatus: row.status,
      enabled: settings?.enabled ?? false,
      intervalDays: settings?.intervalDays ?? null,
      suggestedDate,
      followUp: followUp
        ? {
            id: followUp.id,
            recommendedDate: followUp.recommended_date,
            status: followUp.status,
            createdAt: followUp.created_at,
          }
        : null,

      booking: booking
        ? {
            id: booking.id,
            status: booking.status,
            date: booking.date,
            startTime: booking.start_time,
          }
        : null,
    };
  });

  router.post(
    "/api/appointments/:id/follow-up",
    requireRole("dentist", "admin"),
    (ctx) => {
      const data = parse(ctx.body, {
        recommendedDate: {
          type: "date",
          required: true,
        },
      });

      const row = getAppointmentRow(ctx.db, ctx.params.id);

      if (!canAccess(ctx, row)) {
        throw notFound("Appointment");
      }

      const dentist = ctx.db.prepare(
        `SELECT d.id
         FROM dentists d
         JOIN users u ON u.id = d.user_id
         WHERE d.id = ?
           AND d.user_id = ?
           AND d.active = 1
           AND u.active = 1`,
      ).get(row.dentist_id, ctx.user.id);

      if (!dentist) {
        throw forbidden(
          "Only the assigned dentist can recommend a follow-up",
        );
      }

      if (row.status !== "completed") {
        throw conflict(
          "follow_up_not_allowed",
          "Appointment must be completed first",
        );
      }

      const today = clinicNow(ctx.config).date;

      if (
        data.recommendedDate <= row.date ||
        data.recommendedDate < today
      ) {
        throw invalid("Invalid follow-up date", {
          recommendedDate:
            "Choose a date after the original appointment and not in the past",
        });
      }

      const followUp = tx(ctx.db, () => {
        const existing = getAppointmentFollowUp(ctx.db, row.id);

        if (existing) {
          throw conflict(
            "follow_up_exists",
            "A follow-up recommendation already exists",
          );
        }

        return createAppointmentFollowUp(ctx.db, {
          appointmentId: row.id,
          recommendedBy: ctx.user.id,
          recommendedDate: data.recommendedDate,
        });
      });

      return created({
        id: followUp.id,
        appointmentId: followUp.appointment_id,
        recommendedDate: followUp.recommended_date,
        status: followUp.status,
        createdAt: followUp.created_at,
      });
    },
  );

  router.get("/api/appointments/:id", requireAuth, (ctx) => {
    const row = getAppointmentRow(ctx.db, ctx.params.id);
    if (!canAccess(ctx, row)) throw notFound("Appointment"); // don't reveal existence
    return appointmentViewForUser(ctx, row, undefined);
  });

  router.get("/api/notifications", requireAuth, (ctx) => {
    const rows = ctx.db.prepare(
      `SELECT id, appointment_id, channel, template, status, created_at, sent_at
       FROM notification_log
       WHERE user_id = ?
       ORDER BY created_at DESC, id DESC
       LIMIT 50`,
    ).all(ctx.user.id);
    return {
      notifications: rows.map((row) => ({
        id: row.id,
        appointmentId: row.appointment_id,
        channel: row.channel,
        template: row.template,
        status: row.status,
        createdAt: row.created_at,
        sentAt: row.sent_at,
      })),
    };
  });

  // ---------- status changes: confirm / decline / cancel / complete / no-show ----------
  router.patch("/api/appointments/:id/status", requireAuth, async (ctx) => {
    const { status, reason } = parse(ctx.body, {
      status: { type: "enum", values: ["confirmed", "declined", "cancelled", "completed", "no_show"], required: true },
      reason: { type: "string", max: 300 },
    });
    let row = getAppointmentRow(ctx.db, ctx.params.id);
    if (!canAccess(ctx, row)) throw notFound("Appointment");
    if (!ROLE_CAN_SET[ctx.user.role]?.includes(status)) throw forbidden(`Your role cannot set status "${status}"`);
    if (status === "confirmed" && row.source === "online_portal" && row.status === "pending") {
      const payment = ctx.db.prepare(
        "SELECT status FROM appointment_payments WHERE appointment_id = ?",
      ).get(row.id);
      const transaction = ctx.db.prepare(
        "SELECT 1 FROM payment_transactions WHERE appointment_id = ? AND status = 'paid'",
      ).get(row.id);
      if (payment?.status === "pending" || payment?.status === "paid" || transaction) {
        await syncAppointmentPayment(ctx, row.id);
        row = getAppointmentRow(ctx.db, row.id);
        if (row.status === "confirmed") return appointmentViewForUser(ctx, row, undefined);
      }
    }
    if (!TRANSITIONS[row.status]?.includes(status)) {
      throw conflict("invalid_transition", `Cannot change an appointment from "${row.status}" to "${status}"`);
    }
    if (
      status === "confirmed" &&
      row.source === "online_portal" &&
      ctx.db.prepare(
        `SELECT 1 FROM appointment_payments ap
         WHERE ap.appointment_id = ? AND ap.status = 'paid'
         UNION ALL
         SELECT 1 FROM payment_transactions pt
         WHERE pt.appointment_id = ? AND pt.status = 'paid'
         LIMIT 1`,
      ).get(row.id, row.id) === undefined
    ) {
      throw conflict("deposit_required", "The 50% online booking deposit must be paid before confirmation.");
    }

    const now = clinicNow(ctx.config);
    const startsAt = `${row.date} ${row.start_time}`;
    const endsAt = `${row.date} ${row.end_time}`;
    const currentDateTime = `${now.date} ${now.time}`;

    // Allow early completion only for authorized defense test patients.
    const canCompleteEarly =
      status === "completed" &&
      appointmentViewForUser(ctx, row, undefined).canCompleteEarly === true;

    // Normal appointments must reach their scheduled end time
    // before they can be marked completed or no-show.
    if (
      (status === "completed" || status === "no_show") &&
      endsAt > currentDateTime &&
      !canCompleteEarly
    ) {
      throw conflict(
        "too_early",
        "This appointment cannot be marked completed or no-show before its scheduled end time."
      );
    }
    if (ctx.user.role === "patient" && startsAt <= `${now.date} ${now.time}`) {
      throw conflict("too_late", "This appointment has already started. Please contact the clinic.");
    }
    const unpaidPendingOnline = status === "cancelled" &&
      ctx.user.role === "patient" &&
      row.status === "pending" &&
      row.source === "online_portal" &&
      ctx.db.prepare(
        `SELECT 1 FROM appointment_payments
         WHERE appointment_id = ? AND status = 'paid'
         UNION ALL
         SELECT 1 FROM payment_transactions
         WHERE appointment_id = ? AND status = 'paid'
         LIMIT 1`,
      ).get(row.id, row.id) === undefined;
    if (ctx.user.role === "patient" && status === "cancelled" && !unpaidPendingOnline && hoursUntilAppointment(ctx, row) < ctx.config.patientCancelRescheduleHours) {
      throw conflict(
        "cancellation_policy",
        `Patient cancellations are free until ${ctx.config.patientCancelRescheduleHours} hours before the appointment.`,
      );
    }
    let refund;
    if (status === "cancelled" && (ctx.user.role === "patient" || ctx.config.clinicCancellationRefunds)) {
      refund = await refundAppointmentDeposit(
        ctx,
        row.id,
        ctx.user.role === "patient" ? "patient_cancellation" : "clinic_cancellation",
      );
    }
      const updated = tx(ctx.db, () => {
    // Update the appointment status.
    ctx.db.prepare(
      `UPDATE appointments
      SET status = ?,
          status_reason = ?,
          updated_at = datetime('now')
      WHERE id = ?`,
    ).run(status, reason ?? null, row.id);

    // Close the linked follow-up recommendation
    // when the follow-up appointment is completed.
    if (status === "completed") {
      ctx.db.prepare(
        `UPDATE appointment_follow_ups
        SET status = 'completed',
            updated_at = datetime('now')
        WHERE id = (
          SELECT follow_up_id
          FROM appointments
          WHERE id = ?
        )
        AND status = 'active'`,
      ).run(row.id);
    }

    return getAppointmentRow(ctx.db, row.id);
  });
    notify(ctx, updated);
    if (status === "confirmed" || status === "cancelled" || status === "completed") {
      const patientUserId = ctx.db.prepare("SELECT user_id FROM patients WHERE id = ?").get(updated.patient_id)?.user_id;
      if (patientUserId) {
        try {
          await ctx.app.notifier.send({
            userId: patientUserId,
            appointmentId: updated.id,
            template: status === "confirmed"
              ? "appointment_confirmed"
              : status === "cancelled"
                ? "appointment_cancelled"
                : "appointment_completed",
            data: updated,
          });
        } catch (error) {
          console.error("Could not send appointment status notification", {
            appointmentId: updated.id,
            status,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
    }
    return {
      ...appointmentViewForUser(ctx, updated, undefined),
      ...(refund ? { cancellation: { refundStatus: refund.status, refundAmountPhp: refund.amountCentavos / 100 } } : {}),
    };
  });

  router.post("/api/appointments/:id/abandon-payment", requireRole("patient"), async (ctx) => {
    const updated = tx(ctx.db, () => {
      const row = getAppointmentRow(ctx.db, ctx.params.id);
      if (!canAccess(ctx, row)) throw notFound("Appointment");
      if (row.status !== "pending" || row.source !== "online_portal") {
        throw conflict("invalid_transition", "Only pending online appointments can release a payment hold.");
      }
      const paid = ctx.db.prepare(
        `SELECT 1 FROM appointment_payments
         WHERE appointment_id = ? AND status = 'paid'
         UNION ALL
         SELECT 1 FROM payment_transactions
         WHERE appointment_id = ? AND status = 'paid'
         LIMIT 1`,
      ).get(row.id, row.id);
      if (paid) throw conflict("payment_already_settled", "This appointment has a settled payment and cannot be released.");
      ctx.db.prepare(
        "UPDATE appointments SET status = 'cancelled', status_reason = 'payment_checkout_failed', updated_at = datetime('now') WHERE id = ? AND status = 'pending'",
      ).run(row.id);
      return getAppointmentRow(ctx.db, row.id);
    });
    const patientUserId = ctx.db.prepare("SELECT user_id FROM patients WHERE id = ?").get(updated.patient_id)?.user_id;
    if (patientUserId) {
      try {
        await ctx.app.notifier.send({
          userId: patientUserId,
          appointmentId: updated.id,
          template: "appointment_cancelled",
          data: updated,
          dedupeKey: `appointment:${updated.id}:cancelled:payment-abandoned`,
        });
      } catch (error) {
        console.error("Could not send payment-abandonment cancellation notification", {
          appointmentId: updated.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return appointmentViewForUser(ctx, updated, undefined);
  });

  router.get("/api/appointments/:id/availability", requireRole("patient", "clerk", "admin"), (ctx) => {
    const q = parseQuery(ctx.query, { date: { type: "date", required: true } });
    const row = getAppointmentRow(ctx.db, ctx.params.id);
    if (!canAccess(ctx, row)) throw notFound("Appointment");
    if (!["pending", "confirmed"].includes(row.status)) {
      throw conflict("invalid_transition", "Only pending or confirmed appointments can be rescheduled");
    }
    const availability = getDaySlots(ctx.app, {
      dentistId: row.dentist_id,
      date: q.date,
      durationMin: BOOKING_DURATION_MIN,
      holdOwnerUserId: ctx.user.id,
      ignoreApptId: row.id,
    });
    return { date: q.date, dentistId: row.dentist_id, ...availability };
  });

  // ---------- reschedule ----------
  router.post("/api/appointments/:id/reschedule", requireRole("patient", "clerk", "admin"), async (ctx) => {
    const d = parse(ctx.body, {
      date: { type: "date", required: true }, startTime: { type: "time", required: true },
      dentistId: { type: "int" }, holdId: { type: "int" },
    });
    let previousDate;
    let previousStartTime;
    const updated = tx(ctx.db, () => {
      const row = getAppointmentRow(ctx.db, ctx.params.id);
      if (!canAccess(ctx, row)) throw notFound("Appointment");
      if (!["pending", "confirmed"].includes(row.status)) throw conflict("invalid_transition", "Only pending or confirmed appointments can be rescheduled");
      previousDate = row.date;
      previousStartTime = row.start_time;
      const now = clinicNow(ctx.config);
      if (`${row.date} ${row.start_time}` <= `${now.date} ${now.time}`) throw conflict("too_late", "This appointment has already started");
      if (ctx.user.role === "patient" && hoursUntilAppointment(ctx, row) < ctx.config.patientCancelRescheduleHours) {
        throw conflict(
          "cancellation_policy",
          `Patient cancellations and rescheduling are free until ${ctx.config.patientCancelRescheduleHours} hours before the appointment.`,
        );
      }
      // Ensure a rescheduled follow-up remains after
      // the original appointment date.
      const originalAppointment = ctx.db.prepare(
        `SELECT original.date
        FROM appointments booked
        JOIN appointment_follow_ups f
          ON f.id = booked.follow_up_id
        JOIN appointments original
          ON original.id = f.appointment_id
        WHERE booked.id = ?`,
      ).get(row.id);

      if (
        originalAppointment &&
        d.date <= originalAppointment.date
      ) {
        throw invalid("Invalid follow-up date", {
          date: "Choose a date after the original appointment.",
        });
      }
      const dentistId = d.dentistId ?? row.dentist_id;
      getDentistOrThrow(ctx.db, dentistId);
      assertServiceDentist(ctx.db, getServiceOrThrow(ctx.db, row.service_id), dentistId);
      if (d.holdId) consumeHold(ctx, d.holdId, { dentistId, date: d.date, startTime: d.startTime });
      assertSlotBookable(ctx.app, { dentistId, date: d.date, startTime: d.startTime, holdOwnerUserId: ctx.user.id, ignoreApptId: row.id });
      const endTime = fromMin(toMin(d.startTime) + BOOKING_DURATION_MIN);
      assertPatientFree(ctx.db, { patientId: row.patient_id, date: d.date, startTime: d.startTime, endTime, ignoreApptId: row.id });
      // A patient-initiated change goes back to the dentist for confirmation; staff changes stay as-is
      const status = ctx.user.role === "patient" ? "pending" : row.status;
      ctx.db.prepare("UPDATE appointments SET dentist_id=?, date=?, start_time=?, end_time=?, status=?, updated_at=datetime('now') WHERE id=?")
        .run(dentistId, d.date, d.startTime, endTime, status, row.id);
      ctx.db.prepare("DELETE FROM slot_holds WHERE user_id = ?").run(ctx.user.id);
      return getAppointmentRow(ctx.db, row.id);
    });
    notify(ctx, updated);
    const patientUserId = ctx.db.prepare("SELECT user_id FROM patients WHERE id = ?").get(updated.patient_id)?.user_id;
    if (patientUserId) {
      try {
        await ctx.app.notifier.send({
          userId: patientUserId,
          appointmentId: updated.id,
          template: "appointment_rescheduled",
          data: { ...updated, previousDate, previousStartTime },
          dedupeKey: `appointment:${updated.id}:rescheduled:${updated.date}:${updated.start_time}`,
        });
      } catch (error) {
        console.error("Could not send appointment reschedule notification", {
          appointmentId: updated.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return appointmentViewForUser(ctx, updated, undefined);
  });
}
