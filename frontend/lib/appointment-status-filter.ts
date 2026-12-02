import type { Appointment } from "./appointments";

export type AppointmentStatusFilter =
  | "all"
  | "confirmed"
  | "completed"
  | "cancelled"
  | "pending"
  | "no_show";

export const APPOINTMENT_STATUS_FILTERS: readonly {
  value: AppointmentStatusFilter;
  label: string;
  hideWhenEmpty?: boolean;
}[] = [
  { value: "all", label: "All" },
  { value: "confirmed", label: "Confirmed" },
  { value: "completed", label: "Completed" },
  { value: "cancelled", label: "Cancelled" },
  { value: "pending", label: "Pending", hideWhenEmpty: true },
  { value: "no_show", label: "No-show", hideWhenEmpty: true },
];

export function getVisibleAppointmentStatusFilters(
  counts: Record<AppointmentStatusFilter, number>,
) {
  return APPOINTMENT_STATUS_FILTERS.filter(
    ({ value, hideWhenEmpty }) => !hideWhenEmpty || counts[value] > 0,
  );
}

export function countAppointmentStatuses(
  appointments: readonly Pick<Appointment, "status">[],
): Record<AppointmentStatusFilter, number> {
  const counts: Record<AppointmentStatusFilter, number> = {
    all: appointments.length,
    confirmed: 0,
    completed: 0,
    cancelled: 0,
    pending: 0,
    no_show: 0,
  };

  for (const appointment of appointments) {
    if (appointment.status !== "declined") counts[appointment.status] += 1;
  }

  return counts;
}

export function filterAppointmentsByStatus<T extends Pick<Appointment, "status">>(
  appointments: readonly T[],
  status: AppointmentStatusFilter,
): T[] {
  return status === "all"
    ? [...appointments]
    : appointments.filter((appointment) => appointment.status === status);
}
