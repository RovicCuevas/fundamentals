export function formatDentistName(name: string): string {
  return /^Dr\./i.test(name) ? name : `Dr. ${name}`;
}
