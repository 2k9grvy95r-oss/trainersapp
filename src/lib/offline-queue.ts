// Forms saved on the phone while there is no connection (kept in localStorage).
export type QueuedForm = { id: string; kind: string; entries: [string, string][]; path: string; at: number };
const KEY = "offline-queue-v1";

export function readQueue(): QueuedForm[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "[]") as QueuedForm[];
  } catch {
    return [];
  }
}
function writeQueue(q: QueuedForm[]) {
  localStorage.setItem(KEY, JSON.stringify(q));
  window.dispatchEvent(new Event("offline-queue"));
}
export function enqueue(item: Omit<QueuedForm, "id" | "at">) {
  writeQueue([...readQueue(), { ...item, id: crypto.randomUUID(), at: Date.now() }]);
}

export async function send(kind: string, entries: [string, string][]) {
  const res = await fetch("/api/offline-sync", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind, entries }),
  });
  return res;
}

// Send what is waiting; returns how many were sent. Rejected forms (e.g. no access
// any more) are dropped so they do not block the rest.
let flushing = false;
export async function flushQueue(): Promise<number> {
  if (flushing || !navigator.onLine) return 0;
  flushing = true;
  let sent = 0;
  try {
    for (const item of readQueue()) {
      try {
        const res = await send(item.kind, item.entries);
        if (res.status === 401) break; // logged out: keep for later
        writeQueue(readQueue().filter((q) => q.id !== item.id));
        if (res.ok) sent++;
      } catch {
        break; // still offline
      }
    }
  } finally {
    flushing = false;
  }
  return sent;
}
