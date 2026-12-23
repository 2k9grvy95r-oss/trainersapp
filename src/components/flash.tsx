import { getTranslations } from "next-intl/server";

const ERRORS = new Set(["error", "badCsv", "trialFull", "guestTwice", "photoNoConsent", "ladderBusy", "ladderTooFar", "mailingPast", "missing", "duplicate", "invalidEmail", "notAllowed", "noSeason", "passwordShort", "passwordMismatch", "passwordWeak", "badVideo", "tooMany", "noDates", "holidaysFetchFailed", "volunteerFull", "unknownUser", "ownTask", "volunteerBadTime", "orderClosed", "orderEmpty", "surveyRemindWait", "rsvpRemindWait", "badNumber", "exerciseNotFound", "enrolClosed"]);

// Shows the result of the last form action (?msg=<key>).
export async function Flash({ msg }: { msg?: string | string[] }) {
  const key = Array.isArray(msg) ? msg[0] : msg;
  if (!key) return null;
  const t = await getTranslations("flash");
  if (!t.has(key)) return null;
  const isError = ERRORS.has(key) || key.startsWith("enrol_");
  return (
    <p
      role={isError ? "alert" : "status"}
      className={`rounded-lg px-3 py-2 text-sm ${isError ? "bg-red-50 text-red-800" : "bg-emerald-50 text-emerald-800"}`}
    >
      {t(key)}
    </p>
  );
}
