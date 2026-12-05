// Screen name for the usage log: the route pattern, never the ids of what was opened
// (/players/3f2a…/report -> /players/[id]/report). Matches the check in log_screens().
const ID = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d+|[0-9a-f]{16,}|[A-Za-z0-9_-]{24,})$/i;

export function screenOf(pathname: string): string {
  const parts = pathname
    .split("/")
    .filter(Boolean)
    .map((p) => (ID.test(p) ? "[id]" : p.toLowerCase().replace(/[^a-z0-9_-]/g, "")))
    .filter(Boolean);
  return `/${parts.join("/")}`.slice(0, 100);
}

export type ScreenView = { s: string; t: string };
