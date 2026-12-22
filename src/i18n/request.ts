import { getRequestConfig } from "next-intl/server";
import { cookies, headers } from "next/headers";
import { defaultLocale, isLocale, LOCALE_COOKIE } from "./config";
import { loadMessages } from "./messages";

// Locale comes from the user's choice (cookie, synced with profile.locale),
// otherwise from the browser language, otherwise Dutch.
export default getRequestConfig(async () => {
  const cookieLocale = (await cookies()).get(LOCALE_COOKIE)?.value;
  let locale = isLocale(cookieLocale) ? cookieLocale : undefined;
  if (!locale) {
    const accept = (await headers()).get("accept-language") ?? "";
    const browser = accept.split(",").map((part) => part.trim().slice(0, 2).toLowerCase()).find(isLocale);
    locale = browser ?? defaultLocale;
  }
  return {
    locale,
    // The server runs in UTC: without this every time of day shows an hour or two early.
    timeZone: "Europe/Brussels",
    messages: await loadMessages(locale),
  };
});
