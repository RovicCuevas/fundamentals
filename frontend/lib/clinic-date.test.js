import assert from "node:assert/strict";
import { test } from "node:test";

test("returns the date in the Asia/Manila clinic timezone", async () => {
  const { getClinicDate } = await import("./clinic-date.ts");

  assert.equal(getClinicDate(new Date("2026-12-01T15:59:59Z")), "2026-12-01");
  assert.equal(getClinicDate(new Date("2026-12-01T16:00:00Z")), "2026-12-02");
});
