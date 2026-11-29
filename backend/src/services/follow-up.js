
 // Calculate a recommended follow-up date.
export function calculateFollowUpDate(appointmentDate, intervalDays) {
  if (!Number.isInteger(intervalDays) || intervalDays < 1 || intervalDays > 365) {
    throw new Error("Invalid follow-up interval");
  }

  const date = new Date(`${appointmentDate}T00:00:00Z`);

  if (
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== appointmentDate
  ) {
    throw new Error("Invalid appointment date");
  }

  date.setUTCDate(date.getUTCDate() + intervalDays);

  return date.toISOString().slice(0, 10);
}

// Retrieve the follow-up recommendation for an appointment.
export function getAppointmentFollowUp(db, appointmentId) {
  return db.prepare(
    `SELECT *
     FROM appointment_follow_ups
     WHERE appointment_id = ?`,
  ).get(appointmentId);
}

// Retrieve the default follow-up settings of a service.
export function getServiceFollowUpSettings(db, serviceId) {
  const service = db.prepare(
    `SELECT follow_up_enabled, follow_up_interval_days
     FROM services
     WHERE id = ?`,
  ).get(serviceId);

  if (!service) return null;

  return {
    enabled: Boolean(service.follow_up_enabled),
    intervalDays: service.follow_up_interval_days,
  };
}

// Save a dentist-approved follow-up recommendation.
export function createAppointmentFollowUp(db, {
  appointmentId,
  recommendedBy,
  recommendedDate,
}) {
  const appointment = db.prepare(
    `SELECT id, date, status, service_id, dentist_id
     FROM appointments
     WHERE id = ?`,
  ).get(appointmentId);

  if (!appointment) {
    throw new Error("Appointment not found");
  }

  if (appointment.status !== "completed") {
    throw new Error("Appointment must be completed first");
  }

  const dentist = db.prepare(
    `SELECT d.id
     FROM dentists d
     JOIN users u ON u.id = d.user_id
     WHERE d.id = ?
       AND d.user_id = ?
       AND d.active = 1
       AND u.active = 1
       AND u.role IN ('dentist', 'admin')`,
  ).get(appointment.dentist_id, recommendedBy);

  if (!dentist) {
    throw new Error("Only the assigned dentist can recommend a follow-up");
  }

  if (typeof recommendedDate !== "string") {
    throw new Error("Recommended follow-up date is required");
  }

  const date = new Date(`${recommendedDate}T00:00:00Z`);

  if (
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== recommendedDate
  ) {
    throw new Error("Invalid recommended follow-up date");
  }

  if (recommendedDate <= appointment.date) {
    throw new Error("Follow-up date must be after the appointment date");
  }

  db.prepare(
    `INSERT INTO appointment_follow_ups
       (appointment_id, recommended_date, recommended_by, status)
     VALUES (?, ?, ?, 'active')
     ON CONFLICT (appointment_id) DO NOTHING`,
  ).run(
    appointmentId,
    recommendedDate,
    recommendedBy,
  );

  return getAppointmentFollowUp(db, appointmentId);
}

// Convert database timestamps into UTC dates.
function parseDatabaseTimestamp(value) {
  if (typeof value !== "string") {
    return new Date(NaN);
  }

  const normalized = value.trim().replace(" ", "T");

  return new Date(
    /(?:Z|[+-]\d{2}:?\d{2})$/i.test(normalized)
      ? normalized
      : `${normalized}Z`,
  );
}

// Prevent overlapping reminder checks in the same backend process.
let followUpCheckRunning = false;

// Check and send eligible follow-up reminders.
export async function sendFollowUpReminders({ db, notifier, config }) {
  if (followUpCheckRunning) return;

  followUpCheckRunning = true;

  try {
    const now = config.clock ? config.clock() : new Date();

    const defenseMode = config.defenseMode === true;

    // Defense mode must only run in an authorized test environment.
    if (
      defenseMode &&
      (
        config.defenseTestEnvironment !== true ||
        !Array.isArray(config.defenseAllowedEmails) ||
        config.defenseAllowedEmails.length === 0
      )
    ) {
      console.error("[follow-up] Unsafe defense configuration.");
      return;
    }

    const formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: config.clinicTz ?? "Asia/Manila",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });

    const parts = Object.fromEntries(
      formatter.formatToParts(now).map(({ type, value }) => [type, value]),
    );

    const today = `${parts.year}-${parts.month}-${parts.day}`;

    const hour = Number(
      new Intl.DateTimeFormat("en-GB", {
        timeZone: config.clinicTz ?? "Asia/Manila",
        hour: "2-digit",
        hourCycle: "h23",
      }).format(now),
    );

    // Normal mode starts sending at 9 AM.
    // Defense mode can send at any time.
    if (!defenseMode && hour < 9) return;

    const followUps = db.prepare(
      `SELECT
         f.id,
         f.appointment_id,
         f.recommended_date,
         f.created_at AS follow_up_created_at,
         a.patient_id,
         a.service_id,
         a.date AS appointment_date,
         p.full_name AS patient_name,
         u.id AS user_id,
         u.email AS user_email
       FROM appointment_follow_ups f
       JOIN appointments a ON a.id = f.appointment_id
       JOIN patients p ON p.id = a.patient_id
       JOIN users u ON u.id = p.user_id
       WHERE f.status = 'active'
         AND a.status = 'completed'
         AND u.active = 1
         AND u.notification_opt_out = 0
         AND u.email_verified_at IS NOT NULL
         AND f.recommended_date >= ?`,
    ).all(today);

    for (const followUp of followUps) {
      let reminderDays;

      if (defenseMode) {
        // Only send accelerated reminders to authorized test emails.
        const email = String(followUp.user_email || "")
          .trim()
          .toLowerCase();

        if (!config.defenseAllowedEmails.includes(email)) {
          continue;
        }

        const approvedAt = parseDatabaseTimestamp(
          followUp.follow_up_created_at,
        );

        if (Number.isNaN(approvedAt.getTime())) {
          continue;
        }

        const elapsedMinutes = (now - approvedAt) / 60000;

        const firstMinutes = config.demoFirstReminderMinutes;
        const secondMinutes = config.demoSecondReminderMinutes;

        // Only demonstrate recently approved recommendations.
        // Prevent old test recommendations from triggering emails.
        if (elapsedMinutes < 0 || elapsedMinutes > 30) {
          continue;
        }

        if (elapsedMinutes >= secondMinutes) {
          reminderDays = 3;
        } else if (elapsedMinutes >= firstMinutes) {
          reminderDays = 7;
        } else {
          continue;
        }

      } else {
        // Original production reminder schedule.
        const recommendedDate = new Date(
          `${followUp.recommended_date}T00:00:00Z`,
        );

        const currentDate = new Date(`${today}T00:00:00Z`);

        const daysRemaining = Math.round(
          (recommendedDate - currentDate) / 86400000,
        );

        if (daysRemaining < 0 || daysRemaining > 7) {
          continue;
        }

        reminderDays = daysRemaining <= 3 ? 3 : 7;
      }

      // Suppress reminders when a follow-up booking already exists.
      const existingBooking = db.prepare(
        `SELECT id, status
         FROM appointments
         WHERE follow_up_id = ?
           AND status IN ('pending', 'confirmed', 'completed')
         LIMIT 1`,
      ).get(followUp.id);

      if (existingBooking) continue;

      // Separate defense and normal notification logs.
      const dedupeKey = defenseMode
        ? `followup:demo:${followUp.id}:${reminderDays}d:email`
        : `followup:${followUp.id}:${reminderDays}d:email`;

      const previousAttempt = db.prepare(
        `SELECT status, created_at
         FROM notification_log
         WHERE dedupe_key = ?`,
      ).get(dedupeKey);

      if (previousAttempt?.status === "sent") continue;

      // Retry failed deliveries after a cooldown.
      if (previousAttempt?.status === "failed") {
        const attemptedAt = parseDatabaseTimestamp(
          previousAttempt.created_at,
        );

        // Defense: retry after 1 minute.
        // Normal: retry after 1 hour.
        const retryDelayMs = defenseMode ? 60000 : 3600000;

        if (now - attemptedAt < retryDelayMs) {
          continue;
        }

        db.prepare(
          `UPDATE notification_log
           SET created_at = datetime('now')
           WHERE dedupe_key = ? AND status = 'failed'`,
        ).run(dedupeKey);
      }

      try {
        await notifier.send({
          userId: followUp.user_id,
          appointmentId: followUp.appointment_id,
          template: "follow_up_reminder",
          dedupeKey,
          channel: "email",
          data: {
            patientName: followUp.patient_name,
            recommendedDate: followUp.recommended_date,
            bookingUrl: config.frontendUrl,
          },
        });

        if (defenseMode) {
          console.log(
            `[follow-up][DEFENSE] ${reminderDays}-day reminder processed for follow-up ID ${followUp.id}`,
          );
        }

      } catch (error) {
        console.error(
          `[follow-up] Reminder failed for ID ${followUp.id}:`,
          error.message,
        );
      }
    }
  } finally {
    followUpCheckRunning = false;
  }
}
