import { ageFrom } from "../lib/time.js";

export function getDiagnosticAnalytics(db, from, to) {
  const appointments = db.prepare(
    `SELECT a.id, a.service_id, a.date, a.start_time, a.status,
            p.birth_date, p.sex,
            s.name AS service_name, s.category AS service_category, s.price_php
     FROM appointments a
     JOIN patients p ON p.id = a.patient_id
     JOIN services s ON s.id = a.service_id
     WHERE a.date BETWEEN ? AND ? AND p.is_demo = 0`,
  ).all(from, to);

  const byService = new Map();
  for (const appointment of appointments) {
    let item = byService.get(appointment.service_id);
    if (!item) {
      item = {
        serviceId: appointment.service_id,
        name: appointment.service_name,
        category: appointment.service_category,
        bookings: 0,
        statusCounts: {
          pending: 0,
          confirmed: 0,
          declined: 0,
          cancelled: 0,
          completed: 0,
          noShow: 0,
        },
        completed: 0,
        cancelled: 0,
        revenuePhp: 0,
      };
      byService.set(appointment.service_id, item);
    }

    item.bookings += 1;
    const statusKey = appointment.status === "no_show" ? "noShow" : appointment.status;
    item.statusCounts[statusKey] += 1;
    if (appointment.status === "completed") {
      item.completed += 1;
      item.revenuePhp += appointment.price_php;
    }
    if (appointment.status === "cancelled") item.cancelled += 1;
  }

  const servicePerformance = [...byService.values()].sort(
    (a, b) => b.revenuePhp - a.revenuePhp || b.bookings - a.bookings,
  );
  const slotCounts = new Map();
  for (let hour = 8; hour <= 16; hour += 1) slotCounts.set(hour, { total: 0, cancelled: 0 });
  for (const appointment of appointments) {
    const hour = Number(appointment.start_time.slice(0, 2));
    if (!slotCounts.has(hour)) slotCounts.set(hour, { total: 0, cancelled: 0 });
    const slot = slotCounts.get(hour);
    slot.total += 1;
    if (appointment.status === "cancelled") slot.cancelled += 1;
  }
  const cancellationSlots = [...slotCounts.entries()]
    .sort(([a], [b]) => a - b)
    .map(([hour, counts]) => ({
      time: `${String(hour).padStart(2, "0")}:00`,
      total: counts.total,
      cancelled: counts.cancelled,
      cancellationRatePct: counts.total
        ? Math.round((counts.cancelled / counts.total) * 1000) / 10
        : 0,
    }));

  const demographics = new Map();
  for (const appointment of appointments) {
    let ageBand = "Unknown age";
    const age = ageFrom(appointment.birth_date, appointment.date);
    if (age !== null) {
      ageBand = age < 18 ? "Under 18" : age < 30 ? "18–29" : age < 45 ? "30–44" : age < 60 ? "45–59" : "60+";
    }
    const sex = appointment.sex ?? "Not specified";
    const key = `${appointment.service_category}|${ageBand}|${sex}`;
    const row = demographics.get(key) ?? {
      category: appointment.service_category,
      ageBand,
      sex,
      appointments: 0,
    };
    row.appointments += 1;
    demographics.set(key, row);
  }

  return {
    kpis: {
      appointments: appointments.length,
      completedRevenuePhp: appointments
        .filter((appointment) => appointment.status === "completed")
        .reduce((sum, appointment) => sum + appointment.price_php, 0),
      cancellationRatePct: appointments.length
        ? Math.round(
            (appointments.filter((appointment) => appointment.status === "cancelled").length /
              appointments.length) * 1000,
          ) / 10
        : 0,
      noShowCount: appointments.filter((appointment) => appointment.status === "no_show").length,
    },
    diagnosticScope: {
      appointmentStatus: "all",
      dentistId: null,
    },
    servicePerformance,
    cancellationSlots,
    demographics: [...demographics.values()].sort((a, b) => b.appointments - a.appointments),
  };
}

const REVENUE_APPOINTMENTS_SQL = `
  SELECT a.id, a.patient_id, a.date, a.start_time, a.status, a.source,
         p.full_name AS patient_name, s.name AS service_name, s.price_php,
         pay.status AS payment_status, pay.amount_centavos,
         pt.status AS transaction_status, pt.amount_paid_centavos AS transaction_amount_centavos,
         cp.amount_centavos AS counter_paid_centavos
  FROM appointments a
  JOIN services s ON s.id = a.service_id
  JOIN patients p ON p.id = a.patient_id
  LEFT JOIN appointment_payments pay ON pay.appointment_id = a.id
  LEFT JOIN payment_transactions pt ON pt.appointment_id = a.id
  LEFT JOIN appointment_counter_payments cp ON cp.appointment_id = a.id
  WHERE a.date BETWEEN ? AND ? AND p.is_demo = 0
    AND ((? = 'all' AND a.status IN ('confirmed', 'completed')) OR a.status = ?)
`;

export function getRevenueAppointments(db, from, to, status) {
  return db.prepare(REVENUE_APPOINTMENTS_SQL).all(from, to, status, status);
}

export function getCancelledRevenueAppointments(db, from, to) {
  return db.prepare(
    `SELECT a.id, a.patient_id, a.date, a.start_time, a.status, a.source,
            p.full_name AS patient_name, s.name AS service_name, s.price_php,
            pay.status AS payment_status, pay.amount_centavos,
            pt.status AS transaction_status, pt.amount_paid_centavos AS transaction_amount_centavos,
            cp.amount_centavos AS counter_paid_centavos
     FROM appointments a
     JOIN services s ON s.id = a.service_id
     JOIN patients p ON p.id = a.patient_id
     LEFT JOIN appointment_payments pay ON pay.appointment_id = a.id
     LEFT JOIN payment_transactions pt ON pt.appointment_id = a.id
     LEFT JOIN appointment_counter_payments cp ON cp.appointment_id = a.id
     WHERE a.date BETWEEN ? AND ? AND p.is_demo = 0 AND a.status = 'cancelled'`,
  ).all(from, to);
}

export function summarizeAppointmentFinances(appointments) {
  const eligible = appointments.filter(
    (appointment) =>
      appointment.status === "confirmed" ||
      appointment.status === "completed",
  );
  const totals = {
    bookings: 0,
    bookingValueCentavos: 0,
    depositsReceivedCentavos: 0,
    clinicCollectedCentavos: 0,
    remainingCentavos: 0,
    unrecordedCentavos: 0,
  };

  for (const appointment of eligible) {
    const value = Number(appointment.price_php ?? 0) * 100;
    const deposit =
      appointment.source === "online_portal" &&
      appointment.payment_status === "paid"
        ? Number(appointment.amount_centavos ?? 0)
        : 0;
    const clinicPaid = Number(appointment.counter_paid_centavos ?? 0);
    const remaining = Math.max(0, value - deposit - clinicPaid);

    totals.bookings += 1;
    totals.bookingValueCentavos += value;
    totals.depositsReceivedCentavos += deposit;
    totals.clinicCollectedCentavos += clinicPaid;
    totals.remainingCentavos += remaining;
    if (appointment.status === "completed") totals.unrecordedCentavos += remaining;
  }

  return totals;
}

export function summarizeOnlineBookingAudit(appointments) {
  const totals = {
    onlineBookings: 0,
    onlineBookingsIncludingCancelled: 0,
    cancelledOnlineBookings: 0,
    onlineBookingValueCentavos: 0,
    onlineDepositExpectedCentavos: 0,
    depositsReceivedCentavos: 0,
    depositNotRecordedCentavos: 0,
    depositNotRecordedCount: 0,
    onlineDepositsPaid: 0,
    onlineDepositsPending: 0,
    onlineDepositsOther: 0,
    onlineDepositsNoStatus: 0,
    clinicBalanceExpectedCentavos: 0,
    completedClinicBalanceExpectedCentavos: 0,
    completedOnlineVisits: 0,
    counterBalanceRecordedCentavos: 0,
    counterBalanceRecordedCount: 0,
    upcomingBalanceCentavos: 0,
    upcomingBalanceCount: 0,
    completedUnrecordedCentavos: 0,
    completedUnrecordedCount: 0,
    cancelledPaidDepositBookings: 0,
    cancelledPaidDepositsCentavos: 0,
    paidTransactionMissing: false,
    paidAmountMismatch: false,
    counterRecordMismatch: false,
  };

  for (const appointment of appointments) {
    if (appointment.source !== "online_portal") continue;
    totals.onlineBookingsIncludingCancelled += 1;

    const transactionAmount = Number(appointment.transaction_amount_centavos ?? 0);
    if (!Number.isSafeInteger(transactionAmount) || transactionAmount < 0) {
      throw new RangeError("Online payment amount is outside the supported centavo range.");
    }
    if (
      appointment.transaction_status === "paid" &&
      appointment.payment_status !== "paid" &&
      appointment.payment_status !== "refunded"
    ) {
      totals.paidTransactionMissing = true;
    }

    const transactionWasPaid = appointment.transaction_status === "paid";
    const transactionPaid =
      appointment.payment_status === "paid" &&
      transactionWasPaid;
    if (appointment.status === "cancelled") {
      totals.cancelledOnlineBookings += 1;
      if (transactionWasPaid) {
        totals.cancelledPaidDepositBookings += 1;
        totals.cancelledPaidDepositsCentavos += transactionAmount;
      }
      continue;
    }

    const serviceValueCentavos = Number(appointment.price_php) * 100;
    if (!Number.isSafeInteger(serviceValueCentavos) || serviceValueCentavos < 0) {
      throw new RangeError("Online booking value is outside the supported centavo range.");
    }
    const expectedDepositCentavos = serviceValueCentavos / 2;
    if (!Number.isSafeInteger(expectedDepositCentavos)) {
      throw new RangeError("Expected online deposit is not an exact centavo amount.");
    }

    totals.onlineBookings += 1;
    totals.onlineBookingValueCentavos += serviceValueCentavos;
    totals.onlineDepositExpectedCentavos += expectedDepositCentavos;

    if (appointment.payment_status === "paid") {
      totals.onlineDepositsPaid += 1;
      if (appointment.transaction_status === "paid") {
        totals.depositsReceivedCentavos += transactionAmount;
        if (transactionAmount !== expectedDepositCentavos) {
          totals.paidAmountMismatch = true;
        }
      } else {
        totals.paidTransactionMissing = true;
      }
    } else if (appointment.payment_status === "pending") {
      totals.onlineDepositsPending += 1;
    } else if (appointment.payment_status == null) {
      totals.onlineDepositsNoStatus += 1;
    } else {
      totals.onlineDepositsOther += 1;
    }

    if (expectedDepositCentavos > (transactionPaid ? transactionAmount : 0)) {
      totals.depositNotRecordedCount += 1;
    }
    totals.depositNotRecordedCentavos +=
      expectedDepositCentavos - (transactionPaid ? transactionAmount : 0);

    if (appointment.status === "completed") {
      totals.completedOnlineVisits += 1;
      totals.completedClinicBalanceExpectedCentavos += expectedDepositCentavos;
      if (appointment.counter_paid_centavos == null) {
        totals.completedUnrecordedCount += 1;
      } else {
        const recordedCentavos = Number(appointment.counter_paid_centavos);
        if (!Number.isSafeInteger(recordedCentavos) || recordedCentavos < 0) {
          throw new RangeError("Recorded clinic balance is outside the supported centavo range.");
        }
        totals.counterBalanceRecordedCentavos += recordedCentavos;
        totals.counterBalanceRecordedCount += 1;
        if (recordedCentavos !== expectedDepositCentavos) {
          totals.counterRecordMismatch = true;
        }
      }
    } else {
      totals.upcomingBalanceCentavos += expectedDepositCentavos;
      totals.upcomingBalanceCount += 1;
    }
  }

  totals.clinicBalanceExpectedCentavos =
    totals.onlineBookingValueCentavos - totals.onlineDepositExpectedCentavos;
  totals.completedUnrecordedCentavos =
    totals.completedClinicBalanceExpectedCentavos - totals.counterBalanceRecordedCentavos;

  const depositStatuses =
    totals.onlineDepositsPaid +
    totals.onlineDepositsPending +
    totals.onlineDepositsOther +
    totals.onlineDepositsNoStatus;
  const partitionTotal =
    totals.depositsReceivedCentavos +
    totals.depositNotRecordedCentavos +
    totals.counterBalanceRecordedCentavos +
    totals.upcomingBalanceCentavos +
    totals.completedUnrecordedCentavos;
  totals.reconciliationMismatch =
    depositStatuses !== totals.onlineBookings ||
    partitionTotal !== totals.onlineBookingValueCentavos ||
    totals.paidTransactionMissing ||
    totals.paidAmountMismatch ||
    totals.counterRecordMismatch ||
    totals.depositNotRecordedCentavos < 0 ||
    totals.completedUnrecordedCentavos < 0;
  totals.reconciliationDifferenceCentavos =
    totals.onlineBookingValueCentavos - partitionTotal;
  return totals;
}
