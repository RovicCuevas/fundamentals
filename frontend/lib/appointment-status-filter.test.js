import assert from "node:assert/strict";
import { test } from "node:test";

test("counts each listed status while All includes declined appointments", async () => {
  const { countAppointmentStatuses, getVisibleAppointmentStatusFilters } =
    await import("./appointment-status-filter.ts");
  const appointments = [
    { status: "confirmed" },
    { status: "completed" },
    { status: "cancelled" },
    { status: "pending" },
    { status: "no_show" },
    { status: "declined" },
  ];

  assert.deepEqual(countAppointmentStatuses(appointments), {
    all: 6,
    confirmed: 1,
    completed: 1,
    cancelled: 1,
    pending: 1,
    no_show: 1,
  });
  assert.deepEqual(
    getVisibleAppointmentStatusFilters(countAppointmentStatuses(appointments))
      .map(({ value }) => value),
    ["all", "confirmed", "completed", "cancelled", "pending", "no_show"],
  );
});

test("filters appointments without changing their order", async () => {
  const { filterAppointmentsByStatus } = await import("./appointment-status-filter.ts");
  const appointments = [
    { id: 1, status: "confirmed" },
    { id: 2, status: "pending" },
    { id: 3, status: "confirmed" },
    { id: 4, status: "declined" },
  ];

  assert.deepEqual(
    filterAppointmentsByStatus(appointments, "confirmed"),
    [{ id: 1, status: "confirmed" }, { id: 3, status: "confirmed" }],
  );
  assert.deepEqual(filterAppointmentsByStatus(appointments, "all"), appointments);
});

test("keeps core filters visible and hides empty Pending and No-show filters", async () => {
  const { countAppointmentStatuses, getVisibleAppointmentStatusFilters } =
    await import("./appointment-status-filter.ts");
  const counts = countAppointmentStatuses([
    { status: "confirmed" },
    { status: "declined" },
  ]);

  assert.deepEqual(
    getVisibleAppointmentStatusFilters(counts).map(({ value }) => value),
    ["all", "confirmed", "completed", "cancelled"],
  );
});
