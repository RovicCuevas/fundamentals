
"use client";

import { useEffect, useState, type FormEvent } from "react";
import { PageHeader } from "@/components/ui/empty-state";
import {
  getMyPatientProfile,
  updateMyPatientProfile,
  type PatientProfile,
} from "@/lib/appointments";

type Sex = "" | "female" | "male" | "other";

export default function PatientProfilePage() {
  const [profile, setProfile] = useState<PatientProfile | null>(null);

  const [fullName, setFullName] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [sex, setSex] = useState<Sex>("");
  const [phone, setPhone] = useState("");

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  function applyProfile(data: PatientProfile) {
    setProfile(data);
    setFullName(data.fullName ?? "");
    setBirthDate(data.birthDate ?? "");
    setSex(data.sex ?? "");
    setPhone(data.phone ?? "");
  }

  useEffect(() => {
    let active = true;

    getMyPatientProfile()
      .then((data) => {
        if (active) applyProfile(data);
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof Error
              ? err.message
              : "Unable to load your profile."
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  async function handleSave(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();

    setSaving(true);
    setError("");
    setSuccess("");

    try {
      const updated = await updateMyPatientProfile({
        fullName: fullName.trim(),
        birthDate: birthDate || null,
        sex: sex || null,
        phone: phone.trim() || undefined,
      });

      applyProfile(updated);
      setSuccess("Your profile has been updated successfully.");
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to update your profile."
      );
    } finally {
      setSaving(false);
    }
  }

  function handleCancel() {
    if (profile) applyProfile(profile);
    setError("");
    setSuccess("");
  }

  const profileFields = [
    profile?.fullName,
    profile?.email,
    profile?.phone,
    profile?.birthDate,
    profile?.sex,
  ];

  const completedFields = profileFields.filter(Boolean).length;
  const completeness = Math.round(
    (completedFields / profileFields.length) * 100
  );

  const initials =
    profile?.fullName
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part.charAt(0).toUpperCase())
      .join("") || "P";

  const inputClass =
    "w-full rounded-lg border border-divider bg-white px-3 py-2.5 text-[14px] text-heading outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-600/10 disabled:opacity-60";

  const labelClass =
    "mb-2 block text-[13px] font-semibold text-heading";

  return (
    <div className="px-6 py-8 lg:px-8">
      <PageHeader
        title="Profile Settings"
        description="Manage your personal information and keep your patient profile up to date."
      />

      {loading ? (
        <div className="rounded-card border border-divider bg-white p-6 shadow-card">
          <p className="text-[14px] text-muted">
            Loading your profile...
          </p>
        </div>
      ) : !profile ? (
        <div className="rounded-card border border-red-200 bg-red-50 p-6">
          <p className="text-[14px] text-red-700">
            {error || "Patient profile is unavailable."}
          </p>
        </div>
      ) : (
        <div className="grid items-start gap-6 xl:grid-cols-[300px_minmax(0,1fr)]">

          {/* Profile summary */}
          <div className="rounded-card border border-divider bg-white p-6 shadow-card">
            <div className="flex flex-col items-center text-center">
              <div className="flex h-20 w-20 items-center justify-center rounded-full bg-teal-100 text-2xl font-bold text-teal-800">
                {initials}
              </div>

              <h2 className="mt-4 text-lg font-semibold text-heading">
                {profile.fullName}
              </h2>

              <p className="mt-1 text-[13px] text-muted">
                Patient ID: {profile.code}
              </p>

              <span className="mt-3 rounded-full bg-teal-50 px-3 py-1 text-xs font-semibold text-teal-700">
                Patient Account
              </span>
            </div>

            <div className="mt-6 border-t border-divider pt-5">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-semibold text-heading">
                  Profile completeness
                </span>

                <span className="text-sm font-bold text-teal-700">
                  {completeness}%
                </span>
              </div>

              <div
                className="mt-3 h-2.5 overflow-hidden rounded-full bg-slate-100"
                role="progressbar"
                aria-label="Profile completeness"
                aria-valuenow={completeness}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div
                  className="h-full rounded-full bg-teal-600 transition-all duration-300"
                  style={{ width: `${completeness}%` }}
                />
              </div>

              <p className="mt-3 text-[12px] leading-relaxed text-muted">
                {completedFields} of {profileFields.length} profile
                fields completed.
              </p>

              {completeness < 100 && (
                <p className="mt-3 rounded-lg bg-amber-50 p-3 text-[12px] leading-relaxed text-amber-800">
                  You may complete your missing information to help
                  the clinic maintain accurate patient records.
                </p>
              )}
            </div>
          </div>

          {/* Profile form */}
          <form
            onSubmit={handleSave}
            className="rounded-card border border-divider bg-white p-6 shadow-card"
          >
            <h2 className="text-lg font-semibold text-heading">
              Personal Information
            </h2>

            <p className="mt-1 text-[13px] text-muted">
              View and update your personal details.
            </p>

            <div className="mt-6 grid gap-5 sm:grid-cols-2">

              {/* Full name */}
              <div className="sm:col-span-2">
                <label htmlFor="fullName" className={labelClass}>
                  Full name
                </label>

                <input
                  id="fullName"
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className={inputClass}
                  minLength={2}
                  maxLength={120}
                  required
                  disabled={saving}
                />
              </div>

              {/* Birth date */}
              <div>
                <label htmlFor="birthDate" className={labelClass}>
                  Date of birth
                </label>

                <input
                  id="birthDate"
                  type="date"
                  value={birthDate}
                  onChange={(e) => setBirthDate(e.target.value)}
                  min="1900-01-01"
                  max={new Date().toISOString().slice(0, 10)}
                  className={inputClass}
                  disabled={saving}
                />

                <p className="mt-1.5 text-[12px] text-muted">
                  Optional. Used to determine your age group.
                </p>
              </div>

              {/* Sex */}
              <div>
                <label htmlFor="sex" className={labelClass}>
                  Sex
                </label>

                <select
                  id="sex"
                  value={sex}
                  onChange={(e) => setSex(e.target.value as Sex)}
                  className={inputClass}
                  disabled={saving}
                >
                  <option value="">Prefer not to specify</option>
                  <option value="female">Female</option>
                  <option value="male">Male</option>
                  <option value="other">Other</option>
                </select>

                <p className="mt-1.5 text-[12px] text-muted">
                  Optional demographic information.
                </p>
              </div>

              {/* Contact number */}
              <div>
                <label htmlFor="phone" className={labelClass}>
                  Contact number
                </label>

                <input
                  id="phone"
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="09XXXXXXXXX"
                  className={inputClass}
                  required={Boolean(profile.phone)}
                  disabled={saving}
                />

                <p className="mt-1.5 text-[12px] text-muted">
                  Use a valid Philippine mobile number.
                </p>
              </div>

              {/* Email address */}
              <div>
                <label htmlFor="email" className={labelClass}>
                  Email address
                </label>

                <input
                  id="email"
                  type="email"
                  value={profile.email ?? ""}
                  className={`${inputClass} cursor-not-allowed opacity-70`}
                  readOnly
                />

                <p className="mt-1.5 text-[12px] text-muted">
                  Email cannot be changed on this page.
                </p>
              </div>
            </div>

            {/* Privacy notice */}
            <div className="mt-6 rounded-lg border border-divider p-4">
              <h3 className="text-[13px] font-semibold text-heading">
                Your information and privacy
              </h3>

              <p className="mt-2 text-[12px] leading-relaxed text-muted">
                Your information helps the clinic maintain accurate
                patient records. Birth date and sex may also be used
                in aggregated demographic analytics to understand
                patient needs and improve clinic services. Providing
                demographic information is optional.
              </p>
            </div>

            {/* Feedback messages */}
            {error && (
              <div
                role="alert"
                className="mt-5 rounded-lg border border-red-200 bg-red-50 p-3 text-[13px] text-red-700"
              >
                {error}
              </div>
            )}

            {success && (
              <div
                role="status"
                className="mt-5 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-[13px] text-emerald-700"
              >
                {success}
              </div>
            )}

            {/* Action buttons */}
            <div className="mt-6 flex flex-wrap justify-end gap-3 border-t border-divider pt-5">
              <button
                type="button"
                onClick={handleCancel}
                disabled={saving}
                className="rounded-lg border border-divider px-5 py-2.5 text-[13px] font-semibold text-heading transition hover:opacity-80 disabled:opacity-50"
              >
                Cancel
              </button>

              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-teal-800 px-5 py-2.5 text-[13px] font-semibold text-white transition hover:bg-teal-900 disabled:opacity-50"
              >
                {saving ? "Saving..." : "Save Changes"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
