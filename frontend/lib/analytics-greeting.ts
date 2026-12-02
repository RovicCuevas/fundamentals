const clinicTimeZone = "Asia/Manila";

export function getAnalyticsGreeting(date: Date, displayName?: string | null): string {
  const hourPart = new Intl.DateTimeFormat("en-PH", {
    hour: "2-digit",
    hourCycle: "h23",
    timeZone: clinicTimeZone,
  }).formatToParts(date).find((part) => part.type === "hour");
  if (!hourPart) throw new Error("Could not determine the clinic-local hour.");

  const hour = Number(hourPart.value);
  const greeting = hour < 12
    ? "Good morning"
    : hour < 18
      ? "Good afternoon"
      : "Good evening";
  const formattedName = displayName?.trim();

  return formattedName ? `${greeting}, ${formattedName}` : greeting;
}
