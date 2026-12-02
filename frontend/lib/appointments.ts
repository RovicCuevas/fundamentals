import { readJsonResponse } from "./api-response";

export type Service = {
  id: number;
  name: string;
  category: string;
  description: string;
  pricePhp: number;
  durationMin: number;
  prepGuidelines: string;
  active?: boolean;

  // Follow-up configuration
  followUpEnabled?: boolean;
  followUpIntervalDays?: number | null;
};

export type Dentist = {
  id: number;
  name: string;
  specialty: string;
  status: string;
  bio?: string;
  active?: boolean;
  ratingAverage?: number | null;
  reviewCount?: number;
  profileImageUrl?: string;
  reviews?: Array<{ rating: number; comment: string; createdAt: string }>;
};

export type PatientReview = {
  rating: number;
  comment: string;
  isPublic: boolean;
  createdAt: string;
};

export type Appointment = {
  id: number;
  reference: string;
  status: "pending" | "confirmed" | "declined" | "cancelled" | "completed" | "no_show";
  needsAttention?: boolean;
  source: string;
  date: string;
  startTime: string;
  endTime: string;
  notes: string | null;
  statusReason: string | null;
  canCompleteEarly?: boolean;
  patient: { id: number; code: string; fullName: string; phone: string | null; hasAccount: boolean };
  dentist: { id: number; name: string; specialty: string };
  service: {
    id: number;
    name: string;
    category: string;
    pricePhp: number;
    durationMin: number;
    followUpEnabled?: boolean;
    followUpIntervalDays?: number | null;
  };
  payment: {
    status: string;
    depositAmountPhp: number;
    amountPaidPhp?: number;
    expiresAt?: string;
    refundStatus?: "pending" | "succeeded" | "failed";
    refundAmountPhp?: number;
  };
  patientReview?: PatientReview | null;
  createdAt: string;
};

type ApiError = {
  error?: {
    code?: string;
    message?: string;
    details?: Record<string, string>;
  };
};

export class ApiRequestError extends Error {
  code?: string;

  constructor(message: string, code?: string) {
    super(message);
    this.name = "ApiRequestError";
    this.code = code;
  }
}

export type AdminInsights = {
  range: { from: string; to: string };
  diagnosticScope: {
    appointmentStatus: "all";
    dentistId: number | null;
  };
  kpis: {
    appointments: number;
    completedRevenuePhp: number;
    cancellationRatePct: number;
    noShowCount: number;
  };
  servicePerformance: Array<{
    serviceId: number;
    name: string;
    category: string;
    bookings: number;
    statusCounts: {
      pending: number;
      confirmed: number;
      declined: number;
      cancelled: number;
      completed: number;
      noShow: number;
    };
    completed: number;
    cancelled: number;
    revenuePhp: number;
  }>;
  cancellationSlots: Array<{
    time: string;
    total: number;
    cancelled: number;
    cancellationRatePct: number;
  }>;
  demographics: Array<{ category: string; ageBand: string; sex: string; appointments: number }>;
  paymentAudit: {
    revenueMonth: string;
    revenueStatus: RevenueAppointmentStatus;
    onlineBookings: number;
    onlineDepositsPaid: number;
    onlineDepositsPending: number;
    onlineDepositExpectedPhp: number;
    depositsReceivedPhp: number;
    onlineBookingValuePhp: number;
    clinicBalanceExpectedPhp: number;
    counterBalanceSettledPhp: number;
    counterBalanceUnrecordedPhp: number;
    onlineBookingValueCentavos: number;
    onlineBookingsIncludingCancelled: number;
    cancelledOnlineBookings: number;
    onlineDepositExpectedCentavos: number;
    depositsReceivedCentavos: number;
    depositNotRecordedCentavos: number;
    depositNotRecordedCount: number;
    onlineDepositsOther: number;
    onlineDepositsPendingForChart: number;
    onlineDepositsNoStatus: number;
    clinicBalanceExpectedCentavos: number;
    completedClinicBalanceExpectedCentavos: number;
    completedOnlineVisits: number;
    counterBalanceRecordedCentavos: number;
    counterBalanceRecordedCount: number;
    upcomingBalanceCentavos: number;
    upcomingBalanceCount: number;
    completedUnrecordedCentavos: number;
    completedUnrecordedCount: number;
    cancelledPaidDepositBookings: number;
    cancelledPaidDepositsCentavos: number;
    reconciliationMismatch: boolean;
    reconciliationDifferenceCentavos: number;
    counterSettlementsTracked: boolean;
    counterPayments: Array<{
      appointmentId: number;
      patientName: string;
      date: string;
      service: string;
      amountDuePhp: number;
      settledPhp: number;
      status: "settled" | "unrecorded";
    }>;
  };
  demandForecast: {
    forecastDays: 7 | 14 | 30;
    dentistId: number | null;
    dentists: Array<{ id: number; name: string }>;
    days: Array<{
      date: string;
      weekday: number;
      isClosed: boolean;
      predictedBookings: number;
      weekdayBaseline: number;
      level: "peak" | "normal" | "lower" | "closed";
    }>;
    summary: {
      busiest: { date: string; weekday: number; additionalDays: number } | null;
      slowest: { date: string; weekday: number; additionalDays: number } | null;
    };
    predictedTotal: number;
    changePct: number | null;
    historyBookingCount: number;
    weekdayHistory: Array<{
      weekday: number;
      bookingCount: number;
      baseline: number;
    }>;
    openWeekdays: number[];
    openDayCount: number;
    closedDayCount: number;
    lowData: boolean;
    lowDataThreshold: number;
    allDaysEqual: boolean;
  };
  revenueProjection: {
    month: string;
    status: RevenueAppointmentStatus;
    from: string;
    to: string;
    confirmedBookings: number;
    projectedRevenueCentavos: number;
    projectedRevenuePhp: number;
    confirmedDepositsCentavos: number;
    confirmedDepositsPhp: number;
    clinicBalanceExpectedCentavos: number;
    clinicBalanceExpectedPhp: number;
    previousMonth: string;
    previousMonthRevenueCentavos: number;
    revenueChangeCentavos: number;
    revenueChangePct: number | null;
    revenueTrend: "higher" | "lower" | "unchanged";
  };
  noShowRisk: Array<{
    appointmentId: number;
    patientName: string;
    date: string;
    startTime: string;
    service: string;
    score: number;
    level: "low" | "medium" | "high";
    reason: string;
  }>;
  supplyForecast: Array<{ category: string; service: string; appointments: number }>;
};

export type RevenueAppointmentStatus = "all" | "confirmed" | "completed";

export async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });

  if (response.status === 204) return undefined as T;

  const result = await readJsonResponse<T & ApiError>(response);
  if (!response.ok) {
    const message = result.error?.message ?? "The request could not be completed.";
    const details = result.error?.details ? Object.values(result.error.details).join(". ") : "";
    throw new ApiRequestError(details ? `${message}: ${details}` : message, result.error?.code);
  }
  return result;
}

export function getAdminInsights(
  from: string | undefined,
  to: string | undefined,
  forecastDays: 7 | 14 | 30,
  dentistId: number | null,
  revenueMonth: string,
  revenueStatus: RevenueAppointmentStatus,
) {
  const params = new URLSearchParams();
  if (from) params.set("from", from);
  if (to) params.set("to", to);
  params.set("forecastDays", String(forecastDays));
  if (dentistId !== null) params.set("dentistId", String(dentistId));
  params.set("revenueMonth", revenueMonth);
  params.set("revenueStatus", revenueStatus);
  return apiRequest<AdminInsights>(`/api/admin/insights${params.size ? `?${params}` : ""}`, { cache: "no-store" });
}

export function recordClinicSettlement(appointmentId: number) {
  return apiRequest<{ appointmentId: number; amountPhp: number; status: "settled" }>(
    `/api/admin/appointments/${appointmentId}/settlement`,
    { method: "POST", body: JSON.stringify({}) },
  );
}

export function getServices(includeInactive = false) {
  return apiRequest<{ items: Service[] }>(`/api/services${includeInactive ? "?includeInactive=1" : ""}`);
}

export function getDentists(includeInactive = false) {
  return apiRequest<{ items: Dentist[] }>(`/api/dentists${includeInactive ? "?includeInactive=1" : ""}`);
}

export function createClinicService(data: Omit<Service, "id" | "active">) {
  return apiRequest<Service>("/api/services", { method: "POST", body: JSON.stringify(data) });
}

export function updateClinicService(id: number, data: Partial<Omit<Service, "id">>) {
  return apiRequest<Service>(`/api/services/${id}`, { method: "PATCH", body: JSON.stringify(data) });
}

export function deleteClinicService(id: number) {
  return apiRequest<void>(`/api/services/${id}`, { method: "DELETE" });
}

export function createClinicDentist(data: {
  fullName: string;
  specialty: string;
  bio: string;
  imageBase64?: string;
  contentType?: "image/jpeg" | "image/png" | "image/webp";
}) {
  return apiRequest<Dentist>("/api/dentists", { method: "POST", body: JSON.stringify(data) });
}

export function updateClinicDentist(id: number, data: Partial<{
  fullName: string;
  specialty: string;
  bio: string;
  active: boolean;
  imageBase64: string;
  contentType: "image/jpeg" | "image/png" | "image/webp";
}>) {
  return apiRequest<Dentist>(`/api/dentists/${id}`, { method: "PATCH", body: JSON.stringify(data) });
}

export function deleteClinicDentist(id: number) {
  return apiRequest<void>(`/api/dentists/${id}`, { method: "DELETE" });
}

export function submitAppointmentReview(
  appointmentId: number,
  data: { rating: number; comment: string; isPublic: boolean },
) {
  return apiRequest<{
    id: number;
    dentistId: number;
    rating: number;
    comment: string;
    isPublic: boolean;
    createdAt: string;
  }>(`/api/appointments/${appointmentId}/review`, {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function abandonPayment(appointmentId: number) {
  return apiRequest<Appointment>(`/api/appointments/${appointmentId}/abandon-payment`, {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export function subscribeToClinicCatalog(onUpdate: () => void) {
  const stream = new EventSource("/api/stream", { withCredentials: true });
  stream.addEventListener("clinic.catalog.updated", onUpdate);
  return () => {
    stream.removeEventListener("clinic.catalog.updated", onUpdate);
    stream.close();
  };
}

export function subscribeToPublicClinicCatalog(onUpdate: () => void) {
  const stream = new EventSource("/api/catalog/stream");
  stream.addEventListener("clinic.catalog.updated", onUpdate);
  stream.addEventListener("dentist.review.updated", onUpdate);
  return () => {
    stream.removeEventListener("clinic.catalog.updated", onUpdate);
    stream.removeEventListener("dentist.review.updated", onUpdate);
    stream.close();
  };
}

export function getAvailabilityCalendar(dentistId: number, serviceId: number, month: string) {
  return apiRequest<{
    days: Array<{ date: string; dayStatus: string; availableSlots: number }>;
  }>(`/api/dentists/${dentistId}/availability/calendar?month=${month}&serviceId=${serviceId}`);
}

export function getDayAvailability(dentistId: number, serviceId: number, date: string) {
  return apiRequest<{
    dayStatus: string;
    slots: Array<{ startTime: string; endTime: string; available: boolean; reason?: string }>;
  }>(`/api/dentists/${dentistId}/availability?date=${date}&serviceId=${serviceId}`);
}

export function getRescheduleAvailability(appointmentId: number, date: string) {
  const query = new URLSearchParams({ date });
  return apiRequest<{
    dayStatus: string;
    slots: Array<{ startTime: string; endTime: string; available: boolean; reason?: string }>;
  }>(`/api/appointments/${appointmentId}/availability?${query}`, { cache: "no-store" });
}

export function getAppointments(query: string) {
  return apiRequest<{ items: Appointment[]; total: number; page: number; pageSize: number }>(
    `/api/appointments?${query}`,
  );
}

export function getAppointment(appointmentId: number) {
  return apiRequest<Appointment>(
    `/api/appointments/${appointmentId}`,
  );
}

export type PatientProfile = {
  id: number;
  code: string;
  fullName: string;
  phone: string | null;
  email: string | null;
  birthDate?: string | null;
  sex?: "female" | "male" | "other" | null;
  medicalNotes?: string | null;
};

export type AdminPatientListItem = {
  id: number;
  patientId: string | null;
  patientName: string;
  gender: "female" | "male" | "other" | null;
  age: number | null;
  contactNumber: string | null;
  email: string | null;
  lastVisit: string | null;
  lastService: string | null;
  nextAppointment: { date: string; time: string } | null;
  status: "active" | "inactive";
};

export type AdminPatientDetails = {
  id: number;
  patientId: string | null;
  fullName: string;
  birthDate: string | null;
  age: number | null;
  sex: "female" | "male" | "other" | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  emergencyContact: string | null;
  archived: boolean;
};

export type AdminPatientListQuery = {
  q?: string;
  status?: "all" | "active" | "inactive" | "archived";
  dentistId?: number;
  lastVisitFrom?: string;
  lastVisitTo?: string;
  hasUpcomingAppointment?: "yes" | "no";
  sort?: "patientName" | "patientId" | "age" | "lastVisit" | "nextAppointment";
  order?: "asc" | "desc";
  page: number;
  pageSize: number;
};

export function getAdminPatients(query: AdminPatientListQuery) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== "") params.set(key, String(value));
  }
  return apiRequest<{
    items: AdminPatientListItem[];
    total: number;
    page: number;
    pageSize: number;
  }>(`/api/admin/patients?${params}`, { cache: "no-store" });
}

export function getAdminPatient(patientId: number) {
  return apiRequest<AdminPatientDetails>(`/api/admin/patients/${patientId}`, { cache: "no-store" });
}

export function updateAdminPatient(patientId: number, input: {
  fullName: string;
  birthDate: string | null;
  sex: "female" | "male" | "other" | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  emergencyContact: string | null;
}) {
  return apiRequest<AdminPatientDetails>(`/api/admin/patients/${patientId}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function archiveAdminPatient(patientId: number) {
  return apiRequest<{ id: number; archived: boolean }>(`/api/admin/patients/${patientId}/archive`, {
    method: "POST",
  });
}

export function restoreAdminPatient(patientId: number) {
  return apiRequest<{ id: number; archived: boolean }>(`/api/admin/patients/${patientId}/restore`, {
    method: "POST",
  });
}

export function bulkArchiveAdminPatients(patientIds: number[]) {
  return apiRequest<{ patientIds: number[]; archived: boolean }>("/api/admin/patients/bulk-archive", {
    method: "POST",
    body: JSON.stringify({ patientIds }),
  });
}

export function bulkRestoreAdminPatients(patientIds: number[]) {
  return apiRequest<{ patientIds: number[]; archived: boolean }>("/api/admin/patients/bulk-restore", {
    method: "POST",
    body: JSON.stringify({ patientIds }),
  });
}

export function deleteAdminPatient(patientId: number) {
  return apiRequest<{ deleted: boolean }>(`/api/admin/patients/${patientId}`, { method: "DELETE" });
}

export async function exportAdminPatientsCsv(patientIds: number[]) {
  const response = await fetch("/api/admin/patients/export.csv", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ patientIds }),
  });
  if (!response.ok) {
    const result = await readJsonResponse<ApiError>(response);
    const message = result.error?.message ?? "The request could not be completed.";
    const details = result.error?.details ? Object.values(result.error.details).join(". ") : "";
    throw new ApiRequestError(details ? `${message}: ${details}` : message, result.error?.code);
  }
  return response.blob();
}

export function getMyPatientProfile() {
  return apiRequest<PatientProfile>("/api/patients/me");
}

export function updateMyPatientProfile(input: {
  fullName?: string;
  birthDate?: string | null;
  sex?: "female" | "male" | "other" | null;
  phone?: string;
}) {
  return apiRequest<PatientProfile>("/api/patients/me", {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function searchPatients(query: string) {
  return apiRequest<{ items: PatientProfile[]; total: number }>(
    `/api/patients?q=${encodeURIComponent(query)}&pageSize=20`,
  );
}

export function getDentistNotes(patientId: number) {
  return apiRequest<{ patientId: number; notes: string }>(`/api/patients/${patientId}/dentist-notes`);
}

export function saveDentistNotes(patientId: number, notes: string) {
  return apiRequest<{ patientId: number; notes: string }>(`/api/patients/${patientId}/dentist-notes`, {
    method: "PATCH",
    body: JSON.stringify({ notes }),
  });
}

export type DentistPatientNote = {
  id: number;
  patientId: number;
  createdBy: number;
  body: string;
  createdAt: string | null;
  updatedAt: string | null;
};

export function getDentistPatientNotes(patientId: number) {
  return apiRequest<{ patientId: number; items: DentistPatientNote[] }>(`/api/patients/${patientId}/dentist-notes/entries`);
}

export function createDentistPatientNote(patientId: number, body: string) {
  return apiRequest<DentistPatientNote>(`/api/patients/${patientId}/dentist-notes/entries`, {
    method: "POST",
    body: JSON.stringify({ body }),
  });
}

export function updateDentistPatientNote(patientId: number, noteId: number, body: string) {
  return apiRequest<DentistPatientNote>(`/api/patients/${patientId}/dentist-notes/entries/${noteId}`, {
    method: "PATCH",
    body: JSON.stringify({ body }),
  });
}

export function deleteDentistPatientNote(patientId: number, noteId: number) {
  return apiRequest<{ deleted: boolean }>(`/api/patients/${patientId}/dentist-notes/entries/${noteId}`, {
    method: "DELETE",
  });
}

export function createPatientProfile(input: {
  fullName: string;
  birthDate: string;
  sex: "female" | "male" | "other";
  phone?: string;
  email?: string;
}) {
  return apiRequest<PatientProfile>("/api/patients", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function getPaymentConfig() {
  return apiRequest<{
    enabled: boolean;
    depositPercent: number;
    paymentMethods: string[];
    message?: string;
  }>("/api/payments/config");
}

export function startPaymentCheckout(appointmentId: number, totalServiceAmount?: number) {
  return apiRequest<{
    appointmentId: number;
    status: string;
    depositAmountPhp: number;
    remainingAmountPhp: number;
    checkoutUrl: string;
  }>("/create-checkout-session", {
    method: "POST",
    body: JSON.stringify({ appointmentId, ...(totalServiceAmount !== undefined ? { totalServiceAmount } : {}) }),
  });
}

export function verifyAppointmentPayment(appointmentId: number) {
  return apiRequest<{
    appointmentId: number;
    status: string;
    paymentStatus: string;
    bookingStatus: Appointment["status"];
    depositAmountPhp: number;
    remainingAmountPhp: number;
    paymentId: string | null;
    amountPaidPhp: number;
    checkoutUrl: string;
  }>(`/api/payments/${appointmentId}`);
}

export function createSlotHold(input: {
  serviceId: number;
  dentistId: number;
  date: string;
  startTime: string;
  ignoreApptId?: number;
}) {
  return apiRequest<{ id: number; expiresAt: string; secondsLeft: number }>("/api/slot-holds", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function releaseSlotHold(id: number) {
  return apiRequest<void>(`/api/slot-holds/${id}`, { method: "DELETE" });
}

export async function sendConversationImage(conversationId: number, file: File) {
  const imageDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Could not read this image."));
    reader.onerror = () => reject(new Error("Could not read this image."));
    reader.readAsDataURL(file);
  });
  const comma = imageDataUrl.indexOf(",");
  if (comma < 0) throw new Error("Could not encode this image.");
  return apiRequest(`/api/conversations/${conversationId}/images`, {
    method: "POST",
    body: JSON.stringify({
      fileName: file.name,
      contentType: file.type,
      imageBase64: imageDataUrl.slice(comma + 1),
    }),
  });
}

export function createAppointment(input: {
  serviceId: number;
  dentistId: number;
  date: string;
  startTime: string;
  notes?: string;
  holdId?: number;
  patientId?: number;
  source?: "walk_in" | "messenger";
  followUpFrom?: number;
}) {
  return apiRequest<Appointment>("/api/appointments", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateAppointmentStatus(id: number, status: "confirmed" | "declined" | "cancelled" | "completed" | "no_show") {
  return apiRequest<Appointment>(`/api/appointments/${id}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status }),
  });
}

export function rescheduleAppointment(id: number, input: { date: string; startTime: string; dentistId?: number; holdId?: number }) {
  return apiRequest<Appointment>(`/api/appointments/${id}/reschedule`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

const SERVICE_COLORS: Record<string, string> = {
  preventive: "#0f9f75",
  diagnostic: "#0284c7",
  restorative: "#d97706",
  surgery: "#e11d48",
  endodontics: "#7c3aed",
  cosmetic: "#c026d3",
  orthodontics: "#4f46e5",
  general: "#2563eb",
};

export function serviceColor(category: string) {
  return SERVICE_COLORS[category.toLowerCase()] ?? "#475569";
}

export function formatAppointmentDate(date: string, options?: Intl.DateTimeFormatOptions) {
  return new Date(`${date}T12:00:00`).toLocaleDateString("en-PH", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    ...options,
  });
}

export function formatAppointmentTime(time: string) {
  const [hours, minutes] = time.split(":").map(Number);
  return new Date(2000, 0, 1, hours, minutes).toLocaleTimeString("en-PH", {
    hour: "numeric",
    minute: "2-digit",
  });
}

// ---------- Follow-up recommendations ----------

export type AppointmentFollowUp = {
  id: number;
  recommendedDate: string;
  status: "active" | "completed" | "cancelled";
  createdAt: string;
};

export type FollowUpBooking = {
  id: number;
  status: Appointment["status"];
  date: string;
  startTime: string;
};

export type AppointmentFollowUpResponse = {
  appointmentId: number;
  appointmentStatus: Appointment["status"];
  enabled: boolean;
  intervalDays: number | null;
  suggestedDate: string | null;
  followUp: AppointmentFollowUp | null;
  booking: FollowUpBooking | null;
};

// Retrieve the follow-up recommendation.
export function getAppointmentFollowUp(appointmentId: number) {
  return apiRequest<AppointmentFollowUpResponse>(
    `/api/appointments/${appointmentId}/follow-up`,
  );
}

// Save a dentist-approved follow-up recommendation.
export function createAppointmentFollowUp(
  appointmentId: number,
  recommendedDate: string,
) {
  return apiRequest<
    AppointmentFollowUp & { appointmentId: number }
  >(
    `/api/appointments/${appointmentId}/follow-up`,
    {
      method: "POST",
      body: JSON.stringify({ recommendedDate }),
    },
  );
}
