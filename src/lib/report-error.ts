// Send a browser error to the server (at most 5 per page load, never throws).
let sent = 0;
export function reportError(error: unknown, digest?: string) {
  if (typeof window === "undefined" || sent >= 5) return;
  sent++;
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  try {
    const body = JSON.stringify({ message, path: window.location.pathname, digest });
    if (!navigator.sendBeacon?.("/api/error", new Blob([body], { type: "application/json" }))) {
      void fetch("/api/error", { method: "POST", body, headers: { "Content-Type": "application/json" }, keepalive: true });
    }
  } catch {
    // ignore
  }
}
