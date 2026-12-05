import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { requestJoin } from "../../groups/invite-actions";

const RELATIONS = ["self", "mother", "father", "guardian", "other"] as const;

// Opened from a group's invitation link (or QR code).
export default async function JoinPage({ params, searchParams }: PageProps<"/join/[token]">) {
  const { token } = await params;
  const { result } = await searchParams;
  const t = await getTranslations("join");
  const tg = await getTranslations("group");
  const { supabase } = await requireUser();
  const { data } = await supabase.rpc("group_invite_info", { p_token: token });
  const info = ((data ?? []) as { group_name: string; owner_name: string; valid: boolean }[])[0];
  const label = "flex flex-col gap-1 text-sm font-medium";

  if (!info?.valid || result === "invalid_link") {
    return (
      <div className="card flex flex-col gap-2">
        <h1 className="text-xl font-bold">{t("invalidTitle")}</h1>
        <p className="text-slate-600">{t("invalidText")}</p>
      </div>
    );
  }
  if (result === "requested" || result === "already_linked") {
    return (
      <div className="card flex flex-col gap-2">
        <h1 className="text-xl font-bold">{t(result === "requested" ? "requestedTitle" : "alreadyTitle")}</h1>
        <p className="text-slate-600">{t(result === "requested" ? "requestedText" : "alreadyText", { group: info.group_name })}</p>
        <Link href="/" className="btn-primary self-start">{t("home")}</Link>
      </div>
    );
  }

  const year = new Date().getFullYear();
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{t("title", { group: info.group_name })}</h1>
        <p className="text-sm text-slate-600">{info.owner_name}</p>
      </div>
      {result === "not_found" && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{t("notFound")}</p>
      )}
      {result === "error" && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{t("error")}</p>
      )}
      <form action={requestJoin} className="card grid gap-3 grid-cols-1 sm:grid-cols-2">
        <input type="hidden" name="token" value={token} />
        <p className="text-sm text-slate-600 sm:col-span-2">{t("help")}</p>
        <label className={`${label} sm:col-span-2`}>
          {t("whoAreYou")}
          <select name="relation" required defaultValue="" className="input">
            <option value="" disabled>—</option>
            {RELATIONS.map((r) => (
              <option key={r} value={r}>
                {r === "self" ? t("iAmPlayer") : t("iAmParent", { relation: tg(`relation.${r}`) })}
              </option>
            ))}
          </select>
        </label>
        <label className={label}>
          {t("firstName")}
          <input name="first_name" required autoComplete="off" className="input" />
        </label>
        <label className={label}>
          {t("lastName")}
          <input name="last_name" required autoComplete="off" className="input" />
        </label>
        <label className={label}>
          {t("birthYear")}
          <input name="birth_year" type="number" required min={year - 100} max={year} className="input" />
        </label>
        <button className="btn-primary sm:col-span-2">{t("send")}</button>
        <p className="text-xs text-slate-500 sm:col-span-2">{t("privacy")}</p>
      </form>
    </div>
  );
}
