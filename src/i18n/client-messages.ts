// The texts that components in the browser use ("use client" with useTranslations). Only these
// travel with a page; all other texts stay on the server, which already wrote them into the
// page. Sending every text made each page about 190 KB heavier.
// client-messages.test.ts fails when a browser component uses a text that is not in this list.
export const CLIENT_MESSAGES = [
  "animation",
  "board",
  "errorPage",
  "evaluate",
  "flash",
  "hats",
  "interclub",
  "live",
  "login",
  "nav",
  "offline",
  "roles",
  "tags",
  "technique",
  "!technique.stroke", // long descriptions, only shown by the server
  ...["bracket", "cards", "favorites", "live", "play", "print", "search"].map((k) => `tournaments.${k}`),
  ...["podiumPhoto", "photoAdd", "photoBusy", "photoChange", "photoRemove"].map((k) => `tournaments.${k}`),
];

type Messages = Record<string, unknown>;

/** Only the listed parts ("a" or "a.b", and "!a.b" = without) of the messages. */
export function pickMessages(messages: Messages, paths: readonly string[] = CLIENT_MESSAGES): Messages {
  const out: Messages = {};
  for (const path of paths) {
    const [ns, key] = path.replace("!", "").split(".");
    if (path.startsWith("!")) {
      const rest = { ...(out[ns] as Messages | undefined) };
      delete rest[key];
      out[ns] = rest;
      continue;
    }
    if (!key) {
      out[ns] = messages[ns];
      continue;
    }
    const from = (messages[ns] ?? {}) as Messages;
    if (key in from) out[ns] = { ...(out[ns] as Messages | undefined), [key]: from[key] };
  }
  return out;
}
