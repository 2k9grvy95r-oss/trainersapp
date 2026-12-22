import { getTranslations } from "next-intl/server";

// Opens the directions to a hall or address in Google Maps (the app on a phone).
export async function RouteLink({ to, className = "chip text-xs" }: { to: string | null | undefined; className?: string }) {
  if (!to?.trim()) return null;
  const t = await getTranslations("common");
  return (
    <a
      href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(to.trim())}`}
      target="_blank"
      rel="noreferrer"
      className={`${className} print:hidden`}
    >
      📍 {t("route")}
    </a>
  );
}
