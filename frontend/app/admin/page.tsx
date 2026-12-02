"use client";

import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/components/auth/auth-provider";
import { getAnalyticsGreeting } from "@/lib/analytics-greeting";
import { formatDentistName } from "@/lib/format-dentist-name";
import {
  getAdminInsights,
  recordClinicSettlement,
  type AdminInsights,
  type RevenueAppointmentStatus,
} from "@/lib/appointments";

type DashboardTab = "diagnostic" | "predictive";
const FORECAST_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const FORECAST_RANGES = [7, 14, 30] as const;

function clinicToday() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function daysBefore(date: string, count: number) {
  const result = new Date(`${date}T00:00:00Z`);
  result.setUTCDate(result.getUTCDate() - count);
  return result.toISOString().slice(0, 10);
}

function php(value: number) {
  return new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP", maximumFractionDigits: 0 }).format(value);
}

function revenueMonthLabel(month: string) {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-PH", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

function revenueStatusLabel(status: RevenueAppointmentStatus) {
  return status === "all"
    ? "Confirmed & completed"
    : status === "confirmed"
      ? "Confirmed"
      : "Completed";
}

function revenueChangeLabel(projection: AdminInsights["revenueProjection"]) {
  if (projection.revenueChangePct !== null) {
    return `${projection.revenueChangePct > 0 ? "+" : ""}${projection.revenueChangePct.toFixed(1)}% vs last month`;
  }
  if (projection.revenueChangeCentavos > 0) {
    return `${auditPhp(projection.revenueChangeCentavos)} higher than last month`;
  }
  if (projection.revenueChangeCentavos < 0) {
    return `${auditPhp(-projection.revenueChangeCentavos)} lower than last month`;
  }
  return "No change vs last month";
}

function shortDate(value: string) {
  return new Date(`${value}T12:00:00+08:00`).toLocaleDateString("en-PH", {
    timeZone: "Asia/Manila",
    month: "short",
    day: "numeric",
  });
}

function forecastDate(value: string) {
  return new Date(`${value}T12:00:00+08:00`).toLocaleDateString("en-PH", {
    timeZone: "Asia/Manila",
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

function forecastValue(value: number) {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function forecastBaselineValue(value: number) {
  return String(Number(value.toFixed(3)));
}

function forecastChangeLabel(value: number | null) {
  return value === null
    ? "weekday baseline unavailable"
    : `${value >= 0 ? "+" : ""}${value}% versus weekday baseline`;
}

function forecastAxisValue(value: number) {
  return value > 0 && value < 1 ? String(Number(value.toFixed(2))) : forecastValue(value);
}

function forecastLevelLabel(level: "peak" | "normal" | "lower" | "closed") {
  return level === "peak"
    ? "Peak demand"
    : level === "lower"
      ? "Lower demand"
      : level === "closed"
        ? "Closed"
        : "Normal";
}

function forecastLevelColor(level: "peak" | "normal" | "lower" | "closed") {
  return level === "peak"
    ? "#dc2626"
    : level === "lower"
      ? "#0284c7"
      : level === "closed"
        ? "#cbd5e1"
        : "#94a3b8";
}

function forecastWeekdayLabel(weekday: number) {
  return FORECAST_WEEKDAYS[weekday] ?? "Unknown";
}

function Panel({ title, subtitle, action, children }: {
  title: React.ReactNode;
  subtitle?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-card border border-border bg-white p-5 shadow-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-heading text-[16px] font-semibold text-heading">{title}</h2>
          {subtitle ? <p className="mt-1 text-[12px] leading-relaxed text-muted">{subtitle}</p> : null}
        </div>
        {action}
      </div>
      <div className="mt-5">{children}</div>
    </section>
  );
}

function Metric({ label, value, detail, accent = "text-heading" }: {
  label: string;
  value: string;
  detail: string;
  accent?: string;
}) {
  return (
    <article className="rounded-card border border-border bg-white p-4 shadow-card">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">{label}</p>
      <p className={`mt-2 font-heading text-[25px] font-bold tracking-tight ${accent}`}>{value}</p>
      <p className="mt-1 text-[11px] leading-relaxed text-muted">{detail}</p>
    </article>
  );
}

function Bar({ value, max, color = "bg-primary" }: { value: number; max: number; color?: string }) {
  const width = max > 0 ? Math.min(100, Math.max(0, value / max * 100)) : 0;
  return (
    <div className="h-2.5 overflow-hidden rounded-full bg-page">
      <div className={`h-full rounded-full ${color}`} style={{ width: `${width}%` }} />
    </div>
  );
}


type PieItem = {
  label: string;
  value: number;
  color: string;
};

function DemographicPie({
  title,
  items,
  total,
}: {
  title: string;
  items: PieItem[];
  total: number;
}) {
  const [active, setActive] = useState<string | null>(null);

  const visibleItems = items.filter(
    (item) => item.value > 0
  );

  const circumference = 2 * Math.PI * 65;

  const selected = visibleItems.find(
    (item) => item.label === active
  );

  const percentage = (value: number) =>
    total ? ((value / total) * 100).toFixed(1) : "0";

  return (
    <div className="min-w-0">
      <h3 className="text-center text-[13px] font-semibold text-heading">
        {title}
      </h3>

      <div className="relative mx-auto mt-4 max-w-[220px]">
        <svg
          viewBox="0 0 180 180"
          className="h-auto w-full"
          aria-label={title}
        >
          <circle
            cx="90"
            cy="90"
            r="65"
            fill="none"
            stroke="currentColor"
            strokeWidth="32"
            opacity="0.08"
          />

          {visibleItems.map((item, index) => {
            const previousValue = visibleItems
              .slice(0, index)
              .reduce((sum, entry) => sum + entry.value, 0);

            const length =
              (item.value / total) * circumference;

            const offset =
              (previousValue / total) * circumference;

            return (
              <circle
                key={item.label}
                cx="90"
                cy="90"
                r="65"
                fill="none"
                stroke={item.color}
                strokeWidth={active === item.label ? 39 : 32}
                strokeDasharray={`${length} ${circumference - length}`}
                strokeDashoffset={-offset}
                transform="rotate(-90 90 90)"
                opacity={
                  active && active !== item.label ? 0.35 : 1
                }
                tabIndex={0}
                role="button"
                aria-label={`${item.label}: ${item.value} appointments, ${percentage(item.value)} percent`}
                onMouseEnter={() => setActive(item.label)}
                onMouseLeave={() => setActive(null)}
                onFocus={() => setActive(item.label)}
                onBlur={() => setActive(null)}
                onClick={() =>
                  setActive(
                    active === item.label ? null : item.label
                  )
                }
                onKeyDown={(event) => {
                  if (
                    event.key === "Enter" ||
                    event.key === " "
                  ) {
                    event.preventDefault();
                    setActive(item.label);
                  }

                  if (event.key === "Escape") {
                    setActive(null);
                  }
                }}
                className="cursor-pointer transition-all"
              >
                <title>
                  {item.label}: {item.value} appointments (
                  {percentage(item.value)}%)
                </title>
              </circle>
            );
          })}

          <text
            x="90"
            y="87"
            textAnchor="middle"
            fontSize="23"
            fontWeight="700"
            fill="currentColor"
            className="pointer-events-none text-heading"
          >
            {selected
              ? `${percentage(selected.value)}%`
              : total}
          </text>

          <text
            x="90"
            y="104"
            textAnchor="middle"
            fontSize="9"
            fill="currentColor"
            className="pointer-events-none text-muted"
          >
            {selected ? selected.label : "Appointments"}
          </text>
        </svg>
      </div>

      <div className="mt-4 space-y-2">
        {items.map((item) => (
          <button
            key={item.label}
            type="button"
            onMouseEnter={() =>
              setActive(item.value > 0 ? item.label : null)
            }
            onMouseLeave={() => setActive(null)}
            onFocus={() =>
              setActive(item.value > 0 ? item.label : null)
            }
            onBlur={() => setActive(null)}
            onClick={() =>
              setActive(
                item.value > 0 && active !== item.label
                  ? item.label
                  : null
              )
            }
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-page"
          >
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: item.color }}
            />

            <span className="flex-1 text-[11px] text-heading">
              {item.label}
            </span>

            <span className="text-[11px] font-semibold text-heading">
              {item.value}
            </span>

            <span className="w-12 text-right text-[10px] text-muted">
              {percentage(item.value)}%
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

function auditPhp(centavos: number) {
  return new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(centavos / 100);
}

function auditPercent(value: number, total: number) {
  return total > 0
    ? new Intl.NumberFormat("en-PH", { maximumFractionDigits: 1 }).format(value / total * 100)
    : "0";
}

type AuditMoneyKey = "deposits" | "depositNotRecorded" | "counterRecorded" | "upcoming" | "completedUnrecorded";
type AuditStatusKey = "paid" | "pending" | "other" | "noStatus";
type AuditBarKey = "expected" | "depositReceived" | "counterRecorded";

function OnlineDepositAuditCharts({ audit }: { audit: AdminInsights["paymentAudit"] }) {
  const [visibleMoney, setVisibleMoney] = useState<Record<AuditMoneyKey, boolean>>({
    deposits: true,
    depositNotRecorded: true,
    counterRecorded: true,
    upcoming: true,
    completedUnrecorded: true,
  });
  const [visibleStatuses, setVisibleStatuses] = useState<Record<AuditStatusKey, boolean>>({
    paid: true,
    pending: true,
    other: true,
    noStatus: true,
  });
  const [visibleBars, setVisibleBars] = useState<Record<AuditBarKey, boolean>>({
    expected: true,
    depositReceived: true,
    counterRecorded: true,
  });

  const moneySegments: Array<{
    key: AuditMoneyKey;
    label: string;
    amount: number;
    count: number;
    color: string;
    explanation: string;
  }> = [
    { key: "deposits", label: "Deposits received", amount: audit.depositsReceivedCentavos, count: audit.onlineDepositsPaid, color: "#16a34a", explanation: "Marked paid online and recorded as a paid deposit." },
    { key: "depositNotRecorded", label: "Deposit not recorded as paid", amount: audit.depositNotRecordedCentavos, count: audit.depositNotRecordedCount, color: "#f59e0b", explanation: "Expected deposit portion not currently recorded as paid; this is not a debt status." },
    { key: "counterRecorded", label: "Paid at counter, recorded by staff", amount: audit.counterBalanceRecordedCentavos, count: audit.counterBalanceRecordedCount, color: "#0284c7", explanation: "OTC balance payment recorded by staff for completed visits." },
    { key: "upcoming", label: "Upcoming balance", amount: audit.upcomingBalanceCentavos, count: audit.upcomingBalanceCount, color: "#d1d5db", explanation: "Balance for visits not yet completed or cancelled; not yet due." },
    { key: "completedUnrecorded", label: "Completed, unrecorded", amount: audit.completedUnrecordedCentavos, count: audit.completedUnrecordedCount, color: "#f97316", explanation: "Completed visits with no OTC balance record; this does not prove whether payment occurred." },
  ];
  const visibleMoneyTotal = moneySegments.reduce(
    (sum, item) => sum + (visibleMoney[item.key] ? item.amount : 0),
    0,
  );
  const visibleMoneyBarTotal = moneySegments.reduce(
    (sum, item) => sum + (visibleMoney[item.key] ? Math.max(item.amount, 0) : 0),
    0,
  );

  const statusSegments: Array<{ key: AuditStatusKey; label: string; count: number; color: string; explanation: string }> = [
    { key: "paid", label: "Paid", count: audit.onlineDepositsPaid, color: "#16a34a", explanation: "Deposit payment status is paid." },
    { key: "pending", label: "Pending", count: audit.onlineDepositsPendingForChart, color: "#f59e0b", explanation: "Deposit payment status is pending." },
    { key: "other", label: "Other status", count: audit.onlineDepositsOther, color: "#64748b", explanation: "Includes failed, expired, refunded, and other recorded statuses." },
    { key: "noStatus", label: "No status", count: audit.onlineDepositsNoStatus, color: "#9ca3af", explanation: "No deposit payment status row exists." },
  ];
  const visibleStatusTotal = statusSegments.reduce(
    (sum, item) => sum + (visibleStatuses[item.key] ? item.count : 0),
    0,
  );

  const barGroups: Array<{
    label: string;
    expected: number;
    expectedCount: number;
    recorded: number;
    recordedCount: number;
    recordedKey: "depositReceived" | "counterRecorded";
  }> = [
    {
      label: "Deposits",
      expected: audit.onlineDepositExpectedCentavos,
      expectedCount: audit.onlineBookings,
      recorded: audit.depositsReceivedCentavos,
      recordedCount: audit.onlineDepositsPaid,
      recordedKey: "depositReceived",
    },
    {
      label: "Completed clinic balances",
      expected: audit.completedClinicBalanceExpectedCentavos,
      expectedCount: audit.completedOnlineVisits,
      recorded: audit.counterBalanceRecordedCentavos,
      recordedCount: audit.counterBalanceRecordedCount,
      recordedKey: "counterRecorded",
    },
  ];
  const barScaleMax = Math.max(
    1,
    audit.onlineDepositExpectedCentavos,
    audit.depositsReceivedCentavos,
    audit.completedClinicBalanceExpectedCentavos,
    audit.counterBalanceRecordedCentavos,
  );
  const barScaleHeight = 112;
  const barScaleBottom = 172;
  const barScaleTicks = [barScaleMax, barScaleMax / 2, 0];
  const visibleDepositBarTotal =
    (visibleBars.expected ? audit.onlineDepositExpectedCentavos : 0) +
    (visibleBars.depositReceived ? audit.depositsReceivedCentavos : 0);
  const visibleClinicBarTotal =
    (visibleBars.expected ? audit.completedClinicBalanceExpectedCentavos : 0) +
    (visibleBars.counterRecorded ? audit.counterBalanceRecordedCentavos : 0);

  function barWarning(expected: number, recorded: number, label: string) {
    if (expected === recorded) return null;
    const difference = Math.abs(recorded - expected);
    return recorded > expected
      ? `${label} ${auditPhp(difference)} above expected, check`
      : `${auditPhp(difference)} below expected`;
  }

  function visibleAmount(isVisible: boolean, amount: number) {
    return isVisible ? auditPhp(amount) : "hidden";
  }

  return (
    <div className="space-y-5">
      <section className="rounded-lg border border-border p-4">
        <h3 className="text-[13px] font-semibold text-heading">
          Where the online booking value of {auditPhp(audit.onlineBookingValueCentavos)} stands
        </h3>
        <div
          className="mt-4 flex h-8 overflow-hidden rounded-full bg-page"
          role="img"
          aria-label={`Booking value breakdown totaling ${auditPhp(audit.onlineBookingValueCentavos)}`}
        >
          {moneySegments.map((item) => {
            const width = visibleMoneyBarTotal > 0
              ? Math.max(item.amount, 0) / visibleMoneyBarTotal * 100
              : 0;
            const percent = auditPercent(item.amount, visibleMoneyTotal);
            return visibleMoney[item.key] && item.amount > 0 ? (
              <div
                key={item.key}
                title={`${item.label}: ${auditPhp(item.amount)} (${percent}%), ${item.count} bookings. ${item.explanation}`}
                style={{ width: `${width}%`, backgroundColor: item.color }}
                className="h-full min-w-0"
              />
            ) : null;
          })}
          {visibleMoneyBarTotal === 0 ? (
            <span className="m-auto px-2 text-[10px] text-muted">No positive segment amounts to plot</span>
          ) : null}
        </div>
        <p className="mt-2 text-right text-[10px] text-muted">
          Visible segments: {auditPhp(visibleMoneyTotal)} · Booking value: {auditPhp(audit.onlineBookingValueCentavos)}
        </p>
        <div className="mt-3 grid gap-1.5 sm:grid-cols-2">
          {moneySegments.map((item) => {
            const percent = visibleMoney[item.key]
              ? auditPercent(item.amount, visibleMoneyTotal)
              : "—";
            return (
              <button
                key={item.key}
                type="button"
                aria-pressed={visibleMoney[item.key]}
                title={`${item.label}: ${auditPhp(item.amount)} (${percent}%), ${item.count} bookings. ${item.explanation}`}
                onClick={() => setVisibleMoney((current) => ({ ...current, [item.key]: !current[item.key] }))}
                className={`flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-page focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary ${visibleMoney[item.key] ? "" : "opacity-45"}`}
              >
                <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: item.color }} />
                <span className="min-w-0 flex-1 text-[10px] text-heading">{item.label}</span>
                <span className="whitespace-nowrap text-[10px] font-semibold text-heading">{auditPhp(item.amount)}</span>
                <span className="w-12 text-right text-[10px] text-muted">{percent}%</span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="rounded-lg border border-border p-4">
        <h3 className="text-[13px] font-semibold text-heading">Expected vs received</h3>
        <svg
          viewBox="0 0 480 230"
          role="img"
          aria-label={`Expected and recorded deposits and completed clinic balances, using a shared scale from zero to ${auditPhp(barScaleMax)}`}
          className="mt-3 h-56 w-full"
        >
          {barScaleTicks.map((tick, index) => {
            const y = barScaleBottom - (tick / barScaleMax) * barScaleHeight;
            return (
              <g key={`${tick}-${index}`}>
                <line x1="46" y1={y} x2="444" y2={y} stroke="#cbd5e1" strokeWidth="1" />
                <text x="40" y={y + 3} textAnchor="end" fontSize="8" fill="#64748b">
                  {auditPhp(tick)}
                </text>
              </g>
            );
          })}
          {barGroups.map((group, index) => {
            const center = index === 0 ? 135 : 355;
            const values = [
              ...(visibleBars.expected ? [group.expected] : []),
              ...(visibleBars[group.recordedKey] ? [group.recorded] : []),
            ];
            const visibleTotal = values.reduce((sum, value) => sum + value, 0);
            const bars = [
              { key: "expected" as const, label: "Expected", amount: group.expected, count: group.expectedCount, color: "#cbd5e1", x: center - 58 },
              { key: group.recordedKey, label: group.recordedKey === "depositReceived" ? "Received" : "Recorded by staff", amount: group.recorded, count: group.recordedCount, color: group.recordedKey === "depositReceived" ? "#16a34a" : "#0284c7", x: center + 8 },
            ];
            return (
              <g key={group.label}>
                <line x1={center - 76} y1="172" x2={center + 76} y2="172" stroke="#cbd5e1" strokeWidth="1" />
                {bars.map((bar) => {
                  if (!visibleBars[bar.key]) return null;
                  const height = Math.max(0, bar.amount / barScaleMax * barScaleHeight);
                  const percent = auditPercent(bar.amount, visibleTotal);
                  const detail = `${group.label} — ${bar.label}: ${auditPhp(bar.amount)} (${percent}%), ${bar.count} bookings`;
                  return (
                    <g key={bar.key}>
                      <rect
                        x={bar.x}
                        y={barScaleBottom - height}
                        width="50"
                        height={height}
                        rx="3"
                        fill={bar.color}
                      >
                        <title>{detail}</title>
                      </rect>
                      <text x={bar.x + 25} y={Math.max(14, 166 - height)} textAnchor="middle" fontSize="9" fill="#334155">
                        {auditPhp(bar.amount)}
                      </text>
                      <text x={bar.x + 25} y="187" textAnchor="middle" fontSize="8" fill="#64748b">
                        {bar.label === "Recorded by staff" ? "Recorded" : bar.label}
                      </text>
                    </g>
                  );
                })}
                <text x={center} y="214" textAnchor="middle" fontSize="11" fontWeight="600" fill="#1e293b">
                  {group.label}
                </text>
              </g>
            );
          })}
        </svg>
        <div className="flex flex-wrap gap-2">
          {[
            { key: "expected" as const, label: "Expected", color: "#cbd5e1" },
            { key: "depositReceived" as const, label: "Deposits received", color: "#16a34a" },
            { key: "counterRecorded" as const, label: "Clinic balance recorded by staff", color: "#0284c7" },
          ].map((item) => (
            <button
              key={item.key}
              type="button"
              aria-pressed={visibleBars[item.key]}
              title={item.key === "expected"
                ? `Expected deposits ${auditPhp(audit.onlineDepositExpectedCentavos)} (${visibleBars.expected ? auditPercent(audit.onlineDepositExpectedCentavos, visibleDepositBarTotal) : "hidden"}), ${audit.onlineBookings} bookings; expected completed clinic balances ${auditPhp(audit.completedClinicBalanceExpectedCentavos)} (${visibleBars.expected ? auditPercent(audit.completedClinicBalanceExpectedCentavos, visibleClinicBarTotal) : "hidden"}), ${audit.completedOnlineVisits} visits`
                : item.key === "depositReceived"
                  ? `Deposits received ${auditPhp(audit.depositsReceivedCentavos)} (${visibleBars.depositReceived ? auditPercent(audit.depositsReceivedCentavos, visibleDepositBarTotal) : "hidden"}), ${audit.onlineDepositsPaid} bookings`
                  : `Clinic balance recorded by staff ${auditPhp(audit.counterBalanceRecordedCentavos)} (${visibleBars.counterRecorded ? auditPercent(audit.counterBalanceRecordedCentavos, visibleClinicBarTotal) : "hidden"}), ${audit.counterBalanceRecordedCount} visits`}
              onClick={() => setVisibleBars((current) => ({ ...current, [item.key]: !current[item.key] }))}
              className={`flex items-center gap-1.5 rounded-md px-2 py-1 text-[10px] text-heading hover:bg-page ${visibleBars[item.key] ? "" : "opacity-45"}`}
            >
              <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: item.color }} />
              <span>{item.label}</span>
              <span className="text-muted">
                {item.key === "expected"
                  ? `${auditPhp(audit.onlineDepositExpectedCentavos)} · ${auditPhp(audit.completedClinicBalanceExpectedCentavos)}`
                  : item.key === "depositReceived"
                    ? auditPhp(audit.depositsReceivedCentavos)
                    : auditPhp(audit.counterBalanceRecordedCentavos)}
              </span>
            </button>
          ))}
        </div>
        <p className="mt-2 text-right text-[10px] text-muted">
          Comparisons: Deposits — expected {visibleAmount(visibleBars.expected, audit.onlineDepositExpectedCentavos)} · received {visibleAmount(visibleBars.depositReceived, audit.depositsReceivedCentavos)}
          {" "}· Completed online clinic balances — expected {visibleAmount(visibleBars.expected, audit.completedClinicBalanceExpectedCentavos)} · recorded {visibleAmount(visibleBars.counterRecorded, audit.counterBalanceRecordedCentavos)}
        </p>
        <div className="mt-2 grid gap-1 sm:grid-cols-2">
          {barGroups.map((group) => {
            const warning = barWarning(
              group.expected,
              group.recorded,
              group.recordedKey === "depositReceived" ? "Deposits" : "Recorded clinic balances",
            );
            return warning ? (
              <p key={group.label} className="text-[10px] font-medium text-amber-800">{warning}</p>
            ) : null;
          })}
        </div>
      </section>

      <section className="rounded-lg border border-border p-4">
        <h3 className="text-[13px] font-semibold text-heading">
          Deposit status of {audit.onlineBookings} included online bookings
        </h3>
        <div
          className="mt-4 flex h-8 overflow-hidden rounded-full bg-page"
          role="img"
          aria-label={`Deposit status counts for ${audit.onlineBookings} included online bookings in the selected month and appointment status scope`}
        >
          {statusSegments.map((item) => {
            const width = visibleStatusTotal > 0 ? item.count / visibleStatusTotal * 100 : 0;
            const percent = auditPercent(item.count, visibleStatusTotal);
            return visibleStatuses[item.key] && item.count > 0 ? (
              <div
                key={item.key}
                title={`${item.label}: ${item.count} bookings (${percent}%). ${item.explanation}`}
                style={{ width: `${width}%`, backgroundColor: item.color }}
                className="h-full min-w-0"
              />
            ) : null;
          })}
          {visibleStatusTotal === 0 ? (
            <span className="m-auto px-2 text-[10px] text-muted">No bookings in visible statuses</span>
          ) : null}
        </div>
        <div className="mt-3 grid gap-1.5 sm:grid-cols-2">
          {statusSegments.map((item) => {
            const percent = visibleStatuses[item.key]
              ? auditPercent(item.count, visibleStatusTotal)
              : "—";
            return (
              <button
                key={item.key}
                type="button"
                aria-pressed={visibleStatuses[item.key]}
                title={`${item.label}: ${item.count} bookings (${percent}%). ${item.explanation}`}
                onClick={() => setVisibleStatuses((current) => ({ ...current, [item.key]: !current[item.key] }))}
                className={`flex items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-page ${visibleStatuses[item.key] ? "" : "opacity-45"}`}
              >
                <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: item.color }} />
                <span className="flex-1 text-[10px] text-heading">{item.label}</span>
                <span className="text-[10px] font-semibold text-heading">{item.count}</span>
                <span className="w-12 text-right text-[10px] text-muted">{percent}%</span>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}

export default function AdminAnalyticsPage() {
  const { session, ready: authReady } = useAuth();
  const [greeting, setGreeting] = useState<string | null>(null);
  const today = clinicToday();
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [revenueMonth, setRevenueMonth] = useState(today.slice(0, 7));
  const [revenueStatus, setRevenueStatus] = useState<RevenueAppointmentStatus>("all");
  const [forecastDays, setForecastDays] = useState<7 | 14 | 30>(30);
  const [forecastDentistId, setForecastDentistId] = useState<number | null>(null);
  const [tab, setTab] = useState<DashboardTab>("diagnostic");
  const [data, setData] = useState<AdminInsights | null>(null);
  const [loading, setLoading] = useState(true);
  const insightsRequest = useRef(0);
  const [error, setError] = useState("");
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [demographicCategory, setDemographicCategory] = useState("all");
  const [activeForecastIndex, setActiveForecastIndex] = useState<number | null>(null);
  const [hoveredSlot, setHoveredSlot] = useState<string | null>(null);
  const [settlingId, setSettlingId] = useState<number | null>(null);

  useEffect(() => {
    if (!authReady) return;

    const updateGreeting = () => {
      const name = session?.name.trim();
      setGreeting(getAnalyticsGreeting(
        new Date(),
        name ? formatDentistName(name) : undefined,
      ));
    };
    updateGreeting();
    const timer = window.setInterval(updateGreeting, 60_000);
    return () => window.clearInterval(timer);
  }, [authReady, session?.name]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const request = ++insightsRequest.current;
      setLoading(true);
      setError("");
      try {
        const result = await getAdminInsights(
          from,
          to,
          forecastDays,
          forecastDentistId,
          revenueMonth,
          revenueStatus,
        );
        if (!cancelled && request === insightsRequest.current) {
          setData(result);
          setError("");
          setLastUpdated(new Date());
        }
      } catch (requestError) {
        if (!cancelled && request === insightsRequest.current) {
          setError(requestError instanceof Error ? requestError.message : "Could not load the analytics dashboard.");
        }
      } finally {
        if (!cancelled && request === insightsRequest.current) setLoading(false);
      }
    };
    void load();
    const timer = window.setInterval(() => { void load(); }, 60_000);
    return () => {
      cancelled = true;
      insightsRequest.current += 1;
      window.clearInterval(timer);
    };
  }, [from, to, forecastDays, forecastDentistId, revenueMonth, revenueStatus]);

  async function refresh() {
    const request = ++insightsRequest.current;
    setLoading(true);
    setError("");
    try {
      const result = await getAdminInsights(
        from,
        to,
        forecastDays,
        forecastDentistId,
        revenueMonth,
        revenueStatus,
      );
      if (request === insightsRequest.current) {
        setData(result);
        setError("");
        setLastUpdated(new Date());
      }
    } catch (requestError) {
      if (request === insightsRequest.current) {
        setError(requestError instanceof Error ? requestError.message : "Could not load the analytics dashboard.");
      }
    } finally {
      if (request === insightsRequest.current) setLoading(false);
    }
  }

  async function settleClinicBalance(appointmentId: number) {
    let request = ++insightsRequest.current;
    setSettlingId(appointmentId);
    setLoading(true);
    setError("");
    try {
      await recordClinicSettlement(appointmentId);
      request = ++insightsRequest.current;
      const result = await getAdminInsights(
        from,
        to,
        forecastDays,
        forecastDentistId,
        revenueMonth,
        revenueStatus,
      );
      if (request === insightsRequest.current) {
        setData(result);
        setLastUpdated(new Date());
      }
    } catch (requestError) {
      if (request === insightsRequest.current) {
        setError(requestError instanceof Error ? requestError.message : "Could not record the clinic balance settlement.");
      }
    } finally {
      setSettlingId(null);
      if (request === insightsRequest.current) setLoading(false);
    }
  }

  const servicesByBookings = [...(data?.servicePerformance ?? [])]
  .sort((a, b) => b.bookings - a.bookings);

  const servicesByRevenue = [...(data?.servicePerformance ?? [])]
    .sort((a, b) => b.revenuePhp - a.revenuePhp);

  const maxServiceRevenue = Math.max(
    1,
    ...servicesByRevenue.map((item) => item.revenuePhp)
  );

  const maxServiceBookings = Math.max(
    1,
    ...servicesByBookings.map((item) => item.bookings)
  );
  const filteredDemographics = data?.demographics.filter((item) =>
  demographicCategory === "all" ||
  item.category === demographicCategory
  ) ?? [];

  const demographicTotal = filteredDemographics.reduce(
    (sum, item) => sum + item.appointments,
    0
  );

  const ageCounts = new Map<string, number>();
  const sexCounts = new Map<string, number>();

  filteredDemographics.forEach((item) => {
    const age = item.ageBand || "Unknown age";
    const sex = item.sex || "Not specified";

    ageCounts.set(
      age,
      (ageCounts.get(age) ?? 0) + item.appointments
    );

    sexCounts.set(
      sex,
      (sexCounts.get(sex) ?? 0) + item.appointments
    );
  });

  const ageColors = [
    "#0ea5e9",
    "#6366f1",
    "#8b5cf6",
    "#14b8a6",
    "#f59e0b",
    "#ec4899",
  ];

  const agePieItems: PieItem[] = Array.from(
    ageCounts.entries()
  ).map(([label, value], index) => ({
    label,
    value,
    color:
      label === "Unknown age"
        ? "#94a3b8"
        : ageColors[index % ageColors.length],
  }));

  const sexPieItems: PieItem[] = Array.from(
    sexCounts.entries()
  ).map(([label, value]) => ({
    label:
      label === "male"
        ? "Male"
        : label === "female"
          ? "Female"
          : label === "other"
            ? "Other"
            : "Not specified",
    value,
    color:
      label === "male"
        ? "#3b82f6"
        : label === "female"
          ? "#ec4899"
          : label === "other"
            ? "#8b5cf6"
            : "#94a3b8",
  }));
  const demandForecast = data?.demandForecast;
  const forecastData = demandForecast &&
    demandForecast.forecastDays === forecastDays &&
    demandForecast.dentistId === forecastDentistId
    ? demandForecast
    : null;
  const forecastPoints = forecastData?.days ?? [];
  const maxForecastValue = Math.max(
    0,
    ...forecastPoints.filter((point) => !point.isClosed).map((point) => point.predictedBookings),
  );
  const forecastScaleMax = maxForecastValue > 0 && maxForecastValue < 1
    ? maxForecastValue
    : Math.max(1, Math.ceil(maxForecastValue));
  const forecastTickStep = forecastScaleMax < 1
    ? forecastScaleMax / 2
    : forecastScaleMax <= 4
      ? 1
      : Math.ceil(forecastScaleMax / 4);
  const forecastMax = forecastScaleMax < 1
    ? forecastScaleMax
    : Math.ceil(forecastScaleMax / forecastTickStep) * forecastTickStep;
  const forecastTicks = Array.from(
    { length: Math.round(forecastMax / forecastTickStep) + 1 },
    (_, index) => forecastTickStep * index,
  );
  const peakDayCount = forecastPoints.filter((point) => point.level === "peak").length;
  const normalDayCount = forecastPoints.filter((point) => point.level === "normal").length;
  const lowDayCount = forecastPoints.filter((point) => point.level === "lower").length;
  const closedDayCount = forecastPoints.filter((point) => point.isClosed).length;
  const alertCount = (data?.noShowRisk.filter((item) => item.level === "high").length ?? 0) +
    (data?.paymentAudit.onlineDepositsPending ?? 0);
  const revenueProjection = data?.revenueProjection;
  const projectedRevenueCentavos = revenueProjection?.projectedRevenueCentavos ?? 0;
  const confirmedDepositsCentavos = revenueProjection?.confirmedDepositsCentavos ?? 0;
  const clinicBalanceExpectedCentavos = revenueProjection?.clinicBalanceExpectedCentavos ?? 0;
  const confirmedDepositsPercent = projectedRevenueCentavos > 0
    ? Math.round(confirmedDepositsCentavos * 1000 / projectedRevenueCentavos) / 10
    : 0;
  const clinicBalancePercent = 100 - confirmedDepositsPercent;
  const revenueBreakdownMismatch =
    confirmedDepositsCentavos < 0 ||
    clinicBalanceExpectedCentavos < 0 ||
    confirmedDepositsCentavos + clinicBalanceExpectedCentavos !== projectedRevenueCentavos;

  return (
    <div className="px-6 py-8 lg:px-8">
      <div className="mb-6">
        <h1 className="min-h-[2.5rem] break-words font-heading text-[32px] font-bold tracking-tight text-heading">
          {greeting ?? "\u00A0"}
        </h1>
        <p className="mt-1 text-[14px] text-muted">This is your dashboard.</p>
      </div>

      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className={`rounded-pill px-3 py-1 text-[11px] font-semibold ${alertCount ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-800"}`}>
            {alertCount ? `${alertCount} items need attention` : "No urgent flags"}
          </span>
          <span className="text-[11px] text-muted">{lastUpdated ? `Updated ${lastUpdated.toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" })} · auto-refresh 60s` : "Live data"}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-[11px] font-medium text-muted">From
            <input type="date" value={from} max={to} onChange={(event) => { setLoading(true); setFrom(event.target.value); }} className="ml-2 rounded-btn border border-border px-2 py-1.5 text-[12px] text-heading" />
          </label>
          <label className="text-[11px] font-medium text-muted">To
            <input type="date" value={to} min={from} max={today} onChange={(event) => { setLoading(true); setTo(event.target.value); }} className="ml-2 rounded-btn border border-border px-2 py-1.5 text-[12px] text-heading" />
          </label>
          <button type="button" onClick={() => void refresh()} disabled={loading} className="rounded-btn border border-border px-3 py-2 text-[12px] font-semibold text-heading disabled:opacity-60">
            {loading ? "Refreshing…" : "Refresh"}
          </button>
        </div>
      </div>

      {data ? (
        <p className="mb-5 text-[11px] leading-relaxed text-muted">
          Diagnostic cards: {data.diagnosticScope.dentistId === null ? "clinic-wide" : "selected dentist"} · {data.diagnosticScope.appointmentStatus === "all" ? "all appointment statuses" : "filtered appointment statuses"} · {data.range.from}–{data.range.to}.
          {" "}Dentist selection applies only to demand forecasts; revenue month/status filters apply only to the revenue projection and deposit audit.
        </p>
      ) : null}

      {error ? <p role="alert" className="mb-5 rounded-lg bg-danger/10 px-4 py-3 text-[13px] text-danger">{error}</p> : null}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Appointments in range" value={String(data?.kpis.appointments ?? "—")} detail={`${data?.range.from ?? from} – ${data?.range.to ?? to}`} />
        <Metric label="Completed service revenue" value={data ? php(data.kpis.completedRevenuePhp) : "—"} detail="Completed appointments only" accent="text-primary" />
        <Metric label="Cancellation rate" value={data ? `${data.kpis.cancellationRatePct}%` : "—"} detail="Cancelled appointments ÷ all bookings" accent="text-amber-700" />
        <Metric label="No-shows" value={String(data?.kpis.noShowCount ?? "—")} detail="Appointments marked no-show in this range" accent={data?.kpis.noShowCount ? "text-danger" : "text-heading"} />
      </div>

      <div className="mt-6 flex gap-2 border-b border-border">
        {(["diagnostic", "predictive"] as const).map((item) => (
          <button key={item} type="button" onClick={() => setTab(item)} className={`border-b-2 px-4 py-3 text-[13px] font-semibold capitalize ${tab === item ? "border-primary text-primary" : "border-transparent text-muted hover:text-heading"}`}>
            {item} analytics
          </button>
        ))}
      </div>

      {!data && loading ? <p className="mt-6 text-[13px] text-muted">Loading clinic analytics…</p> : null}

      {data && tab === "diagnostic" ? (
        <div className="mt-5 grid gap-5 xl:grid-cols-2">
          <Panel
            title="Service Popularity vs. Completed Revenue"
            subtitle="Clinic-wide, all appointment statuses in the selected date range. Completed revenue includes completed appointments only."
          >
            {data.servicePerformance.length ? (
              <div className="grid gap-6 md:grid-cols-2">

                {/* Booking Volume */}
                <div>
                  <h3 className="text-[13px] font-semibold text-heading">
                    Booking volume
                  </h3>

                  <p className="mb-4 mt-1 text-[11px] text-muted">
                    Ranked by total appointments
                  </p>

                  <div className="max-h-[420px] space-y-4 overflow-y-auto pr-2">
                    {servicesByBookings.map((item) => {
                      const statusCounts = item.statusCounts;
                      const statusBreakdown =
                        `${statusCounts.completed} completed · ${statusCounts.cancelled} cancelled · ` +
                        `${statusCounts.pending} pending · ${statusCounts.confirmed} confirmed · ` +
                        `${statusCounts.declined} declined · ${statusCounts.noShow} no-show`;
                      return (
                        <div
                          key={item.serviceId}
                          title={`${item.name}: ${item.bookings} bookings · ${statusBreakdown}`}
                        >
                        <div className="mb-1.5 flex items-start justify-between gap-2">
                          <span className="text-[11px] font-medium text-heading">
                            {item.name}
                          </span>

                          <span className="shrink-0 text-[11px] font-semibold text-heading">
                            {item.bookings}
                          </span>
                        </div>

                        <Bar
                          value={item.bookings}
                          max={maxServiceBookings}
                          color="bg-sky-400"
                        />

                          <p className="mt-1 text-[10px] text-muted">
                            {statusBreakdown}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Completed Revenue */}
                <div className="border-t border-border pt-5 md:border-l md:border-t-0 md:pl-5 md:pt-0">
                  <h3 className="text-[13px] font-semibold text-heading">
                    Completed revenue
                  </h3>

                  <p className="mb-4 mt-1 text-[11px] text-muted">
                    Ranked by completed service value
                  </p>

                  <div className="max-h-[420px] space-y-4 overflow-y-auto pr-2">
                    {servicesByRevenue.map((item) => (
                      <div
                        key={item.serviceId}
                        title={`${item.name}: ${php(item.revenuePhp)} from ${item.completed} completed appointments`}
                      >
                        <div className="mb-1.5 flex items-start justify-between gap-2">
                          <span className="text-[11px] font-medium text-heading">
                            {item.name}
                          </span>

                          <span className="shrink-0 text-[11px] font-semibold text-heading">
                            {php(item.revenuePhp)}
                          </span>
                        </div>

                        <Bar
                          value={item.revenuePhp}
                          max={maxServiceRevenue}
                          color="bg-primary"
                        />

                        <p className="mt-1 text-[10px] text-muted">
                          {item.completed} completed appointments
                        </p>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Chart Legend */}
                <div className="border-t border-border pt-3 md:col-span-2">
                  <div className="flex flex-wrap gap-4 text-[11px] text-muted">
                    <span>
                      <i className="mr-1.5 inline-block h-2.5 w-2.5 rounded-full bg-sky-400" />
                      Booking volume
                    </span>

                    <span>
                      <i className="mr-1.5 inline-block h-2.5 w-2.5 rounded-full bg-primary" />
                      Completed service value
                    </span>
                  </div>

                  <p className="mt-3 text-[11px] leading-relaxed text-muted">
                    Both columns are aggregated from the same clinic-wide
                    date-range records. Booking volume includes every
                    appointment status; completed revenue is service value
                    for completed appointments, not necessarily cash collected.
                    Each column has its own measurement scale.
                  </p>
                </div>

              </div>
            ) : (
              <p className="text-[12px] text-muted">
                No service bookings in this period.
              </p>
            )}
          </Panel>

          <Panel
            title="Cancellations by time slot"
            subtitle="Clinic-wide, all appointment statuses in the selected date range; cancelled is compared with all bookings."
          >
            {(() => {
              const slots = data.cancellationSlots;

              const totalBookings = slots.reduce(
                (sum, slot) => sum + slot.total,
                0
              );

              const totalCancelled = slots.reduce(
                (sum, slot) => sum + slot.cancelled,
                0
              );

              const overallRate = totalBookings
                ? Math.round((totalCancelled / totalBookings) * 1000) / 10
                : 0;

              const maxBookings = Math.max(
                1,
                ...slots.map((slot) => slot.total)
              );

              const tickStep = Math.max(
                1,
                Math.ceil(maxBookings / 5)
              );

              const chartMax =
                Math.ceil(maxBookings / tickStep) * tickStep;

              const ticks = Array.from(
                { length: chartMax / tickStep + 1 },
                (_, index) => index * tickStep
              );

              const chartHeight = 200;
              const chartBottom = 260;
              const chartLeft = 45;
              const chartWidth = 510;
              const slotWidth = chartWidth / Math.max(1, slots.length);
              const barWidth = Math.min(30, slotWidth * 0.55);

              const reliableSlots = slots.filter(
                (slot) => slot.total >= 5
              );

              const highestRate = reliableSlots.length
                ? Math.max(
                    ...reliableSlots.map((slot) => slot.cancellationRatePct)
                  )
                : null;

              const lowestRate = reliableSlots.length
                ? Math.min(
                    ...reliableSlots.map((slot) => slot.cancellationRatePct)
                  )
                : null;

              const highestRateSlots = reliableSlots.filter(
                (slot) => slot.cancellationRatePct === highestRate
              );

              const lowestRateSlots = reliableSlots.filter(
                (slot) => slot.cancellationRatePct === lowestRate
              );

              const mostCancelled = Math.max(
                0,
                ...slots.map((slot) => slot.cancelled)
              );

              const mostCancelledSlots = slots.filter(
                (slot) =>
                  mostCancelled > 0 &&
                  slot.cancelled === mostCancelled
              );

              const nonCancelledRate = totalBookings
                ? Math.round(
                    ((totalBookings - totalCancelled) / totalBookings) * 1000
                  ) / 10
                : 0;

              const activeSlot = slots.find(
                (slot) => slot.time === hoveredSlot
              );

              return (
                <div>
                  {/* Overall Summary */}
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[12px] font-semibold text-heading">
                      {totalBookings} bookings · {totalCancelled} cancelled
                    </p>

                    <span className="rounded-pill bg-rose-100 px-3 py-1 text-[11px] font-semibold text-rose-700">
                      Overall: {overallRate}%
                    </span>
                  </div>

                  {/* Legend */}
                  <div className="mb-4 flex flex-wrap gap-4 text-[11px] text-muted">
                    <span className="flex items-center gap-1.5">
                      <i className="h-3 w-3 rounded-sm bg-blue-500" />
                      Non-cancelled
                    </span>

                    <span className="flex items-center gap-1.5">
                      <i className="h-3 w-3 rounded-sm bg-rose-500" />
                      Cancelled
                    </span>
                  </div>

                  {/* Stacked Bar Chart */}
                  <div className="relative overflow-x-auto">
                  {activeSlot && (
                    <div
                      role="status"
                      className="pointer-events-none absolute right-2 top-2 z-20 min-w-[170px] rounded-lg bg-slate-900 p-3 text-white shadow-xl"
                    >
                      <p className="mb-2 text-[12px] font-semibold">
                        {activeSlot.time} Time Slot
                      </p>

                      <div className="space-y-1.5 text-[11px]">
                        <div className="flex justify-between gap-4">
                          <span>Total bookings</span>
                          <strong>{activeSlot.total}</strong>
                        </div>

                        <div className="flex justify-between gap-4 text-blue-300">
                          <span>Non-cancelled</span>
                          <strong>
                            {activeSlot.total - activeSlot.cancelled}
                          </strong>
                        </div>

                        <div className="flex justify-between gap-4 text-rose-300">
                          <span>Cancelled</span>
                          <strong>{activeSlot.cancelled}</strong>
                        </div>

                        <div className="flex justify-between gap-4 border-t border-slate-600 pt-2">
                          <span>Cancellation rate</span>
                          <strong>
                            {activeSlot.total
                              ? `${activeSlot.cancellationRatePct}%`
                              : "N/A"}
                          </strong>
                        </div>
                      </div>

                      {activeSlot.total > 0 && activeSlot.total < 5 && (
                        <p className="mt-2 text-[10px] text-amber-300">
                          Insufficient bookings to judge a pattern.
                        </p>
                      )}
                    </div>
                  )}
                    <svg
                      viewBox="0 0 570 300"
                      role="img"
                      aria-label="Stacked bar chart of bookings and cancellations by time slot"
                      className="h-auto w-full min-w-[450px]"
                    >
                      {/* Y-axis Label */}
                      <text
                        x="12"
                        y="160"
                        transform="rotate(-90 12 160)"
                        textAnchor="middle"
                        fontSize="10"
                        fill="currentColor"
                        className="text-muted"
                      >
                        Bookings
                      </text>

                      {/* Grid Lines */}
                      {ticks.map((tick) => {
                        const y =
                          chartBottom -
                          (tick / chartMax) * chartHeight;

                        return (
                          <g key={tick}>
                            <line
                              x1={chartLeft}
                              x2={chartLeft + chartWidth}
                              y1={y}
                              y2={y}
                              stroke="currentColor"
                              opacity="0.12"
                            />

                            <text
                              x={chartLeft - 8}
                              y={y + 4}
                              textAnchor="end"
                              fontSize="10"
                              fill="currentColor"
                              className="text-muted"
                            >
                              {tick}
                            </text>
                          </g>
                        );
                      })}

                      {/* Appointment Bars */}
                      {slots.map((slot, index) => {
                        const x =
                          chartLeft +
                          index * slotWidth +
                          (slotWidth - barWidth) / 2;

                        const centerX = x + barWidth / 2;

                        const nonCancelled =
                          slot.total - slot.cancelled;

                        const nonCancelledHeight =
                          (nonCancelled / chartMax) * chartHeight;

                        const cancelledHeight =
                          (slot.cancelled / chartMax) * chartHeight;

                        const totalHeight =
                          nonCancelledHeight + cancelledHeight;

                        const barTop = chartBottom - totalHeight;

                        const lowSample =
                          slot.total > 0 && slot.total < 5;

                        return (
                          <g
                            key={slot.time}
                            tabIndex={0}
                            role="button"
                            aria-label={`${slot.time}: ${slot.total} bookings, ${slot.cancelled} cancelled`}
                            onMouseEnter={() => setHoveredSlot(slot.time)}
                            onMouseLeave={() => setHoveredSlot(null)}
                            onFocus={() => setHoveredSlot(slot.time)}
                            onBlur={() => setHoveredSlot(null)}
                            onClick={() => setHoveredSlot(slot.time)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter" || event.key === " ") {
                                event.preventDefault();
                                setHoveredSlot(slot.time);
                              }

                              if (event.key === "Escape") {
                                setHoveredSlot(null);
                              }
                            }}
                            className="cursor-pointer outline-none"
                          >
                            <rect
                              x={chartLeft + index * slotWidth + 2}
                              y={35}
                              width={slotWidth - 4}
                              height={245}
                              rx={6}
                              fill="currentColor"
                              opacity={hoveredSlot === slot.time ? 0.08 : 0}
                            />

                            {slot.total > 0 ? (
                              <>
                                {/* Non-cancelled */}
                                <rect
                                  x={x}
                                  y={chartBottom - nonCancelledHeight}
                                  width={barWidth}
                                  height={nonCancelledHeight}
                                  fill="#3b82f6"
                                />

                                {/* Cancelled */}
                                <rect
                                  x={x}
                                  y={barTop}
                                  width={barWidth}
                                  height={cancelledHeight}
                                  fill="#f43f5e"
                                  opacity={lowSample ? 0.5 : 1}
                                />

                                {/* Cancellation Percentage */}
                                <text
                                  x={centerX}
                                  y={barTop - 20}
                                  textAnchor="middle"
                                  fontSize="11"
                                  fontWeight="600"
                                  fill="currentColor"
                                  className="text-heading"
                                >
                                  {slot.cancellationRatePct}%
                                  {lowSample ? "*" : ""}
                                </text>

                                {/* Cancelled / Total */}
                                <text
                                  x={centerX}
                                  y={barTop - 7}
                                  textAnchor="middle"
                                  fontSize="10"
                                  fill="currentColor"
                                  className="text-muted"
                                >
                                  {slot.cancelled}/{slot.total}
                                </text>
                              </>
                            ) : (
                              <text
                                x={centerX}
                                y={chartBottom - 8}
                                textAnchor="middle"
                                fontSize="8"
                                fill="currentColor"
                                className="text-muted"
                              >
                                No bookings
                              </text>
                            )}

                            {/* Time Slot Label */}
                            <text
                              x={centerX}
                              y={chartBottom + 20}
                              textAnchor="middle"
                              fontSize="10"
                              fill="currentColor"
                              className="text-muted"
                            >
                              {slot.time}
                            </text>
                          </g>
                        );
                      })}
                    </svg>
                  </div>

                  {/* Interpretation Notes */}
                  <div className="mt-3 space-y-2 border-t border-border pt-3">
                    <p className="text-[11px] font-medium text-muted">
                      * Fewer than 5 bookings — too few to reliably
                      judge a cancellation pattern.
                    </p>

                    <p className="text-[11px] leading-relaxed text-muted">
                      Cancellation rate is calculated by dividing
                      cancelled appointments by total bookings for
                      each time slot. Non-cancelled bookings include
                      all other appointment statuses.
                    </p>
                  </div>
                </div>
              );
            })()}
          </Panel>

          <Panel
          title="Patient Demographics by Treatment"
          subtitle="Clinic-wide, all appointment statuses in the selected date range; age is measured on the appointment date."
          action={(
            <select
              value={demographicCategory}
              onChange={(event) =>
                setDemographicCategory(event.target.value)
              }
              className="rounded-btn border border-border bg-white px-2 py-1.5 text-[11px]"
            >
              <option value="all">All treatment categories</option>

              {[...new Set(
                data.demographics.map((item) => item.category)
              )].map((category) => (
                <option key={category} value={category}>
                  {category}
                </option>
              ))}
            </select>
          )}
        >
          {demographicTotal > 0 ? (
            <div>
              <div className="mb-4 rounded-lg bg-page px-4 py-3">
                <p className="text-[11px] text-muted">
                  Total appointments
                </p>

                <p className="mt-1 text-[22px] font-bold text-heading">
                  {demographicTotal}
                </p>
              </div>

              <div className="grid gap-6 sm:grid-cols-2">
                <DemographicPie
                  title="Age Distribution"
                  items={agePieItems}
                  total={demographicTotal}
                />

                <DemographicPie
                  title="Sex Distribution"
                  items={sexPieItems}
                  total={demographicTotal}
                />
              </div>

              <div className="mt-5 border-t border-border pt-3">
                <p className="text-[11px] leading-relaxed text-muted">
                  Demographic percentages are based on appointment
                  records rather than unique patients. Missing profile
                  information is retained as Unknown age or Not specified.
                </p>
              </div>
            </div>
          ) : (
            <p className="text-[12px] text-muted">
              No demographic or treatment records in this period.
            </p>
          )}
        </Panel>

          <Panel
            title="Online deposit & clinic balance audit"
            subtitle={`Clinic-wide online bookings for ${revenueMonthLabel(data.paymentAudit.revenueMonth)} · ${revenueStatusLabel(data.paymentAudit.revenueStatus)}; this month/status scope is separate from the dashboard date range. Deposits use paid payment records; clinic balances show staff-recorded amounts, not cash held by the clinic.`}
          >
            {error ? (
              <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-800">
                Could not refresh this audit: {error}
              </p>
            ) : (
              <>
                {loading ? (
                  <p role="status" className="mb-3 text-[11px] text-muted">Refreshing audit data… existing chart remains visible until fresh data arrives.</p>
                ) : null}
                <p className="mb-3 text-[10px] text-muted">
                  Month and appointment status filters are shared with the revenue projection. “All” includes confirmed and completed appointments only.
                </p>
                {data.paymentAudit.onlineBookings === 0 ? (
                  <p className="rounded-lg border border-border bg-page px-4 py-6 text-center text-[12px] text-muted">
                    No eligible online bookings in the selected month and status.
                  </p>
                ) : (
                  <OnlineDepositAuditCharts audit={data.paymentAudit} />
                )}
                <p className="mt-3 text-[10px] text-muted">
                  Online bookings: {data.paymentAudit.onlineBookings} included · {data.paymentAudit.cancelledOnlineBookings} cancelled and excluded.
                  {" "}Expected clinic balances across included bookings: {auditPhp(data.paymentAudit.clinicBalanceExpectedCentavos)}.
                </p>
                <p className="mt-3 rounded-lg border border-border bg-page px-3 py-2 text-[11px] leading-relaxed text-heading">
                  Completed visits with no OTC balance record: {data.paymentAudit.completedUnrecordedCount} visits · {auditPhp(data.paymentAudit.completedUnrecordedCentavos)}.
                </p>
                <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] leading-relaxed text-amber-900">
                  An unrecorded balance does not prove whether the patient did or did not pay.
                </p>
                <p className="mt-2 text-[11px] text-muted">
                  Deposits on cancelled bookings: {data.paymentAudit.cancelledPaidDepositBookings} bookings, {auditPhp(data.paymentAudit.cancelledPaidDepositsCentavos)} (refund or forfeited?)
                </p>
                {data.paymentAudit.reconciliationMismatch ? (
                  <p role="alert" className="mt-3 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-[11px] font-semibold text-rose-800">
                    Reconciliation mismatch: inspect negative segments or inconsistent payment records. Difference from booking value: {auditPhp(data.paymentAudit.reconciliationDifferenceCentavos)}.
                  </p>
                ) : null}
                {data.paymentAudit.counterPayments.length ? (
                  <div className="mt-4">
                    <h3 className="text-[12px] font-semibold text-heading">Existing staff balance-record queue</h3>
                    <p className="mt-1 text-[10px] text-muted">Completed visits across booking sources; separate from the online-only charts.</p>
                    <div className="mt-2 space-y-2">
                      {data.paymentAudit.counterPayments.map((payment) => (
                        <div key={payment.appointmentId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2.5">
                          <div><p className="text-[11px] font-semibold text-heading">{payment.patientName} · {payment.service}</p><p className="text-[10px] text-muted">{shortDate(payment.date)} · Balance without a staff record {php(payment.amountDuePhp)}</p></div>
                          <button type="button" onClick={() => void settleClinicBalance(payment.appointmentId)} disabled={settlingId !== null} className="rounded-btn bg-primary px-3 py-2 text-[10px] font-semibold text-white disabled:opacity-60">
                            {settlingId === payment.appointmentId ? "Recording…" : "Mark balance received"}
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : <p className="mt-4 text-[11px] text-muted">No completed visits need a balance-record review in this date range.</p>}
              </>
            )}
          </Panel>
        </div>
      ) : null}

      {!data && tab === "diagnostic" && error ? (
        <div className="mt-5">
          <Panel title="Online deposit & clinic balance audit">
            <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-800">
              Could not load current audit data: {error}
            </p>
          </Panel>
        </div>
      ) : null}

      {data && tab === "predictive" ? (
        <div className="mt-5 grid gap-5 xl:grid-cols-2">
          <Panel
            title={(
              <span className="flex flex-wrap items-center gap-2">
                <span>{forecastDays}-day booking demand forecast</span>
                {forecastData?.lowData ? (
                  <span
                    className="rounded-pill bg-amber-100 px-2 py-0.5 text-[10px] font-medium text-amber-900"
                    title={`Based on only ${forecastData.historyBookingCount} bookings in the last 8 weeks`}
                    aria-label={`Limited data. Based on only ${forecastData.historyBookingCount} bookings in the last 8 weeks.`}
                  >
                    Limited data
                  </span>
                ) : null}
              </span>
            )}
            subtitle={forecastData
              ? `${forecastChangeLabel(forecastData.changePct)} · Forecast uses recent weekday booking history.`
              : "Updating forecast for the selected range and dentist…"}
            action={(
              <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:justify-end">
                <div className="inline-flex rounded-btn border border-border p-0.5" role="group" aria-label="Forecast date range">
                  {FORECAST_RANGES.map((range) => (
                    <button
                      key={range}
                      type="button"
                      aria-pressed={forecastDays === range}
                      onClick={() => setForecastDays(range)}
                      className={`rounded-btn px-2.5 py-1.5 text-[11px] font-medium ${forecastDays === range ? "bg-primary text-white" : "text-muted hover:bg-page"}`}
                    >
                      {range} days
                    </button>
                  ))}
                </div>
                <select
                  aria-label="Filter forecast by dentist"
                  value={forecastDentistId ?? ""}
                  onChange={(event) => setForecastDentistId(event.target.value ? Number(event.target.value) : null)}
                  className="min-w-[10rem] flex-1 rounded-btn border border-border bg-white px-2 py-1.5 text-[11px] sm:flex-none"
                >
                  <option value="">All dentists</option>
                  {(demandForecast?.dentists ?? []).map((dentist) => (
                    <option key={dentist.id} value={dentist.id}>{dentist.name}</option>
                  ))}
                </select>
              </div>
            )}
          >
            {forecastData ? (
              <>
            <p className="mb-3 text-[11px] text-muted">
              Based on {forecastData.historyBookingCount} non-cancelled bookings over the last 8 weeks. Closed weekdays are excluded from demand totals.
            </p>
            <div className="mb-3 flex flex-wrap gap-x-5 gap-y-2 rounded-lg bg-page px-3 py-2 text-[11px]">
              <span className="font-semibold text-heading">About {forecastValue(forecastData.predictedTotal)} bookings</span>
              {forecastData.summary.busiest ? (
                <span className="text-muted">
                  Busiest: {forecastDate(forecastData.summary.busiest.date)}
                  {forecastData.summary.busiest.additionalDays > 0 ? ` +${forecastData.summary.busiest.additionalDays} more` : ""}
                </span>
              ) : null}
              {forecastData.summary.slowest ? (
                <span className="text-muted">
                  Slowest: {forecastDate(forecastData.summary.slowest.date)}
                  {forecastData.summary.slowest.additionalDays > 0 ? ` +${forecastData.summary.slowest.additionalDays} more` : ""}
                </span>
              ) : null}
            </div>
            {forecastData.allDaysEqual && forecastData.historyBookingCount > 0 && forecastData.openDayCount > 0 ? (
              <p role="status" className="mb-3 rounded-lg border border-border bg-page px-3 py-2 text-[12px] text-muted">
                Forecast demand is flat across currently open days; no days are singled out as Peak or Lower.
              </p>
            ) : null}
            {forecastDentistId !== null && forecastData.openDayCount === 0 ? (
              <p role="status" className="rounded-lg border border-border bg-page px-4 py-8 text-center text-[13px] text-muted">
                No schedule is available for this dentist in the selected forecast period.
              </p>
            ) : forecastData.historyBookingCount === 0 ? (
              <p role="status" className="rounded-lg border border-border bg-page px-4 py-8 text-center text-[13px] text-muted">
                No eligible booking history in the last 56 days. A forecast is not available yet.
              </p>
            ) : (
              <>
                <div className="w-full rounded-lg border border-border bg-white p-2">
                  <svg viewBox="0 0 1000 600" role="group" aria-label={`${forecastDays}-day forecasted bookings by appointment date`} className="block aspect-[5/3] w-full">
                    <title>{forecastDays}-day forecasted bookings by day</title>
                    {forecastTicks.map((tick, index) => {
                      const y = 425 - tick / forecastMax * 370;
                      return (
                        <g key={`forecast-tick-${index}`}>
                          <line x1="48" y1={y} x2="992" y2={y} stroke="#e2e8f0" strokeWidth="1.5" />
                          <text x="39" y={y + 5} textAnchor="end" fill="#64748b" fontSize="15">{forecastAxisValue(tick)}</text>
                        </g>
                      );
                    })}
                    <line x1="48" y1="55" x2="48" y2="425" stroke="#94a3b8" strokeWidth="1.5" />
                    <line x1="48" y1="425" x2="992" y2="425" stroke="#94a3b8" strokeWidth="1.5" />
                    {forecastPoints.map((point, index) => index > 0 && index % 7 === 0 ? (
                      <line
                        key={`forecast-divider-${point.date}`}
                        x1={48 + index * (944 / forecastPoints.length)}
                        y1="55"
                        x2={48 + index * (944 / forecastPoints.length)}
                        y2="425"
                        stroke="#cbd5e1"
                        strokeDasharray="4 5"
                      />
                    ) : null)}
                    {forecastPoints.map((point, index) => {
                      const plotWidth = 944;
                      const slotWidth = plotWidth / forecastPoints.length;
                      const barWidth = slotWidth * 0.72;
                      const barHeight = point.isClosed ? 0 : point.predictedBookings / forecastMax * 370;
                      const x = 48 + index * slotWidth + (slotWidth - barWidth) / 2;
                      const fullDate = forecastDate(point.date);
                      const bookingCount = `${forecastValue(point.predictedBookings)} ${point.predictedBookings === 1 ? "booking" : "bookings"}`;
                      const baselineNote = point.weekdayBaseline > 0
                        ? `${((point.predictedBookings / point.weekdayBaseline - 1) * 100).toFixed(1)}% versus baseline`
                        : "No weekday baseline";
                      const details = point.isClosed
                        ? `${fullDate}: Closed; no bookings counted. Historical weekday baseline: ${forecastBaselineValue(point.weekdayBaseline)} bookings.`
                        : `${fullDate}: ${bookingCount}, ${forecastLevelLabel(point.level)}. Weekday baseline: ${forecastBaselineValue(point.weekdayBaseline)} bookings; ${baselineNote}.`;
                      const tooltipWidth = 250;
                      const tooltipHeight = 82;
                      const tooltipX = Math.min(
                        Math.max(48, x + barWidth / 2 - tooltipWidth / 2),
                        992 - tooltipWidth,
                      );
                      const tooltipY = Math.max(
                        28,
                        Math.min(425 - tooltipHeight - 8, 425 - Math.max(barHeight, 20) - tooltipHeight - 8),
                      );
                      return (
                        <g key={point.date}>
                          <rect
                            x={x}
                            y={425 - Math.max(barHeight, point.isClosed ? 4 : 0)}
                            width={barWidth}
                            height={Math.max(barHeight, point.isClosed ? 4 : 0)}
                            rx="4"
                            fill={forecastLevelColor(point.level)}
                          />
                          <rect
                            x={x}
                            y={425 - Math.max(barHeight, 20)}
                            width={barWidth}
                            height={Math.max(barHeight, 20)}
                            fill="transparent"
                            className="cursor-pointer focus-visible:stroke-slate-900 focus-visible:stroke-2"
                            pointerEvents="all"
                            tabIndex={0}
                            role="img"
                            aria-label={details}
                            onMouseEnter={() => setActiveForecastIndex(index)}
                            onMouseLeave={() => setActiveForecastIndex(null)}
                            onFocus={() => setActiveForecastIndex(index)}
                            onBlur={() => setActiveForecastIndex(null)}
                          >
                            <title>{details}</title>
                          </rect>
                          {activeForecastIndex === index ? (
                            <g pointerEvents="none">
                              <rect
                                x={tooltipX}
                                y={tooltipY}
                                width={tooltipWidth}
                                height={tooltipHeight}
                                rx="8"
                                fill="#0f172a"
                                stroke="#334155"
                              />
                              <text x={tooltipX + 12} y={tooltipY + 19} fill="#ffffff" fontSize="13" fontWeight="700">{fullDate}</text>
                              <text x={tooltipX + 12} y={tooltipY + 38} fill="#e2e8f0" fontSize="12">
                                {point.isClosed ? "Closed · excluded from demand total" : `${bookingCount} · ${forecastLevelLabel(point.level)}`}
                              </text>
                              <text x={tooltipX + 12} y={tooltipY + 56} fill="#cbd5e1" fontSize="11">
                                Weekday baseline: {forecastBaselineValue(point.weekdayBaseline)} bookings
                              </text>
                              <text x={tooltipX + 12} y={tooltipY + 72} fill="#cbd5e1" fontSize="11">
                                {point.isClosed ? "No forecast for closed day" : baselineNote}
                              </text>
                            </g>
                          ) : null}
                        </g>
                      );
                    })}
                    {forecastPoints.map((point, index) => index % 7 === 0 ? (
                      <text
                        key={`forecast-date-${point.date}`}
                        x={48 + index * (944 / forecastPoints.length) + (944 / forecastPoints.length) / 2}
                        y="454"
                        textAnchor="middle"
                        fill="#64748b"
                        fontSize="15"
                      >
                        {shortDate(point.date)}
                      </text>
                    ) : null)}
                    {Array.from({ length: Math.ceil(forecastPoints.length / 7) }, (_, weekIndex) => {
                      const start = weekIndex * 7;
                      const count = Math.min(7, forecastPoints.length - start);
                      const x = 48 + (start + count / 2) * (944 / forecastPoints.length);
                      return (
                        <text key={`forecast-week-${weekIndex}`} x={x} y="486" textAnchor="middle" fill="#94a3b8" fontSize="12">
                          Week {weekIndex + 1}
                        </text>
                      );
                    })}
                    <text x="520" y="552" textAnchor="middle" fill="#475569" fontSize="15">Appointment date</text>
                    <text x="15" y="240" textAnchor="middle" fill="#475569" fontSize="15" transform="rotate(-90 15 240)">Forecast bookings</text>
                  </svg>
                </div>
                <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-[11px] text-muted" aria-label="Forecast demand legend">
                  <span className="inline-flex items-center gap-2"><span className="h-3 w-3 rounded-sm bg-red-600" />Peak demand — top days expected to be busiest</span>
                  <span className="inline-flex items-center gap-2"><span className="h-3 w-3 rounded-sm bg-slate-400" />Normal — expected near typical demand</span>
                  <span className="inline-flex items-center gap-2"><span className="h-3 w-3 rounded-sm bg-sky-600" />Lower demand — expected to be slower</span>
                  <span className="inline-flex items-center gap-2"><span className="h-3 w-3 rounded-sm bg-slate-300" />Closed — no active dentist scheduled</span>
                </div>
                <p className="mt-2 text-[10px] text-muted">Hover or keyboard-focus a bar for the date, forecast, weekday baseline, and percentage difference.</p>
              </>
            )}
            <div className="mt-3 flex flex-wrap gap-2 text-[10px]">
              {forecastData.historyBookingCount > 0 ? (
                <>
                  <span className="rounded-pill bg-red-100 px-2 py-1 text-red-800">Peak demand days: {peakDayCount}</span>
                  <span className="rounded-pill bg-slate-100 px-2 py-1 text-slate-700">Normal days: {normalDayCount}</span>
                  <span className="rounded-pill bg-sky-100 px-2 py-1 text-sky-800">Lower demand days: {lowDayCount}</span>
                </>
              ) : (
                <span className="rounded-pill bg-slate-100 px-2 py-1 text-slate-700">Demand levels unavailable: no eligible history</span>
              )}
              <span className="rounded-pill bg-slate-100 px-2 py-1 text-slate-600">Closed days: {closedDayCount}</span>
            </div>
            <div className="mt-3 rounded-lg bg-page px-3 py-2 text-[10px] leading-relaxed text-muted">
              <p>Raw weekday counts over the prior 8 weeks (Sunday–Saturday): {forecastData.weekdayHistory.map((day) => `${forecastWeekdayLabel(day.weekday)} ${day.bookingCount}`).join(" · ")}. Baseline per weekday = count ÷ 8.</p>
              <p className="mt-1">Change = (open-day forecast total ÷ open-day weekday-baseline total − 1) × 100 when the baseline is nonzero. Peak and Lower each use a deterministic 20% rank of currently open days; closed days are not classified or included.</p>
            </div>
              </>
            ) : error ? (
              <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-800">
                Could not load the selected forecast: {error}
              </p>
            ) : (
              <p role="status" className="rounded-lg border border-border bg-page px-3 py-2 text-[12px] text-muted">
                Updating forecast for the selected range and dentist…
              </p>
            )}
          </Panel>

          <Panel
            title="Monthly revenue projection"
            subtitle={`Booked service value for ${revenueMonthLabel(data.revenueProjection.month)} · ${revenueStatusLabel(data.revenueProjection.status)}. The Audit card shares this month and status.`}
            action={(
              <div className="flex flex-wrap items-end gap-2">
                <label className="grid gap-1 text-[10px] font-medium text-muted">
                  Month
                  <input
                    type="month"
                    aria-label="Revenue projection month"
                    value={revenueMonth}
                    onChange={(event) => setRevenueMonth(event.target.value)}
                    className="rounded-btn border border-border bg-white px-2 py-1.5 text-[11px] text-heading"
                  />
                </label>
                <label className="grid gap-1 text-[10px] font-medium text-muted">
                  Appointment status
                  <select
                    aria-label="Revenue projection appointment status"
                    value={revenueStatus}
                    onChange={(event) => {
                      const status = event.target.value;
                      if (status === "all" || status === "confirmed" || status === "completed") {
                        setRevenueStatus(status);
                      }
                    }}
                    className="rounded-btn border border-border bg-white px-2 py-1.5 text-[11px] text-heading"
                  >
                    <option value="all">Confirmed &amp; completed</option>
                    <option value="confirmed">Confirmed</option>
                    <option value="completed">Completed</option>
                  </select>
                </label>
              </div>
            )}
          >
            <div className="rounded-lg border border-border bg-white p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-[11px] text-muted">Total projected service value</p>
                  <p className="mt-1 text-[24px] font-bold text-primary">
                    {auditPhp(projectedRevenueCentavos)}
                  </p>
                </div>
                <span
                  className={`rounded-pill px-2.5 py-1 text-[10px] font-semibold ${
                    data.revenueProjection.revenueTrend === "higher"
                      ? "bg-emerald-100 text-emerald-800"
                      : data.revenueProjection.revenueTrend === "lower"
                        ? "bg-rose-100 text-rose-800"
                        : "bg-slate-100 text-slate-700"
                  }`}
                  title={`Compared with ${revenueMonthLabel(data.revenueProjection.previousMonth)}`}
                >
                  {revenueChangeLabel(data.revenueProjection)}
                </span>
              </div>
              {projectedRevenueCentavos === 0 ? (
                <p role="status" className="mt-4 rounded-lg bg-page px-3 py-4 text-center text-[12px] text-muted">
                  No {revenueStatusLabel(data.revenueProjection.status).toLowerCase()} appointments in this month.
                </p>
              ) : revenueBreakdownMismatch ? (
                <p role="alert" className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-3 text-[12px] text-rose-800">
                  Recorded deposits and projected service value do not reconcile. Review the Audit card before interpreting this breakdown.
                </p>
              ) : (
                <>
                  <div
                    role="img"
                    aria-label={`Projected service value ${auditPhp(projectedRevenueCentavos)}: confirmed deposits ${auditPhp(confirmedDepositsCentavos)}, ${confirmedDepositsPercent.toFixed(1)} percent; expected clinic balance ${auditPhp(clinicBalanceExpectedCentavos)}, ${clinicBalancePercent.toFixed(1)} percent.`}
                    className="mt-4 flex h-8 w-full overflow-hidden rounded-full bg-amber-500"
                  >
                    <div
                      title={`Confirmed deposits: ${auditPhp(confirmedDepositsCentavos)} (${confirmedDepositsPercent.toFixed(1)}%)`}
                      className="h-full bg-emerald-500 transition-[width]"
                      style={{ width: `${confirmedDepositsPercent}%` }}
                    />
                    <div
                      title={`Expected clinic balance: ${auditPhp(clinicBalanceExpectedCentavos)} (${clinicBalancePercent.toFixed(1)}%)`}
                      className="h-full bg-amber-500 transition-[width]"
                      style={{ width: `${clinicBalancePercent}%` }}
                    />
                  </div>
                  <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-[11px]">
                    <div className="flex items-center gap-2">
                      <span className="h-3 w-3 rounded-sm bg-emerald-500" />
                      <span className="text-heading">Confirmed deposits</span>
                      <span className="font-semibold text-heading">{auditPhp(confirmedDepositsCentavos)}</span>
                      <span className="text-muted">({confirmedDepositsPercent.toFixed(1)}%)</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="h-3 w-3 rounded-sm bg-amber-500" />
                      <span className="text-heading">Expected clinic balance (to collect)</span>
                      <span className="font-semibold text-heading">{auditPhp(clinicBalanceExpectedCentavos)}</span>
                      <span className="text-muted">({clinicBalancePercent.toFixed(1)}%)</span>
                    </div>
                  </div>
                </>
              )}
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-[11px]">
                <span className="text-muted">Appointments in selected status</span>
                <span className="font-semibold text-heading">{data.revenueProjection.confirmedBookings}</span>
              </div>
              <p className="mt-3 text-[10px] leading-relaxed text-muted">
                Clinic balance is service value less confirmed online deposits; counter payments recorded by staff are tracked separately. This is booked value, not recognized accounting revenue or a guarantee of collection.
              </p>
            </div>
          </Panel>

          <Panel title="Upcoming patient no-show risk" subtitle="Heuristic indicator based on the patient’s previous no-shows/cancellations and historical no-shows by hour. It is a triage signal, not a clinical judgment.">
            {data.noShowRisk.length ? (
              <div className="space-y-2">
                {data.noShowRisk.map((item) => (
                  <article key={item.appointmentId} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
                    <div><p className="text-[12px] font-semibold text-heading">{item.patientName} · {item.service}</p><p className="mt-1 text-[10px] text-muted">{shortDate(item.date)} at {item.startTime} · {item.reason}</p></div>
                    <span className={`rounded-pill px-2.5 py-1 text-[10px] font-bold uppercase ${item.level === "high" ? "bg-rose-100 text-rose-800" : item.level === "medium" ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-800"}`}>
                      {item.level} · {item.score}%
                    </span>
                  </article>
                ))}
              </div>
            ) : <p className="text-[12px] text-muted">No upcoming pending or confirmed bookings in the next 30 days.</p>}
          </Panel>

          <Panel title="Procedure-linked supply reorder predictor" subtitle="Upcoming procedure volume for the next 30 days. Inventory quantities and per-procedure usage are not stored, so validate stock before reordering.">
            {data.supplyForecast.length ? (
              <div className="space-y-3">
                {data.supplyForecast.slice(0, 10).map((item) => (
                  <div key={`${item.category}-${item.service}`} className="flex items-center justify-between gap-3 rounded-lg border border-border p-3">
                    <div><p className="text-[12px] font-semibold text-heading">{item.service}</p><p className="text-[10px] text-muted">{item.category} · suggested supply group: {item.category}</p></div>
                    <div className="flex items-center gap-2"><span className="text-[12px] font-semibold text-heading">{item.appointments} procedures</span><span className="rounded-pill bg-amber-100 px-2 py-1 text-[9px] font-bold uppercase text-amber-800">Check stock</span></div>
                  </div>
                ))}
              </div>
            ) : <p className="text-[12px] text-muted">No upcoming procedures are scheduled in the next 30 days.</p>}
            <p className="mt-3 rounded-lg bg-page px-3 py-2 text-[11px] leading-relaxed text-muted">Schedule-driven demand only. Add actual inventory and procedure-to-supply usage to calculate reorder quantities and thresholds.</p>
          </Panel>
        </div>
      ) : null}
    </div>
  );
}
