import { Reply, requireRole } from "../lib/router.js";
import { addDays, ageFrom, clinicNow } from "../lib/time.js";
import { conflict, invalid, notFound } from "../lib/errors.js";
import { parseQuery } from "../lib/validate.js";
import { tx } from "../db.js";
import { parsePatientIds, recordPatientAudit } from "./patients.js";
import {
  buildDemandForecast,
  DEMAND_FORECAST_LOW_DATA_THRESHOLD,
} from "../services/demand-forecast.js";
import {
  getCancelledRevenueAppointments,
  getDiagnosticAnalytics,
  getRevenueAppointments,
  summarizeAppointmentFinances,
  summarizeOnlineBookingAudit,
} from "../services/admin-analytics.js";

// CSV hardening: quote everything and neutralise spreadsheet formulas (=, +, -, @)
function csvCell(v) {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

export default function register(router) {
  router.get("/api/admin/insights", requireRole("admin"), (ctx) => {
    const today = clinicNow(ctx.config).date;
    const q = parseQuery(ctx.query, {
      from: { type: "date", default: addDays(today, -29) },
      to: { type: "date", default: today },
      forecastDays: { type: "enum", values: ["7", "14", "30"], default: "30" },
      dentistId: { type: "int", min: 1 },
      revenueMonth: { type: "string", min: 7, max: 7, default: today.slice(0, 7) },
      revenueStatus: { type: "enum", values: ["all", "confirmed", "completed"], default: "all" },
    });
    if (q.from > q.to) throw invalid("from must be on or before to", { from: "Invalid range" });
    if (!/^(?:1\d{3}|[2-9]\d{3})-(0[1-9]|1[0-2])$/.test(q.revenueMonth)) {
      throw invalid("revenueMonth must be YYYY-MM", { revenueMonth: "Invalid month" });
    }
    const { db } = ctx;
    const dentistId = q.dentistId ?? null;
    const revenueYear = Number(q.revenueMonth.slice(0, 4));
    const revenueMonthNumber = Number(q.revenueMonth.slice(5, 7));
    const monthStart = `${q.revenueMonth}-01`;
    const monthEnd = `${q.revenueMonth}-${String(
      new Date(Date.UTC(revenueYear, revenueMonthNumber, 0)).getUTCDate(),
    ).padStart(2, "0")}`;
    const previousMonthEnd = addDays(monthStart, -1);
    const previousMonthStart = `${previousMonthEnd.slice(0, 7)}-01`;
    const diagnosticAnalytics = getDiagnosticAnalytics(db, q.from, q.to);
    const monthRows = getRevenueAppointments(db, monthStart, monthEnd, q.revenueStatus);
    const previousMonthRows = getRevenueAppointments(db, previousMonthStart, previousMonthEnd, q.revenueStatus);
    const cancelledMonthRows = getCancelledRevenueAppointments(db, monthStart, monthEnd);
    const monthFinances = summarizeAppointmentFinances(monthRows);
    const previousMonthFinances = summarizeAppointmentFinances(previousMonthRows);

    const online = monthRows.filter(
      (appt) => appt.source === "online_portal"
    );

    const onlineAudit = summarizeOnlineBookingAudit([...monthRows, ...cancelledMonthRows]);
    const eligibleOnline = online.filter(
      (appt) =>
        appt.status === "confirmed" || appt.status === "completed"
    );
    const finances = monthFinances;

    const completedCounterPayments = monthRows.filter(
      (appt) => appt.status === "completed" && appt.date <= today
    );

    const counterPayments = completedCounterPayments
      .map((appt) => {
        const deposit =
          appt.source === "online_portal" &&
          appt.payment_status === "paid"
            ? Number(appt.amount_centavos ?? 0)
            : 0;

        const clinicPaid = Number(
          appt.counter_paid_centavos ?? 0
        );

        const amountDueCentavos = Math.max(
          0,
          appt.price_php * 100 - deposit - clinicPaid
        );

        return {
          appointmentId: appt.id,
          patientName: appt.patient_name,
          date: appt.date,
          service: appt.service_name,
          source: appt.source,
          amountDuePhp: amountDueCentavos / 100,
          settledPhp: clinicPaid / 100,
          canSettle:
            appt.source !== "online_portal" ||
            appt.payment_status === "paid",
          status:
            amountDueCentavos === 0
              ? "settled"
              : "unrecorded",
        };
      })
      .filter((item) => item.status === "unrecorded")
      .slice(0, 20);

    const paymentAudit = {
      revenueMonth: q.revenueMonth,
      revenueStatus: q.revenueStatus,
      totalBookings: finances.bookings,

      totalBookingValuePhp:
        finances.bookingValueCentavos / 100,

      onlineBookings: onlineAudit.onlineBookings,

      eligibleOnlineBookings: eligibleOnline.length,

      walkInBookings: monthRows.filter(
        (appt) =>
          appt.source === "walk_in" &&
          ["confirmed", "completed"].includes(appt.status)
      ).length,

      messengerBookings: monthRows.filter(
        (appt) =>
          appt.source === "messenger" &&
          ["confirmed", "completed"].includes(appt.status)
      ).length,

      onlineDepositsPaid: onlineAudit.onlineDepositsPaid,

      onlineDepositsPending: online.filter(
        (appt) => appt.status === "pending" && appt.payment_status === "pending"
      ).length,

      onlineDepositsRefunded: online.filter(
        (appt) => appt.status !== "cancelled" && appt.payment_status === "refunded"
      ).length,

      onlineDepositsExpired: online.filter(
        (appt) => appt.status !== "cancelled" && appt.payment_status === "expired"
      ).length,

      onlineDepositsFailed: online.filter(
        (appt) => appt.status !== "cancelled" && appt.payment_status === "failed"
      ).length,

      onlineDepositsNoRecord: online.filter(
        (appt) => appt.status !== "cancelled" && !appt.payment_status
      ).length,

      onlineDepositExpectedPhp:
        onlineAudit.onlineDepositExpectedCentavos / 100,

      depositsReceivedPhp:
        onlineAudit.depositsReceivedCentavos / 100,

      onlineBookingValuePhp:
        onlineAudit.onlineBookingValueCentavos / 100,

      clinicBalanceExpectedPhp:
        onlineAudit.clinicBalanceExpectedCentavos / 100,

      counterBalanceSettledPhp:
        finances.clinicCollectedCentavos / 100,

      counterBalanceUnrecordedPhp:
        finances.unrecordedCentavos / 100,

      remainingBalancePhp:
        finances.remainingCentavos / 100,

      totalCollectedPhp:
        (finances.depositsReceivedCentavos +
          finances.clinicCollectedCentavos) / 100,

      counterSettlementsTracked: true,
      counterPayments,
      onlineBookingValueCentavos: onlineAudit.onlineBookingValueCentavos,
      onlineBookingsIncludingCancelled: onlineAudit.onlineBookingsIncludingCancelled,
      cancelledOnlineBookings: onlineAudit.cancelledOnlineBookings,
      onlineDepositExpectedCentavos: onlineAudit.onlineDepositExpectedCentavos,
      depositsReceivedCentavos: onlineAudit.depositsReceivedCentavos,
      depositNotRecordedCentavos: onlineAudit.depositNotRecordedCentavos,
      depositNotRecordedCount: onlineAudit.depositNotRecordedCount,
      onlineDepositsOther: onlineAudit.onlineDepositsOther,
      onlineDepositsPendingForChart: onlineAudit.onlineDepositsPending,
      onlineDepositsNoStatus: onlineAudit.onlineDepositsNoStatus,
      clinicBalanceExpectedCentavos: onlineAudit.clinicBalanceExpectedCentavos,
      completedClinicBalanceExpectedCentavos: onlineAudit.completedClinicBalanceExpectedCentavos,
      completedOnlineVisits: onlineAudit.completedOnlineVisits,
      counterBalanceRecordedCentavos: onlineAudit.counterBalanceRecordedCentavos,
      counterBalanceRecordedCount: onlineAudit.counterBalanceRecordedCount,
      upcomingBalanceCentavos: onlineAudit.upcomingBalanceCentavos,
      upcomingBalanceCount: onlineAudit.upcomingBalanceCount,
      completedUnrecordedCentavos: onlineAudit.completedUnrecordedCentavos,
      completedUnrecordedCount: onlineAudit.completedUnrecordedCount,
      cancelledPaidDepositBookings: onlineAudit.cancelledPaidDepositBookings,
      cancelledPaidDepositsCentavos: onlineAudit.cancelledPaidDepositsCentavos,
      reconciliationMismatch: onlineAudit.reconciliationMismatch,
      reconciliationDifferenceCentavos: onlineAudit.reconciliationDifferenceCentavos,
    };

    const dentists = db.prepare(
      `SELECT d.id, u.full_name AS name
       FROM dentists d
       JOIN users u ON u.id = d.user_id
      WHERE d.active = 1
       ORDER BY u.full_name, d.id`,
    ).all();
    if (dentistId !== null && !dentists.some((dentist) => dentist.id === dentistId)) {
      throw notFound("Dentist");
    }
    const historyQuery = dentistId === null
      ? db.prepare(
        `SELECT a.date, a.status
         FROM appointments a JOIN patients p ON p.id = a.patient_id
         JOIN dentists d ON d.id = a.dentist_id
        JOIN users u ON u.id = d.user_id
        WHERE a.date >= ? AND a.date < ? AND p.is_demo = 0
          AND d.active = 1`,
      )
      : db.prepare(
        `SELECT a.date, a.status
         FROM appointments a JOIN patients p ON p.id = a.patient_id
         JOIN dentists d ON d.id = a.dentist_id
        JOIN users u ON u.id = d.user_id
        WHERE a.date >= ? AND a.date < ? AND p.is_demo = 0
          AND d.active = 1 AND a.dentist_id = ?`,
      );
    const historyAppointments = dentistId === null
      ? historyQuery.all(addDays(today, -60), today)
      : historyQuery.all(addDays(today, -60), today, dentistId);
    const scheduleRows = db.prepare(
      `SELECT DISTINCT ds.dentist_id, ds.weekday
       FROM dentist_schedules ds
       JOIN dentists d ON d.id = ds.dentist_id
      JOIN users u ON u.id = d.user_id
      WHERE d.active = 1`,
    ).all();
    const openWeekdays = scheduleRows
      .filter((row) => dentistId === null || Number(row.dentist_id) === dentistId)
      .map((row) => Number(row.weekday));
    const demandForecast = {
      ...buildDemandForecast(
        today,
        historyAppointments,
        openWeekdays,
        DEMAND_FORECAST_LOW_DATA_THRESHOLD,
        Number(q.forecastDays),
      ),
      forecastDays: Number(q.forecastDays),
      dentistId,
      dentists,
    };

    const revenueChangeCentavos =
      monthFinances.bookingValueCentavos -
      previousMonthFinances.bookingValueCentavos;

    const revenueChangePct =
      previousMonthFinances.bookingValueCentavos > 0
        ? Math.round(
            (revenueChangeCentavos /
              previousMonthFinances.bookingValueCentavos) *
              1000
          ) / 10
        : null;

    const revenueProjection = {
      month: q.revenueMonth,
      status: q.revenueStatus,

      from: monthStart,
      to: monthEnd,

      confirmedBookings: monthFinances.bookings,
      projectedRevenueCentavos: monthFinances.bookingValueCentavos,

      projectedRevenuePhp:
        monthFinances.bookingValueCentavos / 100,

      confirmedDepositsCentavos: onlineAudit.depositsReceivedCentavos,
      confirmedDepositsPhp:
        onlineAudit.depositsReceivedCentavos / 100,

      clinicBalanceExpectedCentavos:
        monthFinances.bookingValueCentavos - onlineAudit.depositsReceivedCentavos,
      clinicBalanceExpectedPhp:
        (monthFinances.bookingValueCentavos -
          onlineAudit.depositsReceivedCentavos) / 100,

      clinicCollectedPhp:
        monthFinances.clinicCollectedCentavos / 100,

      remainingBalancePhp:
        monthFinances.remainingCentavos / 100,

      totalCollectedPhp:
        (monthFinances.depositsReceivedCentavos +
          monthFinances.clinicCollectedCentavos) / 100,

      previousMonth: previousMonthStart.slice(0, 7),
      previousMonthRevenueCentavos: previousMonthFinances.bookingValueCentavos,

      previousMonthRevenuePhp:
        previousMonthFinances.bookingValueCentavos / 100,

      revenueChangeCentavos: revenueChangeCentavos,
      revenueChangePhp:
        revenueChangeCentavos / 100,

      revenueChangePct,

      revenueTrend:
        revenueChangeCentavos > 0
          ? "higher"
          : revenueChangeCentavos < 0
            ? "lower"
            : "unchanged",
    };

    const upcoming = db.prepare(
      `SELECT a.id, a.patient_id, a.date, a.start_time, a.status, p.full_name AS patient_name,
              s.name AS service_name, s.category AS service_category
       FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN services s ON s.id = a.service_id
       WHERE a.date BETWEEN ? AND ? AND a.status IN ('pending','confirmed') AND p.is_demo = 0
       ORDER BY a.date, a.start_time LIMIT 100`,
    ).all(today, addDays(today, 30));
    const patientHistory = db.prepare(
      `SELECT patient_id, COUNT(*) AS visits,
              SUM(status = 'no_show') AS no_shows, SUM(status = 'cancelled') AS cancellations
       FROM appointments a JOIN patients p ON p.id = a.patient_id
       WHERE a.date < ? AND p.is_demo = 0 GROUP BY patient_id`,
    ).all(today);
    const historyByPatient = new Map(patientHistory.map((row) => [row.patient_id, row]));
    const slotHistory = db.prepare(
      `SELECT substr(start_time,1,2) AS hour, COUNT(*) AS total, SUM(status = 'no_show') AS no_shows
       FROM appointments a JOIN patients p ON p.id = a.patient_id
       WHERE a.date < ? AND p.is_demo = 0 GROUP BY hour`,
    ).all(today);
    const slotRisk = new Map(slotHistory.map((row) => [row.hour, row.total ? row.no_shows / row.total : 0]));
    const noShowRisk = upcoming.map((appt) => {
      const history = historyByPatient.get(appt.patient_id);
      const patientRate = history?.visits ? (history.no_shows + history.cancellations * 0.35) / history.visits : 0;
      const slotRate = slotRisk.get(appt.start_time.slice(0, 2)) ?? 0;
      const score = Math.min(95, Math.round(patientRate * 70 + slotRate * 30));
      return {
        appointmentId: appt.id, patientName: appt.patient_name, date: appt.date, startTime: appt.start_time,
        service: appt.service_name, score, level: score >= 50 ? "high" : score >= 25 ? "medium" : "low",
        reason: history?.visits ? `${history.no_shows} prior no-shows and ${history.cancellations} cancellations` : "No prior appointment history",
      };
    }).sort((a, b) => b.score - a.score).slice(0, 12);

    const supplyForecast = db.prepare(
      `SELECT s.category, s.name AS service, COUNT(*) AS appointments
       FROM appointments a JOIN services s ON s.id = a.service_id JOIN patients p ON p.id = a.patient_id
       WHERE a.date BETWEEN ? AND ? AND a.status IN ('pending','confirmed') AND p.is_demo = 0
       GROUP BY s.category, s.name ORDER BY appointments DESC`,
    ).all(today, addDays(today, 30));

    return {
      range: { from: q.from, to: q.to },
      ...diagnosticAnalytics,
      paymentAudit,
      demandForecast,
      revenueProjection,
      noShowRisk,
      supplyForecast,
    };
  });

  router.post("/api/admin/appointments/:id/settlement", requireRole("admin"), (ctx) => {
    const appointment = ctx.db.prepare(
      `SELECT a.id, a.date, a.status, a.source, s.price_php, pay.status AS payment_status, pay.amount_centavos
       FROM appointments a JOIN services s ON s.id = a.service_id
       LEFT JOIN appointment_payments pay ON pay.appointment_id = a.id
       WHERE a.id = ?`,
    ).get(ctx.params.id);
    if (!appointment) throw notFound("Appointment");
    if (appointment.date > clinicNow(ctx.config).date) {
      throw conflict("appointment_in_future", "Clinic balances can only be settled after the appointment date.");
    }
    if (appointment.status !== "completed") {
      throw conflict("appointment_not_completed", "Clinic balances can only be settled for completed appointments.");
    }
    if (ctx.db.prepare("SELECT 1 FROM appointment_counter_payments WHERE appointment_id = ?").get(appointment.id)) {
      throw conflict("balance_already_settled", "A clinic balance settlement is already recorded for this appointment.");
    }
    if (appointment.source === "online_portal" && appointment.payment_status !== "paid") {
      throw conflict("deposit_required", "The online deposit must be recorded before settling the remaining clinic balance.");
    }
    const depositCentavos = appointment.source === "online_portal" ? (appointment.amount_centavos ?? 0) : 0;
    const amountCentavos = appointment.price_php * 100 - depositCentavos;
    if (amountCentavos <= 0) throw conflict("no_balance_due", "There is no remaining clinic balance to settle.");
    ctx.db.prepare(
      "INSERT INTO appointment_counter_payments (appointment_id, amount_centavos, received_by) VALUES (?,?,?)",
    ).run(appointment.id, amountCentavos, ctx.user.id);
    return {
      appointmentId: appointment.id,
      amountPhp: amountCentavos / 100,
      status: "settled",
    };
  });

  router.get("/api/admin/analytics", requireRole("admin"), (ctx) => {
    const now = clinicNow(ctx.config).date;
    const q = parseQuery(ctx.query, { from: { type: "date", default: addDays(now, -29) }, to: { type: "date", default: now } });
    if (q.from > q.to) throw invalid("from must be on or before to", { from: "Invalid range" });
    const { db } = ctx;
    const range = [q.from, q.to];

    const byStatus = Object.fromEntries(
      db.prepare("SELECT a.status, COUNT(*) AS n FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE a.date BETWEEN ? AND ? AND p.is_demo = 0 GROUP BY a.status").all(...range).map((r) => [r.status, r.n]),
    );
    const n = (s) => byStatus[s] ?? 0;
    const total = Object.values(byStatus).reduce((a, b) => a + b, 0);
    const finished = n("completed") + n("no_show");

    const revenue = db.prepare(
      `SELECT COALESCE(SUM(s.price_php),0) AS v FROM appointments a JOIN services s ON s.id = a.service_id JOIN patients p ON p.id = a.patient_id
       WHERE a.status = 'completed' AND a.date BETWEEN ? AND ? AND p.is_demo = 0`,
    ).get(...range).v;

    return {
      range: { from: q.from, to: q.to },
      totals: {
        appointments: total, pending: n("pending"), confirmed: n("confirmed"), completed: n("completed"),
        cancelled: n("cancelled"), declined: n("declined"), noShow: n("no_show"), revenuePhp: revenue,
        uniquePatients: db.prepare("SELECT COUNT(DISTINCT a.patient_id) AS n FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE a.date BETWEEN ? AND ? AND p.is_demo = 0").get(...range).n,
        newPatients: db.prepare("SELECT COUNT(*) AS n FROM patients WHERE substr(created_at,1,10) BETWEEN ? AND ? AND is_demo = 0").get(...range).n,
      },
      noShowRatePct: finished ? Math.round((n("no_show") / finished) * 1000) / 10 : 0,
      appointmentsByService: db.prepare(
        `SELECT s.id AS serviceId, s.name, COUNT(*) AS count,
                COALESCE(SUM(CASE WHEN a.status='completed' THEN s.price_php END),0) AS revenuePhp
         FROM appointments a JOIN services s ON s.id = a.service_id JOIN patients p ON p.id = a.patient_id
         WHERE a.date BETWEEN ? AND ? AND p.is_demo = 0 GROUP BY s.id ORDER BY count DESC`,
      ).all(...range),
      appointmentsBySource: db.prepare("SELECT a.source, COUNT(*) AS count FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE a.date BETWEEN ? AND ? AND p.is_demo = 0 GROUP BY a.source ORDER BY count DESC").all(...range),
      appointmentsByDentist: db.prepare(
        `SELECT d.id AS dentistId, u.full_name AS name, COUNT(*) AS count,
                SUM(a.status='completed') AS completed, SUM(a.status='no_show') AS noShow
         FROM appointments a JOIN dentists d ON d.id = a.dentist_id JOIN users u ON u.id = d.user_id JOIN patients p ON p.id = a.patient_id
         WHERE a.date BETWEEN ? AND ? AND p.is_demo = 0 GROUP BY d.id, u.full_name ORDER BY count DESC`,
      ).all(...range),
      daily: db.prepare(
        `SELECT date, COUNT(*) AS total, SUM(status='no_show') AS noShow, SUM(status='completed') AS completed
         FROM appointments a JOIN patients p ON p.id = a.patient_id
         WHERE a.date BETWEEN ? AND ? AND p.is_demo = 0 GROUP BY a.date ORDER BY a.date`,
      ).all(...range),
      today: {
        date: now,
        appointments: db.prepare("SELECT COUNT(*) AS n FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE a.date = ? AND a.status IN ('pending','confirmed','completed') AND p.is_demo = 0").get(now).n,
      },
    };
  });

  // "Export Daily Ledger" - completed visits with online deposits and counter balances.
  router.get("/api/admin/ledger.csv", requireRole("admin"), (ctx) => {
    const { date } = parseQuery(ctx.query, { date: { type: "date", default: clinicNow(ctx.config).date } });
    const rows = ctx.db.prepare(
      `SELECT a.reference, a.start_time, a.source, p.code AS patient_code, p.full_name AS patient, s.name AS service, du.full_name AS dentist, s.price_php,
              CASE WHEN pay.status = 'paid' THEN pay.amount_centavos ELSE 0 END AS amount_centavos,
              cp.amount_centavos AS counter_paid_centavos
       FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN services s ON s.id = a.service_id
       JOIN dentists d ON d.id = a.dentist_id JOIN users du ON du.id = d.user_id
       LEFT JOIN appointment_payments pay ON pay.appointment_id = a.id
       LEFT JOIN appointment_counter_payments cp ON cp.appointment_id = a.id
       WHERE a.date = ? AND a.status = 'completed' AND p.is_demo = 0 ORDER BY a.start_time`,
    ).all(date);
    const lines = [["Reference", "Date", "Time", "Patient ID", "Patient", "Service", "Dentist", "Source", "Amount (PHP)", "Online deposit (PHP)", "OTC received (PHP)", "Due at clinic (PHP)"]];
    for (const r of rows) {
      const deposit = r.amount_centavos ? r.amount_centavos / 100 : 0;
      const counterPaid = (r.counter_paid_centavos ?? 0) / 100;
      lines.push([r.reference, date, r.start_time, r.patient_code, r.patient, r.service, r.dentist, r.source, r.price_php, deposit, counterPaid, r.price_php - deposit - counterPaid]);
    }
    lines.push(["TOTAL", "", "", "", "", "", "", "", rows.reduce((s, r) => s + r.price_php, 0),
      rows.reduce((s, r) => s + (r.amount_centavos ? r.amount_centavos / 100 : 0), 0),
      rows.reduce((s, r) => s + (r.counter_paid_centavos ?? 0) / 100, 0),
      rows.reduce((s, r) => s + r.price_php - (r.amount_centavos ? r.amount_centavos / 100 : 0) - (r.counter_paid_centavos ?? 0) / 100, 0)]);
    const csv = `\uFEFF${lines.map((l) => l.map(csvCell).join(",")).join("\r\n")}\r\n`;
    return new Reply(200, csv, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="smartcare-ledger-${date}.csv"`,
    });
  });

  router.post("/api/admin/patients/export.csv", requireRole("admin"), (ctx) => {
    const patientIds = parsePatientIds(ctx.body);
    const now = clinicNow(ctx.config);
    const placeholders = patientIds.map(() => "?").join(",");
    const rows = ctx.db.prepare(
      `SELECT p.id, p.code, p.full_name, p.sex, p.birth_date, p.phone,
              COALESCE(NULLIF(p.email, ''), u.email) AS email,
              CASE WHEN u.id IS NULL OR u.active = 1 THEN 'active' ELSE 'inactive' END AS status,
              (SELECT a.date FROM appointments a
               WHERE a.patient_id = p.id AND a.status = 'completed'
               ORDER BY a.date DESC, a.start_time DESC, a.id DESC LIMIT 1) AS last_visit,
              (SELECT s.name FROM appointments a JOIN services s ON s.id = a.service_id
               WHERE a.patient_id = p.id AND a.status = 'completed'
               ORDER BY a.date DESC, a.start_time DESC, a.id DESC LIMIT 1) AS last_service,
              (SELECT a.date FROM appointments a
               WHERE a.patient_id = p.id AND a.status IN ('pending', 'confirmed')
                 AND (a.date > ? OR (a.date = ? AND a.start_time >= ?))
               ORDER BY a.date ASC, a.start_time ASC, a.id ASC LIMIT 1) AS next_appointment_date,
              (SELECT a.start_time FROM appointments a
               WHERE a.patient_id = p.id AND a.status IN ('pending', 'confirmed')
                 AND (a.date > ? OR (a.date = ? AND a.start_time >= ?))
               ORDER BY a.date ASC, a.start_time ASC, a.id ASC LIMIT 1) AS next_appointment_time
       FROM patients p LEFT JOIN users u ON u.id = p.user_id
       WHERE p.is_demo = 0 AND p.archived = 0 AND p.id IN (${placeholders})
       ORDER BY p.full_name COLLATE NOCASE`,
    ).all(now.date, now.date, now.time, now.date, now.date, now.time, ...patientIds);
    if (rows.length !== patientIds.length) throw notFound("Patient");

    const lines = [[
      "Patient ID", "Patient Name", "Gender", "Age", "Contact", "Email",
      "Last Visit", "Last Service", "Next Appointment Date", "Next Appointment Time", "Status",
    ]];
    for (const patient of rows) {
      lines.push([
        patient.code,
        patient.full_name,
        patient.sex,
        ageFrom(patient.birth_date, now.date),
        patient.phone,
        patient.email,
        patient.last_visit,
        patient.last_service,
        patient.next_appointment_date,
        patient.next_appointment_time,
        patient.status,
      ]);
    }
    const csv = `\uFEFF${lines.map((line) => line.map(csvCell).join(",")).join("\r\n")}\r\n`;
    tx(ctx.db, () => {
      for (const patient of rows) recordPatientAudit(ctx.db, ctx.user.id, "export", patient.id);
    });
    return new Reply(200, csv, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="smartcare-patients-selected.csv"',
    });
  });
}
