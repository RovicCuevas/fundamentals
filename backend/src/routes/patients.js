import { conflict, invalid, notFound } from "../lib/errors.js";
import { tx } from "../db.js";
import { created, requireRole } from "../lib/router.js";
import { ageFrom, clinicNow, iso } from "../lib/time.js";
import { parse, parseQuery } from "../lib/validate.js";
import { getPatientOrThrow, nextPatientCode, patientOfUser, patientView, requirePatientProfile } from "../services/lookup.js";

const schema = (required) => ({
  fullName: { type: "string", required, min: 2, max: 120 },
  birthDate: { type: "birthDate", required, nullable: !required },
  sex: { type: "enum", values: ["female", "male", "other"], required },
  phone: { type: "phone" },
  email: { type: "email" },
  address: { type: "string", max: 300 },
  emergencyContact: { type: "string", max: 200 },
  medicalNotes: { type: "string", max: 2000 },
});
const adminDemographicsSchema = {
  fullName: { type: "string", min: 2, max: 120 },
  birthDate: { type: "birthDate", nullable: true },
  sex: { type: "enum", values: ["female", "male", "other"], nullable: true },
  phone: { type: "phone", nullable: true },
  email: { type: "email", nullable: true },
  address: { type: "string", max: 300, nullable: true },
  emergencyContact: { type: "string", max: 200, nullable: true },
};

export function recordPatientAudit(db, actorId, action, patientId) {
  db.prepare(
    "INSERT INTO patient_audit_log (actor_id, action, patient_id) VALUES (?,?,?) RETURNING actor_id",
  ).get(actorId, action, patientId);
}

export function parsePatientIds(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw invalid("Request body must be a JSON object");
  }
  if (!Array.isArray(body.patientIds) || body.patientIds.length < 1 || body.patientIds.length > 100) {
    throw invalid("Select between 1 and 100 patients", { patientIds: "Invalid selection" });
  }
  const patientIds = body.patientIds.map((id) =>
    parse({ id }, { id: { type: "int", min: 1, required: true } }).id,
  );
  if (new Set(patientIds).size !== patientIds.length) {
    throw invalid("A patient may only be selected once", { patientIds: "Duplicate patient IDs" });
  }
  return patientIds;
}

function getAdminPatient(ctx) {
  const { id } = parse({ id: ctx.params.id }, { id: { type: "int", min: 1, required: true } });
  const patient = ctx.db.prepare(
    `SELECT p.*, COALESCE(NULLIF(p.email, ''), u.email) AS display_email
     FROM patients p LEFT JOIN users u ON u.id = p.user_id
     WHERE p.id = ?`,
  ).get(id);
  if (!patient || patient.is_demo) throw notFound("Patient");
  return patient;
}

function adminPatientView(patient, config) {
  return {
    id: patient.id,
    patientId: patient.code,
    fullName: patient.full_name,
    birthDate: patient.birth_date,
    age: ageFrom(patient.birth_date, clinicNow(config).date),
    sex: patient.sex,
    phone: patient.phone,
    email: patient.display_email,
    address: patient.address,
    emergencyContact: patient.emergency_contact,
    archived: Boolean(patient.archived),
  };
}

/** Insert a patient profile (used by clerk intake and walk-in check-in). */
export function createPatient(db, config, data, createdBy) {
  const r = db.prepare(
    `INSERT INTO patients (full_name, birth_date, sex, phone, email, address, emergency_contact, medical_notes, created_by)
     VALUES (?,?,?,?,?,?,?,?,?)`,
  ).run(data.fullName, data.birthDate ?? null, data.sex ?? null, data.phone ?? null, data.email ?? null, data.address ?? null,
    data.emergencyContact ?? null, data.medicalNotes ?? null, createdBy);
  const patientId = Number(r.lastInsertRowid);
  db.prepare("UPDATE patients SET code = ? WHERE id = ?").run(nextPatientCode(db, patientId), patientId);
  recordPatientAudit(db, createdBy, "create", patientId);
  return db.prepare("SELECT * FROM patients WHERE id = ?").get(patientId);
}
export const patientSchema = schema;
const dentistNoteView = (note) => ({
  id: note.id,
  patientId: note.patient_id,
  createdBy: note.created_by,
  body: note.body,
  createdAt: iso(note.created_at),
  updatedAt: iso(note.updated_at),
});

// Staff can manage patient records.
// Patients can view and update their own personal profile.
export default function register(router) {
  router.get("/api/patients/me", requireRole("patient"), (ctx) => patientView(requirePatientProfile(ctx.db, ctx.user), ctx.config));
    router.patch("/api/patients/me", requireRole("patient"), (ctx) => {
    const cur = requirePatientProfile(ctx.db, ctx.user);

    const data = parse(ctx.body, {
      fullName: {
        type: "string",
        min: 2,
        max: 120,
      },
      birthDate: {
        type: "birthDate",
        nullable: true,
      },
      sex: {
        type: "enum",
        values: ["female", "male", "other"],
        nullable: true,
      },
      phone: {
        type: "phone",
      },
    });

    const fullName = data.fullName ?? cur.full_name;

    const birthDate =
      data.birthDate === undefined
        ? cur.birth_date
        : data.birthDate;

    const sex =
      data.sex === undefined
        ? cur.sex
        : data.sex;

    const phone = data.phone ?? cur.phone;

    tx(ctx.db, () => {
      ctx.db.prepare(
        `UPDATE patients
         SET full_name = ?,
             birth_date = ?,
             sex = ?,
             phone = ?,
             updated_at = datetime('now')
         WHERE id = ? AND user_id = ?`,
      ).run(
        fullName,
        birthDate,
        sex,
        phone,
        cur.id,
        ctx.user.id
      );

      ctx.db.prepare(
        `UPDATE users
         SET full_name = ?,
             phone = ?
         WHERE id = ? AND role = 'patient'`,
      ).run(
        fullName,
        phone,
        ctx.user.id
      );
    });

    return patientView(
      requirePatientProfile(ctx.db, ctx.user),
      ctx.config
    );
  });

  router.get("/api/patients", requireRole("clerk", "admin"), (ctx) => {
    const q = parseQuery(ctx.query, {
      q: { type: "string", max: 100 },
      page: { type: "int", min: 1, default: 1 },
      pageSize: { type: "int", min: 1, max: 100, default: 20 },
    });
    const filters = [];
    const args = [];
    if (ctx.user.role === "admin") filters.push("is_demo = 0");
    if (q.q) {
      filters.push("(full_name LIKE ? OR code LIKE ? OR phone LIKE ? OR email LIKE ?)");
      args.push(...Array(4).fill(`%${q.q}%`));
    }
    const where = filters.length ? `WHERE ${filters.join(" AND ")}` : "";
    const rows = ctx.db.prepare(
      `SELECT *, COUNT(*) OVER() AS total_count FROM patients ${where}
       ORDER BY full_name COLLATE NOCASE LIMIT ? OFFSET ?`,
    )
      .all(...args, q.pageSize, (q.page - 1) * q.pageSize);
    const total = rows.length
      ? Number(rows[0].total_count)
      : ctx.db.prepare(`SELECT COUNT(*) AS n FROM patients ${where}`).get(...args).n;
    return { items: rows.map((p) => patientView(p, ctx.config)), total, page: q.page, pageSize: q.pageSize };
  });

  router.get("/api/admin/patients", requireRole("admin"), (ctx) => {
    const q = parseQuery(ctx.query, {
      q: { type: "string", max: 100 },
      status: { type: "enum", values: ["all", "active", "inactive", "archived"], default: "all" },
      dentistId: { type: "int", min: 1 },
      lastVisitFrom: { type: "date" },
      lastVisitTo: { type: "date" },
      hasUpcomingAppointment: { type: "enum", values: ["yes", "no"] },
      sort: {
        type: "enum",
        values: ["patientName", "patientId", "age", "lastVisit", "nextAppointment"],
        default: "patientName",
      },
      order: { type: "enum", values: ["asc", "desc"], default: "asc" },
      page: { type: "int", min: 1, default: 1 },
      pageSize: { type: "int", min: 1, max: 100, default: 20 },
    });
    if (q.lastVisitFrom && q.lastVisitTo && q.lastVisitFrom > q.lastVisitTo) {
      throw invalid("Last visit start must be on or before end", {
        lastVisitFrom: "Must be on or before lastVisitTo",
      });
    }

    const now = clinicNow(ctx.config);
    const base = `
      SELECT p.id, p.code AS patient_id, p.full_name AS patient_name, p.sex AS gender,
             p.birth_date, p.phone AS contact_number,
             COALESCE(NULLIF(p.email, ''), u.email) AS email,
             u.email AS account_email,
             CASE WHEN u.id IS NULL OR u.active = 1 THEN 'active' ELSE 'inactive' END AS status,
             CASE WHEN p.birth_date IS NULL THEN NULL
                  ELSE CAST(substr(?, 1, 4) AS INTEGER) - CAST(substr(p.birth_date, 1, 4) AS INTEGER)
                    - CASE WHEN substr(p.birth_date, 6, 5) > substr(?, 6, 5) THEN 1 ELSE 0 END
             END AS age,
             completed.date AS last_visit, last_service.name AS last_service,
             upcoming.date AS next_appointment_date, upcoming.start_time AS next_appointment_time,
             recent.dentist_id AS recent_dentist_id, p.archived
      FROM patients p
      LEFT JOIN users u ON u.id = p.user_id
      LEFT JOIN appointments completed
        ON completed.id = (
          SELECT a.id FROM appointments a
          WHERE a.patient_id = p.id AND a.status = 'completed'
          ORDER BY a.date DESC, a.start_time DESC, a.id DESC LIMIT 1
        )
      LEFT JOIN services last_service ON last_service.id = completed.service_id
      LEFT JOIN appointments upcoming
        ON upcoming.id = (
          SELECT a.id FROM appointments a
          WHERE a.patient_id = p.id AND a.status IN ('pending', 'confirmed')
            AND (a.date > ? OR (a.date = ? AND a.start_time >= ?))
          ORDER BY a.date ASC, a.start_time ASC, a.id ASC LIMIT 1
        )
      LEFT JOIN appointments recent
        ON recent.id = (
          SELECT a.id FROM appointments a
          WHERE a.patient_id = p.id
          ORDER BY a.date DESC, a.start_time DESC, a.id DESC LIMIT 1
        )
      WHERE p.is_demo = 0`;
    const baseArgs = [now.date, now.date, now.date, now.date, now.time];
    const filters = [];
    const args = [];

    if (q.q) {
      filters.push("(patient_rows.patient_name LIKE ? OR patient_rows.patient_id LIKE ? OR patient_rows.contact_number LIKE ? OR patient_rows.email LIKE ? OR patient_rows.account_email LIKE ?)");
      args.push(...Array(5).fill(`%${q.q}%`));
    }
    if (q.status === "archived") {
      filters.push("patient_rows.archived = 1");
    } else {
      filters.push("patient_rows.archived = 0");
    }
    if (q.status === "active" || q.status === "inactive") {
      filters.push("patient_rows.status = ?");
      args.push(q.status);
    }
    if (q.dentistId) {
      filters.push("patient_rows.recent_dentist_id = ?");
      args.push(q.dentistId);
    }
    if (q.lastVisitFrom) {
      filters.push("patient_rows.last_visit >= ?");
      args.push(q.lastVisitFrom);
    }
    if (q.lastVisitTo) {
      filters.push("patient_rows.last_visit <= ?");
      args.push(q.lastVisitTo);
    }
    if (q.hasUpcomingAppointment) {
      filters.push(`patient_rows.next_appointment_date IS ${q.hasUpcomingAppointment === "yes" ? "NOT " : ""}NULL`);
    }

    const where = filters.length ? `WHERE ${filters.join(" AND ")}` : "";
    const sortColumns = {
      patientName: ["patient_name"],
      patientId: ["patient_id"],
      age: ["age"],
      lastVisit: ["last_visit"],
      nextAppointment: ["next_appointment_date", "next_appointment_time"],
    };
    const direction = q.order.toUpperCase();
    const sortTerms = sortColumns[q.sort].map((column) => `patient_rows.${column} ${direction}`);
    if (["patient_id", "age", "last_visit", "next_appointment_date"].includes(sortColumns[q.sort][0])) {
      sortTerms.unshift(`CASE WHEN patient_rows.${sortColumns[q.sort][0]} IS NULL THEN 1 ELSE 0 END ASC`);
    }
    sortTerms.push("patient_rows.id ASC");
    const from = `FROM (${base}) AS patient_rows ${where}`;
    const total = ctx.db.prepare(`SELECT COUNT(*) AS n ${from}`).get(...baseArgs, ...args).n;
    const rows = ctx.db.prepare(
      `SELECT patient_rows.* ${from}
       ORDER BY ${sortTerms.join(", ")} LIMIT ? OFFSET ?`,
    ).all(...baseArgs, ...args, q.pageSize, (q.page - 1) * q.pageSize);

    return {
      items: rows.map((p) => ({
        id: p.id,
        patientId: p.patient_id,
        patientName: p.patient_name,
        gender: p.gender,
        age: ageFrom(p.birth_date, now.date),
        contactNumber: p.contact_number,
        email: p.email,
        lastVisit: p.last_visit,
        lastService: p.last_service,
        nextAppointment: p.next_appointment_date
          ? { date: p.next_appointment_date, time: p.next_appointment_time }
          : null,
        status: p.status,
      })),
      total: Number(total),
      page: q.page,
      pageSize: q.pageSize,
    };
  });

  router.get("/api/admin/patients/:id", requireRole("admin"), (ctx) => {
    return adminPatientView(getAdminPatient(ctx), ctx.config);
  });

  router.patch("/api/admin/patients/:id", requireRole("admin"), (ctx) => {
    const patient = getAdminPatient(ctx);
    if (patient.archived) throw conflict("patient_archived", "Restore the patient before editing demographics.");
    const data = parse(ctx.body, adminDemographicsSchema);
    if (!Object.keys(data).length) throw invalid("Provide at least one demographic field to update");
    tx(ctx.db, () => {
      ctx.db.prepare(
        `UPDATE patients SET full_name = ?, birth_date = ?, sex = ?, phone = ?, email = ?,
         address = ?, emergency_contact = ?, updated_at = datetime('now') WHERE id = ?`,
      ).run(
        data.fullName ?? patient.full_name,
        data.birthDate === undefined ? patient.birth_date : data.birthDate,
        data.sex === undefined ? patient.sex : data.sex,
        data.phone === undefined ? patient.phone : data.phone,
        data.email === undefined ? patient.email : data.email,
        data.address === undefined ? patient.address : data.address,
        data.emergencyContact === undefined ? patient.emergency_contact : data.emergencyContact,
        patient.id,
      );
      recordPatientAudit(ctx.db, ctx.user.id, "edit", patient.id);
    });
    return adminPatientView(getAdminPatient(ctx), ctx.config);
  });

  function updateArchiveState(ctx, patientId, archived) {
    const { id } = parse({ id: patientId }, { id: { type: "int", min: 1, required: true } });
    return tx(ctx.db, () => {
      const patient = getAdminPatient({ ...ctx, params: { id } });
      if (Boolean(patient.archived) === archived) {
        throw conflict("patient_state_conflict", archived ? "Patient is already archived." : "Patient is not archived.");
      }
      ctx.db.prepare("UPDATE patients SET archived = ?, updated_at = datetime('now') WHERE id = ?")
        .run(archived ? 1 : 0, id);
      recordPatientAudit(ctx.db, ctx.user.id, archived ? "archive" : "restore", id);
      return { id, archived };
    });
  }

  function updateBulkArchiveState(ctx, patientIds, archived) {
    return tx(ctx.db, () => {
      const placeholders = patientIds.map(() => "?").join(",");
      const patients = ctx.db.prepare(
        `SELECT id, archived, is_demo FROM patients WHERE id IN (${placeholders})`,
      ).all(...patientIds);
      if (patients.length !== patientIds.length || patients.some((patient) => patient.is_demo)) {
        throw notFound("Patient");
      }
      if (patients.some((patient) => Boolean(patient.archived) === archived)) {
        throw conflict(
          "patient_state_conflict",
          archived ? "All selected patients must be active to archive." : "All selected patients must be archived to restore.",
        );
      }
      ctx.db.prepare(
        `UPDATE patients SET archived = ?, updated_at = datetime('now') WHERE id IN (${placeholders})`,
      ).run(archived ? 1 : 0, ...patientIds);
      for (const id of patientIds) {
        recordPatientAudit(ctx.db, ctx.user.id, archived ? "archive" : "restore", id);
      }
      return { patientIds, archived };
    });
  }

  router.post("/api/admin/patients/bulk-archive", requireRole("admin"), (ctx) => {
    return updateBulkArchiveState(ctx, parsePatientIds(ctx.body), true);
  });

  router.post("/api/admin/patients/bulk-restore", requireRole("admin"), (ctx) => {
    return updateBulkArchiveState(ctx, parsePatientIds(ctx.body), false);
  });

  router.post("/api/admin/patients/:id/archive", requireRole("admin"), (ctx) => {
    return updateArchiveState(ctx, ctx.params.id, true);
  });

  router.post("/api/admin/patients/:id/restore", requireRole("admin"), (ctx) => {
    return updateArchiveState(ctx, ctx.params.id, false);
  });

  router.delete("/api/admin/patients/:id", requireRole("admin"), (ctx) => {
    const { id } = parse({ id: ctx.params.id }, { id: { type: "int", min: 1, required: true } });
    return tx(ctx.db, () => {
      const patient = getAdminPatient({ ...ctx, params: { id } });
      if (!patient.archived) {
        throw conflict("patient_not_archived", "Only archived patients can be permanently deleted.");
      }

      const hasAppointment = ctx.db.prepare(
        "SELECT 1 FROM appointments WHERE patient_id = ? LIMIT 1",
      ).get(id);
      const hasPayment = ctx.db.prepare(
        `SELECT 1 FROM appointment_payments pay JOIN appointments a ON a.id = pay.appointment_id WHERE a.patient_id = ?
         UNION ALL SELECT 1 FROM payment_transactions pay JOIN appointments a ON a.id = pay.appointment_id WHERE a.patient_id = ?
         UNION ALL SELECT 1 FROM appointment_refunds pay JOIN appointments a ON a.id = pay.appointment_id WHERE a.patient_id = ?
         UNION ALL SELECT 1 FROM appointment_counter_payments pay JOIN appointments a ON a.id = pay.appointment_id WHERE a.patient_id = ?
         LIMIT 1`,
      ).get(id, id, id, id);
      const hasMessage = ctx.db.prepare(
        `SELECT 1 FROM messages m JOIN conversations c ON c.id = m.conversation_id
         WHERE c.patient_id = ? LIMIT 1`,
      ).get(id);
      const hasClinicalRecord = ctx.db.prepare(
        `SELECT 1 FROM dentist_patient_notes WHERE patient_id = ?
         UNION ALL
         SELECT 1 FROM patients WHERE id = ? AND (
           trim(COALESCE(medical_notes, '')) <> '' OR trim(COALESCE(dentist_notes, '')) <> ''
         )
         LIMIT 1`,
      ).get(id, id);
      if (hasAppointment || hasPayment || hasMessage || hasClinicalRecord) {
        throw conflict("patient_has_history", "This patient has history and can only be restored, not deleted.");
      }
      if (patient.user_id) {
        throw conflict("patient_has_account", "Patients with a linked portal account cannot be permanently deleted.");
      }

      ctx.db.prepare(
        `DELETE FROM conversations WHERE patient_id = ?
         AND NOT EXISTS (SELECT 1 FROM messages WHERE messages.conversation_id = conversations.id)`,
      ).run(id);
      ctx.db.prepare("DELETE FROM patients WHERE id = ?").run(id);
      recordPatientAudit(ctx.db, ctx.user.id, "delete", id);
      return { deleted: true };
    });
  });

  router.post("/api/patients", requireRole("clerk", "admin"), (ctx) => {
    const data = parse(ctx.body, schema(true));
    const patient = tx(ctx.db, () => createPatient(ctx.db, ctx.config, data, ctx.user.id));
    return created(patientView(patient, ctx.config));
  });

  router.get("/api/patients/:id", requireRole("clerk", "admin"), (ctx) => {
    const patient = getPatientOrThrow(ctx.db, ctx.params.id);
    if (ctx.user.role === "admin" && patient.is_demo) throw notFound("Patient");
    return patientView(patient, ctx.config);
  });

  router.patch("/api/patients/:id", requireRole("clerk", "admin"), (ctx) => {
    const cur = getPatientOrThrow(ctx.db, ctx.params.id);
    const d = parse(ctx.body, schema(false));
    tx(ctx.db, () => {
      ctx.db.prepare(
        `UPDATE patients SET full_name=?, birth_date=?, sex=?, phone=?, email=?, address=?, emergency_contact=?, medical_notes=?,
         updated_at=datetime('now') WHERE id=?`,
      ).run(d.fullName ?? cur.full_name, d.birthDate === undefined ? cur.birth_date : d.birthDate, d.sex ?? cur.sex, d.phone ?? cur.phone,
        d.email ?? cur.email, d.address ?? cur.address, d.emergencyContact ?? cur.emergency_contact, d.medicalNotes ?? cur.medical_notes, cur.id);
      recordPatientAudit(ctx.db, ctx.user.id, "edit", cur.id);
    });
    return patientView(getPatientOrThrow(ctx.db, cur.id), ctx.config);
  });

  router.get("/api/patients/:id/dentist-notes", requireRole("admin"), (ctx) => {
    const patient = getPatientOrThrow(ctx.db, ctx.params.id);
    return { patientId: patient.id, notes: patient.dentist_notes ?? "" };
  });

  router.patch("/api/patients/:id/dentist-notes", requireRole("admin"), (ctx) => {
    const patient = getPatientOrThrow(ctx.db, ctx.params.id);
    const { notes } = parse(ctx.body, {
      notes: { type: "string", max: 5000, required: true },
    });
    ctx.db.prepare("UPDATE patients SET dentist_notes = ?, updated_at = datetime('now') WHERE id = ?")
      .run(notes, patient.id);
    return { patientId: patient.id, notes };
  });

  router.get("/api/patients/:id/dentist-notes/entries", requireRole("admin"), (ctx) => {
    const patient = getPatientOrThrow(ctx.db, ctx.params.id);
    const items = ctx.db.prepare(
      `SELECT id, patient_id, created_by, body, created_at, updated_at
       FROM dentist_patient_notes WHERE patient_id = ? ORDER BY created_at DESC, id DESC`,
    ).all(patient.id);
    return { patientId: patient.id, items: items.map(dentistNoteView) };
  });

  router.post("/api/patients/:id/dentist-notes/entries", requireRole("admin"), (ctx) => {
    const patient = getPatientOrThrow(ctx.db, ctx.params.id);
    const { body } = parse(ctx.body, {
      body: { type: "string", required: true, min: 1, max: 5000 },
    });
    const result = ctx.db.prepare(
      "INSERT INTO dentist_patient_notes (patient_id, created_by, body) VALUES (?,?,?)",
    ).run(patient.id, ctx.user.id, body);
    const note = ctx.db.prepare(
      "SELECT id, patient_id, created_by, body, created_at, updated_at FROM dentist_patient_notes WHERE id = ?",
    ).get(result.lastInsertRowid);
    ctx.hub.toRoles(["admin"], "dentist.note.updated", { patientId: patient.id, action: "created", noteId: note.id });
    return created(dentistNoteView(note));
  });

  router.patch("/api/patients/:id/dentist-notes/entries/:noteId", requireRole("admin"), (ctx) => {
    const patient = getPatientOrThrow(ctx.db, ctx.params.id);
    const { noteId } = parse({ noteId: ctx.params.noteId }, { noteId: { type: "int", min: 1, required: true } });
    const current = ctx.db.prepare(
      "SELECT id FROM dentist_patient_notes WHERE id = ? AND patient_id = ?",
    ).get(noteId, patient.id);
    if (!current) throw notFound("Dentist note");
    const { body } = parse(ctx.body, {
      body: { type: "string", required: true, min: 1, max: 5000 },
    });
    ctx.db.prepare("UPDATE dentist_patient_notes SET body = ?, updated_at = datetime('now') WHERE id = ?")
      .run(body, noteId);
    const note = ctx.db.prepare(
      "SELECT id, patient_id, created_by, body, created_at, updated_at FROM dentist_patient_notes WHERE id = ?",
    ).get(noteId);
    ctx.hub.toRoles(["admin"], "dentist.note.updated", { patientId: patient.id, action: "updated", noteId });
    return dentistNoteView(note);
  });

  router.delete("/api/patients/:id/dentist-notes/entries/:noteId", requireRole("admin"), (ctx) => {
    const patient = getPatientOrThrow(ctx.db, ctx.params.id);
    const { noteId } = parse({ noteId: ctx.params.noteId }, { noteId: { type: "int", min: 1, required: true } });
    const result = ctx.db.prepare(
      "DELETE FROM dentist_patient_notes WHERE id = ? AND patient_id = ?",
    ).run(noteId, patient.id);
    if (!result.changes) return { deleted: false };
    ctx.hub.toRoles(["admin"], "dentist.note.updated", { patientId: patient.id, action: "deleted", noteId });
    return { deleted: true };
  });
}
export { patientOfUser };
