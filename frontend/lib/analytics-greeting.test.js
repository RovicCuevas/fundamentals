import assert from "node:assert/strict";
import { test } from "node:test";

test("uses clinic-local hour boundaries and the formatted dentist name", async () => {
  const [{ getAnalyticsGreeting }, { formatDentistName }] = await Promise.all([
    import("./analytics-greeting.ts"),
    import("./format-dentist-name.ts"),
  ]);

  assert.equal(getAnalyticsGreeting(new Date("2026-12-02T03:59:00Z"), formatDentistName("Petil")), "Good morning, Dr. Petil");
  assert.equal(getAnalyticsGreeting(new Date("2026-12-02T04:00:00Z"), formatDentistName("Petil")), "Good afternoon, Dr. Petil");
  assert.equal(getAnalyticsGreeting(new Date("2026-12-02T09:59:00Z"), formatDentistName("Dr. Petil")), "Good afternoon, Dr. Petil");
  assert.equal(getAnalyticsGreeting(new Date("2026-12-02T10:00:00Z"), formatDentistName("Dr. Petil")), "Good evening, Dr. Petil");
  assert.equal(getAnalyticsGreeting(new Date("2026-12-01T16:00:00Z"), formatDentistName("Petil")), "Good morning, Dr. Petil");
  assert.equal(getAnalyticsGreeting(new Date("2026-12-02T03:59:00Z"), "  "), "Good morning");
});
