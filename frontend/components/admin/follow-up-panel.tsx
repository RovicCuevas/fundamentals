"use client";

import { useEffect, useState } from "react";
import {
  getAppointmentFollowUp,
  createAppointmentFollowUp,
  type Appointment,
  type AppointmentFollowUpResponse,
} from "@/lib/appointments";

export function FollowUpPanel({
  appointment,
}: {
  appointment: Appointment;
}) {
  const [details, setDetails] =
    useState<AppointmentFollowUpResponse | null>(null);

  const [recommendedDate, setRecommendedDate] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

  const nextDate = new Date(
    `${appointment.date}T00:00:00Z`
  );

  nextDate.setUTCDate(nextDate.getUTCDate() + 1);

  const dayAfterAppointment =
    nextDate.toISOString().slice(0, 10);

  const minimumDate =
    today > dayAfterAppointment
      ? today
      : dayAfterAppointment;

  useEffect(() => {
    let cancelled = false;

    setLoading(true);
    setError("");
    setDetails(null);
    setRecommendedDate("");

    getAppointmentFollowUp(appointment.id)
      .then((result) => {
        if (cancelled) return;

        setDetails(result);

        setRecommendedDate(
          result.followUp?.recommendedDate ??
            (result.suggestedDate &&
            result.suggestedDate >= minimumDate
              ? result.suggestedDate
              : "")
        );
      })
      .catch((cause: unknown) => {
        if (cancelled) return;

        setError(
          cause instanceof Error
            ? cause.message
            : "Could not load follow-up details."
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [appointment.id, minimumDate]);

  async function approveFollowUp() {
    if (
      !recommendedDate ||
      recommendedDate < minimumDate
    ) {
      setError("Please select a valid follow-up date.");
      return;
    }

    if (
      !window.confirm(
        `Approve the follow-up recommendation for ${recommendedDate}?`
      )
    ) {
      return;
    }

    setSaving(true);
    setError("");

    try {
      const result = await createAppointmentFollowUp(
        appointment.id,
        recommendedDate
      );

      setDetails((current) =>
        current
          ? {
              ...current,
              followUp: result,
            }
          : current
      );
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not approve the follow-up."
      );
    } finally {
      setSaving(false);
    }
  }

  if (appointment.status !== "completed") {
    return null;
  }

  return (
    <div className="mt-4 rounded-lg border border-border bg-white p-4">
      <h3 className="text-[13px] font-semibold text-heading">
        Follow-up Recommendation
      </h3>

      {loading ? (
        <p className="mt-2 text-[12px] text-muted">
          Loading follow-up details...
        </p>
      ) : null}

      {!loading && details?.followUp ? (
        <div className="mt-3 rounded-lg border border-primary/20 bg-primary/5 p-3">
          <p className="text-[12px] font-semibold text-primary">
            Follow-up recommendation saved
          </p>

          <p className="mt-2 text-[12px] text-heading">
            Recommended date:{" "}
            {details.followUp.recommendedDate}
          </p>

          <p className="mt-1 text-[12px] capitalize text-muted">
            Status: {details.followUp.status}
          </p>

          {details.followUp.status === "active" ? (
            <p className="mt-2 text-[11px] text-muted">
              Eligible patients may receive automated
              email reminders before the recommended date.
            </p>
          ) : null}
        </div>
      ) : null}

      {!loading && details && !details.followUp ? (
        <div className="mt-3 space-y-3">
          {details.enabled ? (
            <div>
              <p className="text-[12px] text-muted">
                Configured service interval:{" "}
                {details.intervalDays} days
              </p>

              <p className="mt-1 text-[12px] font-semibold text-primary">
                Suggested follow-up date:{" "}
                {details.suggestedDate ?? "Not available"}
              </p>
            </div>
          ) : (
            <p className="text-[12px] text-muted">
              No default follow-up interval is configured
              for this service. The assigned dentist may
              manually recommend a follow-up date.
            </p>
          )}

          <label className="block text-[12px] font-semibold text-heading">
            Recommended follow-up date

            <input
              type="date"
              min={minimumDate}
              value={recommendedDate}
              disabled={saving}
              onChange={(event) =>
                setRecommendedDate(event.target.value)
              }
              className="mt-1.5 w-full rounded-btn border border-border bg-white px-3 py-2.5 text-[13px] font-normal outline-none focus:border-primary"
            />
          </label>

          <p className="text-[11px] text-muted">
            Customize the date based on the patient's
            treatment needs. Only the assigned dentist
            can approve this recommendation.
          </p>

          <button
            type="button"
            disabled={saving || !recommendedDate}
            onClick={() => void approveFollowUp()}
            className="rounded-btn bg-primary px-4 py-2.5 text-[12px] font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60"
          >
            {saving ? "Approving..." : "Approve follow-up"}
          </button>
        </div>
      ) : null}

      {error ? (
        <p
          role="alert"
          className="mt-3 rounded-lg bg-danger/10 px-3 py-2 text-[12px] text-danger"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}