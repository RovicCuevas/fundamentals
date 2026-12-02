import assert from "node:assert/strict";
import test from "node:test";
import { formatDentistName } from "./format-dentist-name.ts";

test("does not duplicate an existing doctor title", () => {
  assert.equal(formatDentistName("Dr. Petil"), "Dr. Petil");
});

test("adds the doctor title when it is missing", () => {
  assert.equal(formatDentistName("Petil"), "Dr. Petil");
});
