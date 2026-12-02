import assert from "node:assert/strict";
import test from "node:test";
import { addDays } from "../src/lib/time.js";
import {
  buildDemandForecast,
  classifyDemandLevels,
  summarizeDemandDays,
} from "../src/services/demand-forecast.js";

const dates = (count) => Array.from({ length: count }, (_, index) => addDays("2026-06-01", index + 1));

test("classifies whole tied forecast-value groups without date splitting", () => {
  const days = dates(26).map((date, index) => ({
    date,
    predictedBookings: index < 5 ? 0.2 : index < 21 ? 0.4 : 0.6,
    isClosed: false,
  }));
  const forecast = classifyDemandLevels(days);
  const counts = Object.fromEntries(
    ["peak", "normal", "lower"].map((level) => [
      level,
      forecast.days.filter((day) => day.level === level).length,
    ]),
  );

  assert.deepEqual(counts, { peak: 5, normal: 16, lower: 5 });
  for (const value of [0.2, 0.4, 0.6]) {
    const levels = new Set(
      forecast.days.filter((day) => day.predictedBookings === value).map((day) => day.level),
    );
    assert.equal(levels.size, 1, `forecast value ${value} was split across levels`);
  }
  assert.equal(counts.peak + counts.normal + counts.lower, days.length);
});

test("omits a demand tail when its tied value group exceeds the 20 percent cap", () => {
  const days = dates(30).map((date, index) => ({
    date,
    predictedBookings: index < 7 ? 0.1 : index < 23 ? 0.4 : 0.7,
    isClosed: false,
  }));
  const forecast = classifyDemandLevels(days);

  assert.equal(forecast.days.filter((day) => day.level === "peak").length, 0);
  assert.equal(forecast.days.filter((day) => day.level === "lower").length, 0);
  assert.ok(forecast.days.every((day) => day.level === "normal"));
});

test("keeps all open days normal when their forecast values are identical", () => {
  const days = dates(30).map((date) => ({ date, predictedBookings: 2.5, isClosed: false }));
  const forecast = classifyDemandLevels(days);

  assert.equal(forecast.allDaysEqual, true);
  assert.ok(forecast.days.every((day) => day.level === "normal"));
});

test("marks closed days separately and excludes them from demand totals", () => {
  const today = "2026-06-01";
  const forecast = buildDemandForecast(today, [
    { date: addDays(today, -8), status: "cancelled" },
    { date: addDays(today, -15), status: "confirmed" },
    { date: addDays(today, -20), status: "completed" },
    { date: addDays(today, -40), status: "confirmed" },
    { date: addDays(today, -13), status: "declined" },
  ], [1, 2, 3, 4, 5, 6], 30);
  const dailyTotal = Math.round(
    forecast.days.reduce((sum, day) => sum + day.predictedBookings, 0) * 10,
  ) / 10;
  const counts = Object.fromEntries(
    ["peak", "normal", "lower"].map((level) => [
      level,
      forecast.days.filter((day) => day.level === level).length,
    ]),
  );

  assert.equal(forecast.historyBookingCount, 4);
  assert.equal(forecast.weekdayHistory.reduce((sum, day) => sum + day.bookingCount, 0), 4);
  assert.equal(forecast.days.length, 30);
  assert.equal(forecast.openDayCount, 26);
  assert.equal(forecast.closedDayCount, 4);
  assert.ok(forecast.days.filter((day) => day.weekday === 0).every((day) => day.isClosed));
  assert.ok(forecast.days.filter((day) => day.isClosed).every(
    (day) => day.level === "closed" && day.predictedBookings === 0,
  ));
  assert.equal(counts.peak + counts.normal + counts.lower, forecast.openDayCount);
  assert.equal(forecast.predictedTotal, dailyTotal);
  assert.equal(forecast.lowData, true);
  assert.equal(forecast.lowDataThreshold, 30);
  assert.equal(typeof forecast.changePct, "number");
});

test("does not classify closed days as demand levels when no weekday is open", () => {
  const forecast = buildDemandForecast("2026-06-01", [], [], 30);

  assert.equal(forecast.predictedTotal, 0);
  assert.equal(forecast.changePct, null);
  assert.equal(forecast.openDayCount, 0);
  assert.equal(forecast.closedDayCount, 30);
  assert.ok(forecast.days.every((day) => day.level === "closed"));
});

test("reports no percentage change when open-day baseline is zero", () => {
  const forecast = buildDemandForecast("2026-06-01", [], [1, 2, 3, 4, 5, 6], 30);

  assert.equal(forecast.changePct, null);
});

test("does not show a low-data warning at the approved threshold", () => {
  const today = "2026-06-01";
  const appointments = Array.from({ length: 30 }, (_, index) => ({
    date: addDays(today, -index - 1),
    status: "confirmed",
  }));
  const forecast = buildDemandForecast(today, appointments, [0, 1, 2, 3, 4, 5, 6], 30);

  assert.equal(forecast.historyBookingCount, 30);
  assert.equal(forecast.lowData, false);
});

test("supports the allowed forecast lengths without changing classification behavior", () => {
  for (const range of [7, 14, 30]) {
    const forecast = buildDemandForecast(
      "2026-06-01",
      [{ date: "2026-05-30", status: "confirmed" }],
      [0, 1, 2, 3, 4, 5, 6],
      30,
      range,
    );

    assert.equal(forecast.days.length, range);
    assert.equal(
      Math.round(forecast.days.reduce((sum, day) => sum + day.predictedBookings, 0) * 10) / 10,
      forecast.predictedTotal,
    );
  }
});

test("summarizes open-day extremes, choosing the earliest tied day", () => {
  const summary = summarizeDemandDays([
    { date: "2026-06-02", weekday: 2, isClosed: false, predictedBookings: 0.2 },
    { date: "2026-06-03", weekday: 3, isClosed: false, predictedBookings: 0.8 },
    { date: "2026-06-04", weekday: 4, isClosed: true, predictedBookings: 0 },
    { date: "2026-06-05", weekday: 5, isClosed: false, predictedBookings: 0.2 },
    { date: "2026-06-06", weekday: 6, isClosed: false, predictedBookings: 0.8 },
  ]);

  assert.deepEqual(summary, {
    busiest: { date: "2026-06-03", weekday: 3, additionalDays: 1 },
    slowest: { date: "2026-06-02", weekday: 2, additionalDays: 1 },
  });
});

test("hides demand extremes when all open days are equal or none are open", () => {
  assert.deepEqual(
    summarizeDemandDays([
      { date: "2026-06-02", weekday: 2, isClosed: false, predictedBookings: 0.4 },
      { date: "2026-06-03", weekday: 3, isClosed: false, predictedBookings: 0.4 },
    ]),
    { busiest: null, slowest: null },
  );
  assert.deepEqual(
    summarizeDemandDays([
      { date: "2026-06-02", weekday: 2, isClosed: true, predictedBookings: 0 },
    ]),
    { busiest: null, slowest: null },
  );
});
