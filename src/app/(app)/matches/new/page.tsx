import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { EVENT_KINDS } from "@/lib/matches";
import { createEvent } from "../actions";
import { EventExtraFields } from "@/components/event-extra-fields";
import { brusselsToday } from "@/lib/live";

export default async function NewEventPage({ searchParams }: PageProps<"/matches/new">) {
  const { msg } = await searchParams;
  const t = await getTranslations("matches");
  const { supabase } = await requireUser();
  const { data } = await supabase.rpc("my_event_clubs");
  const clubs = (data ?? []) as { id: string; name: string }[];
  const label = "flex flex-col gap-1 text-sm font-medium";

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href="/matches" className="text-sm text-brand hover:underline">
          ← {t("title")}
        </Link>
        <h1 className="page-title">{t("new")}</h1>
      </div>
      <Flash msg={msg} />
      {!clubs.length ? (
        <p className="card text-slate-600">{t("noClubs")}</p>
      ) : (
        <form action={createEvent} className="card grid gap-3 grid-cols-1 sm:grid-cols-2">
          <label className={label}>
            {t("kindLabel")}
            <select name="kind" defaultValue="interclub" className="input">
              {EVENT_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`kind.${k}`)}
                </option>
              ))}
            </select>
          </label>
          <label className={label}>
            {t("club")}
            <select name="club_id" defaultValue={clubs[0].id} className="input">
              {clubs.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className={`${label} sm:col-span-2`}>
            {t("name")}
            <input name="name" required placeholder={t("namePlaceholder")} className="input" />
          </label>
          <label className={label}>
            {t("date")}
            <input name="date" type="date" required defaultValue={brusselsToday()} className="input" />
          </label>
          <label className={label}>
            {t("location")}
            <input name="location" className="input" />
          </label>
          <EventExtraFields />
          <button className="btn-primary self-start">{t("create")}</button>
        </form>
      )}
    </div>
  );
}
