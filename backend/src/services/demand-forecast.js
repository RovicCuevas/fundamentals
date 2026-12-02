import { addDays, weekdayOf } from "../lib/time.js";

export const DEMAND_FORECAST_LOW_DATA_THRESHOLD = 30;

export function classifyDemandLevels(days) {
  const openDays = days.filter((day) => !day.isClosed);
  const rankedDays = [...openDays].sort(
    (a, b) => a.predictedBookings - b.predictedBookings,
  );
  const valueGroups = [];
  for (const day of rankedDays) {
    const lastGroup = valueGroups[valueGroups.length - 1];
    if (lastGroup?.value === day.predictedBookings) {
      lastGroup.count += 1;
    } else {
      valueGroups.push({ value: day.predictedBookings, count: 1 });
    }
  }
  const allDaysEqual = valueGroups.length <= 1;
  const tailSize = Math.ceil(openDays.length * 0.2);
  const selectTailValues = (groups) => {
    const values = new Set();
    let selectedCount = 0;
    for (const group of groups) {
      if (selectedCount + group.count > tailSize) break;
      values.add(group.value);
      selectedCount += group.count;
    }
    return values;
  };
  const lowerValues = allDaysEqual ? new Set() : selectTailValues(valueGroups);
  const peakValues = allDaysEqual ? new Set() : selectTailValues([...valueGroups].reverse());

  return {
    allDaysEqual,
    days: days.map((day) => ({
      ...day,
      level: day.isClosed
        ? "closed"
        : allDaysEqual
          ? "normal"
          : peakValues.has(day.predictedBookings)
            ? "peak"
            : lowerValues.has(day.predictedBookings)
              ? "lower"
              : "normal",
    })),
  };
}

export function summarizeDemandDays(days) {
  const openDays = days.filter((day) => !day.isClosed);
  const values = new Set(openDays.map((day) => day.predictedBookings));
  if (openDays.length === 0 || values.size === 1) {
    return { busiest: null, slowest: null };
  }

  const summarizeExtreme = (value) => {
    const matches = openDays
      .filter((day) => day.predictedBookings === value)
      .sort((a, b) => a.date.localeCompare(b.date));
    return {
      date: matches[0].date,
      weekday: matches[0].weekday,
      additionalDays: matches.length - 1,
    };
  };
  const valuesByDemand = openDays.map((day) => day.predictedBookings);

  return {
    busiest: summarizeExtreme(Math.max(...valuesByDemand)),
    slowest: summarizeExtreme(Math.min(...valuesByDemand)),
  };
}

export function buildDemandForecast(
  today,
  appointments,
  openWeekdays,
  lowDataThreshold = DEMAND_FORECAST_LOW_DATA_THRESHOLD,
  forecastDays = 30,
) {
  const history = appointments.filter((appointment) => appointment.status !== "cancelled");
  const priorStart = addDays(today, -60);
  const recentStart = addDays(today, -30);
  const priorCount = history.filter((appointment) =>
    appointment.date >= priorStart && appointment.date < recentStart,
  ).length;
  const recentCount = history.filter((appointment) =>
    appointment.date >= recentStart && appointment.date < today,
  ).length;
  const trendFactor = priorCount ? Math.max(0.65, Math.min(1.5, recentCount / priorCount)) : 1;
  const historyStart = addDays(today, -56);
  const weekdayCounts = new Map(Array.from({ length: 7 }, (_, weekday) => [weekday, 0]));
  for (const appointment of history) {
    if (appointment.date < historyStart || appointment.date >= today) continue;
    const weekday = weekdayOf(appointment.date);
    weekdayCounts.set(weekday, weekdayCounts.get(weekday) + 1);
  }
  const weekdayHistory = Array.from({ length: 7 }, (_, weekday) => {
    const bookingCount = weekdayCounts.get(weekday);
    return { weekday, bookingCount, baseline: bookingCount / 8 };
  });
  const historyBookingCount = weekdayHistory.reduce((sum, day) => sum + day.bookingCount, 0);
  const openWeekdaySet = new Set(openWeekdays);
  const forecastPoints = Array.from({ length: forecastDays }, (_, index) => {
    const date = addDays(today, index + 1);
    const weekday = weekdayOf(date);
    const weekdayBaseline = weekdayHistory[weekday].baseline;
    const isClosed = !openWeekdaySet.has(weekday);
    return {
      date,
      weekday,
      isClosed,
      weekdayBaseline,
      predictedBookings: isClosed
        ? 0
        : Math.round(weekdayBaseline * trendFactor * 10) / 10,
    };
  });
  const { days, allDaysEqual } = classifyDemandLevels(forecastPoints);
  const openDays = days.filter((day) => !day.isClosed);
  const predictedTotal = Math.round(
    openDays.reduce((sum, day) => sum + day.predictedBookings, 0) * 10,
  ) / 10;
  const baselineTotal = openDays.reduce((sum, day) => sum + day.weekdayBaseline, 0);

  return {
    days,
    summary: summarizeDemandDays(days),
    predictedTotal,
    changePct: baselineTotal ? Math.round((predictedTotal / baselineTotal - 1) * 100) : null,
    historyBookingCount,
    weekdayHistory,
    openWeekdays: [...openWeekdaySet].sort((a, b) => a - b),
    openDayCount: openDays.length,
    closedDayCount: days.length - openDays.length,
    lowData: historyBookingCount < lowDataThreshold,
    lowDataThreshold,
    allDaysEqual,
  };
}
