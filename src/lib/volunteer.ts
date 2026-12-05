// Shared types and small helpers for the club section (volunteers and meal orders).

export const CLUB_FUNCTIONS = [
  "chair",
  "secretary",
  "treasurer",
  "board_member",
  "volunteer_coordinator",
  "event_manager",
  "interclub_manager",
  "captain",
  "materials",
  "integrity_officer",
] as const;

export type Board = {
  manage: boolean;
  tasks: { id: string; name: string }[];
  slots: { id: string; day: string; from: string; to: string }[];
  needs: { slot: string; task: string; needed: number }[];
  signups: {
    id: string;
    slot: string;
    task: string;
    mine: boolean;
    guest: boolean;
    name: string;
    contact: string | null;
    phone: string | null;
    assigned: boolean;
  }[];
};

export function euro(cents: number, locale = "nl") {
  return new Intl.NumberFormat(locale === "en" ? "en-GB" : `${locale}-BE`, { style: "currency", currency: "EUR" }).format(cents / 100);
}

// Dates are plain days (YYYY-MM-DD): format them at noon UTC so no time zone moves the day.
export function dayDate(d: string) {
  return new Date(`${d}T12:00:00Z`);
}

export function addDaysIso(d: string, days: number) {
  const x = dayDate(d);
  x.setUTCDate(x.getUTCDate() + days);
  return x.toISOString().slice(0, 10);
}

export function todayBrussels() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" }).format(new Date());
}
