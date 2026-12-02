"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Logo } from "@/components/brand/logo";
import { ThemeToggle } from "@/components/theme/theme-toggle";
import {
  requestPasswordResetOtp,
  resetPassword,
  verifyPasswordResetOtp,
} from "@/lib/auth";

type Step = "email" | "otp" | "password" | "success";

const inputClass =
  "mt-1.5 w-full rounded-btn border border-divider bg-white px-3 py-2.5 text-[14px] text-heading outline-none focus:border-primary focus:ring-2 focus:ring-primary/15";

export default function ForgotPasswordPage() {
  const router = useRouter();
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [resetToken, setResetToken] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPasswords, setShowPasswords] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setTimeout(() => setCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  useEffect(() => {
    if (step !== "success") return;
    const timer = window.setTimeout(() => router.replace("/login"), 1500);
    return () => window.clearTimeout(timer);
  }, [router, step]);

  async function sendOtp(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    setSubmitting(true);
    try {
      const result = await requestPasswordResetOtp(email);
      setStep("otp");
      setCooldown(60);
      setNotice(result.message);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not send a code. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  async function verifyOtp(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    setSubmitting(true);
    try {
      const result = await verifyPasswordResetOtp(email, otp);
      setResetToken(result.resetToken);
      setStep("password");
      setNotice("Code verified. Choose a new password.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not verify the code. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  async function updatePassword(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    if (newPassword !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setSubmitting(true);
    try {
      const result = await resetPassword(resetToken, newPassword, confirmPassword);
      setStep("success");
      setNotice(result.message);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not reset your password. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  async function resendOtp() {
    setError("");
    setNotice("");
    setSubmitting(true);
    try {
      const result = await requestPasswordResetOtp(email);
      setCooldown(60);
      setNotice(result.message);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not resend a code. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-page px-4 py-10">
      <section className="w-full max-w-[480px] rounded-panel border border-divider bg-white p-8 shadow-raised">
        <div className="mb-5 flex justify-end">
          <ThemeToggle />
        </div>
        <Logo subtitle="Dental Clinic" />
        <h1 className="mt-6 font-heading text-[28px] font-bold text-heading">
          {step === "email" ? "Forgot your password?" : null}
          {step === "otp" ? "Verify your email" : null}
          {step === "password" ? "Choose a new password" : null}
          {step === "success" ? "Password updated" : null}
        </h1>
        <p className="mt-2 text-[14px] leading-relaxed text-muted">
          {step === "email" ? "Enter your account email and we’ll send a reset code if it is registered." : null}
          {step === "otp" ? `Enter the 6-digit code sent to ${email}.` : null}
          {step === "password" ? "Use at least 8 characters, including a letter and a number." : null}
          {step === "success" ? "Your password was reset. Redirecting you to sign in…" : null}
        </p>

        {step === "email" ? (
          <form onSubmit={sendOtp} className="mt-6 space-y-4">
            <label className="block text-[13px] font-medium text-heading">
              Email
              <input
                autoComplete="email"
                className={inputClass}
                maxLength={254}
                onChange={(event) => setEmail(event.target.value)}
                required
                type="email"
                value={email}
              />
            </label>
            {error ? <p role="alert" className="text-[13px] font-medium text-danger">{error}</p> : null}
            {notice ? <p role="status" className="text-[13px] text-body">{notice}</p> : null}
            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-btn bg-primary px-4 py-2.5 text-[14px] font-semibold text-white hover:bg-primary-hover disabled:cursor-wait disabled:opacity-60"
            >
              {submitting ? "Sending…" : "Send reset code"}
            </button>
          </form>
        ) : null}

        {step === "otp" ? (
          <form onSubmit={verifyOtp} className="mt-6 space-y-4">
            <label className="block text-[13px] font-medium text-heading">
              6-digit code
              <input
                autoComplete="one-time-code"
                className={inputClass}
                inputMode="numeric"
                maxLength={6}
                onChange={(event) => setOtp(event.target.value.replace(/\D/g, "").slice(0, 6))}
                pattern="[0-9]{6}"
                required
                value={otp}
              />
            </label>
            {error ? <p role="alert" className="text-[13px] font-medium text-danger">{error}</p> : null}
            {notice ? <p role="status" className="text-[13px] text-body">{notice}</p> : null}
            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-btn bg-primary px-4 py-2.5 text-[14px] font-semibold text-white hover:bg-primary-hover disabled:cursor-wait disabled:opacity-60"
            >
              {submitting ? "Verifying…" : "Verify code"}
            </button>
            <button
              type="button"
              disabled={submitting || cooldown > 0}
              onClick={resendOtp}
              className="w-full rounded-btn border border-divider px-4 py-2.5 text-[14px] font-semibold text-heading hover:bg-page disabled:cursor-not-allowed disabled:opacity-60"
            >
              {cooldown > 0 ? `Resend code in ${cooldown}s` : "Resend code"}
            </button>
          </form>
        ) : null}

        {step === "password" ? (
          <form onSubmit={updatePassword} className="mt-6 space-y-4">
            <label className="block text-[13px] font-medium text-heading">
              New password
              <input
                autoComplete="new-password"
                className={inputClass}
                minLength={8}
                onChange={(event) => setNewPassword(event.target.value)}
                required
                type={showPasswords ? "text" : "password"}
                value={newPassword}
              />
            </label>
            <label className="block text-[13px] font-medium text-heading">
              Confirm new password
              <input
                autoComplete="new-password"
                className={inputClass}
                minLength={8}
                onChange={(event) => setConfirmPassword(event.target.value)}
                required
                type={showPasswords ? "text" : "password"}
                value={confirmPassword}
              />
            </label>
            <button
              type="button"
              onClick={() => setShowPasswords((value) => !value)}
              className="text-[13px] font-semibold text-primary hover:underline"
            >
              {showPasswords ? "Hide passwords" : "Show passwords"}
            </button>
            {error ? <p role="alert" className="text-[13px] font-medium text-danger">{error}</p> : null}
            {notice ? <p role="status" className="text-[13px] text-body">{notice}</p> : null}
            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-btn bg-primary px-4 py-2.5 text-[14px] font-semibold text-white hover:bg-primary-hover disabled:cursor-wait disabled:opacity-60"
            >
              {submitting ? "Updating…" : "Reset password"}
            </button>
          </form>
        ) : null}

        {step === "success" ? (
          <p role="status" className="mt-6 text-[13px] text-body">{notice}</p>
        ) : null}

        <p className="mt-5 text-center text-[13px] text-muted">
          <Link className="font-semibold text-primary hover:underline" href="/login">Back to sign in</Link>
        </p>
      </section>
    </main>
  );
}
