import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { TabBack } from "@/components/tiles";
import { deleteSurvey, saveSurvey, sendSurvey } from "../../work-actions";

type Question = { q: string; type: "scale" | "yesno" | "text" };

// Surveys (e.g. the motivation survey of Ledenbeheer): the club asks its members, or the members
// with some tags, a few questions; answers can be anonymous.
export default async function SurveysPage({ params, searchParams }: PageProps<"/club/[club]/surveys">) {
  const { club } = await params;
  const sp = await searchParams;
  const path = `/club/${club}/surveys`;
  const t = await getTranslations("work");
  const format = await getFormatter();
  const { supabase } = await requireUser();

  const [{ data: clubRow }, { data: admin }, { data: surveys }, { data: tags }] = await Promise.all([
    supabase.from("club").select("id, name").eq("id", club).maybeSingle(),
    supabase.rpc("club_admin", { p_club: club }),
    supabase.from("survey").select("*").eq("club_id", club).order("created_at", { ascending: false }),
    supabase.from("club_tag").select("id, name").eq("club_id", club).order("name"),
  ]);
  if (!clubRow || !admin) notFound();
  const ids = (surveys ?? []).map((s) => s.id);
  const [{ data: answers }, { data: invites }] = ids.length
    ? await Promise.all([
        supabase.from("survey_answer").select("survey_id, answers").in("survey_id", ids),
        supabase.from("survey_invite").select("survey_id, answered").in("survey_id", ids),
      ])
    : [{ data: [] }, { data: [] }];
  const back = <input type="hidden" name="back" value={path} />;
  const tagName = (id: string) => (tags ?? []).find((x) => x.id === id)?.name ?? "";

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{t("surveys")}</h1>
        <p className="page-sub">{clubRow.name}</p>
      </div>
      <TabBack href="/club" label={t("club")} tab={null} />
      <Flash msg={sp.msg} />

      {(surveys ?? []).map((s) => {
        const qs = (s.questions ?? []) as Question[];
        const rows = (answers ?? []).filter((a) => a.survey_id === s.id).map((a) => (a.answers ?? []) as string[]);
        const inv = (invites ?? []).filter((i) => i.survey_id === s.id);
        return (
          <section key={s.id} className="card flex flex-col gap-2 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-semibold">{s.title}</h2>
              <span className="text-xs text-slate-500">
                {s.sent_at
                  ? t("answered", { n: inv.filter((i) => i.answered).length, total: inv.length })
                  : t("notSent")}
                {s.anonymous && ` · ${t("anonymous")}`}
                {s.tag_ids?.length ? ` · ${s.tag_ids.map(tagName).join(", ")}` : ""}
              </span>
            </div>
            {s.sent_at ? (
              <ol className="flex list-decimal flex-col gap-2 pl-5">
                {qs.map((q, i) => {
                  const vals = rows.map((r) => (r[i] ?? "").trim()).filter(Boolean);
                  return (
                    <li key={i}>
                      <div className="font-medium">{q.q}</div>
                      {q.type === "scale" && (
                        <div className="text-xs text-slate-600">
                          {vals.length
                            ? t("average", { avg: format.number(vals.reduce((a, v) => a + Number(v), 0) / vals.length, { maximumFractionDigits: 1 }), n: vals.length })
                            : "–"}{" "}
                          {[1, 2, 3, 4, 5].map((n) => `${n}★ ${vals.filter((v) => Number(v) === n).length}`).join(" · ")}
                        </div>
                      )}
                      {q.type === "yesno" && (
                        <div className="text-xs text-slate-600">
                          {t("yes")} {vals.filter((v) => v === "yes").length} · {t("no")} {vals.filter((v) => v === "no").length}
                        </div>
                      )}
                      {q.type === "text" && (
                        <ul className="list-disc pl-4 text-xs text-slate-600">
                          {vals.map((v, j) => <li key={j} className="whitespace-pre-line">{v}</li>)}
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ol>
            ) : (
              <>
                <ol className="list-decimal pl-5 text-slate-700">
                  {qs.map((q, i) => <li key={i}>{q.q} <span className="text-xs text-slate-400">({t(`qtype.${q.type}`)})</span></li>)}
                </ol>
                <div className="flex gap-3">
                  <form action={sendSurvey}>
                    <input type="hidden" name="id" value={s.id} />
                    {back}
                    <button className="btn-primary">{t("sendSurvey")}</button>
                  </form>
                  <form action={deleteSurvey} data-confirm>
                    <input type="hidden" name="id" value={s.id} />
                    {back}
                    <button className="text-xs text-red-700 hover:underline">{t("delete")}</button>
                  </form>
                </div>
              </>
            )}
          </section>
        );
      })}

      <details className="card text-sm" open={!(surveys ?? []).length}>
        <summary className="cursor-pointer font-semibold">{t("newSurvey")}</summary>
        <form action={saveSurvey} className="mt-2 flex flex-col gap-2">
          <input type="hidden" name="club_id" value={club} />
          {back}
          <label className="flex flex-col gap-1">
            <span className="label">{t("title")}</span>
            <input name="title" required maxLength={150} className="input" placeholder={t("surveyPlaceholder")} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="label">{t("intro")}</span>
            <textarea name="intro" rows={2} maxLength={2000} className="input" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="label">{t("questions")}</span>
            <textarea name="questions" rows={6} required className="input font-mono text-xs" defaultValue={t("questionsExample")} />
            <span className="text-xs text-slate-500">{t("questionsHelp")}</span>
          </label>
          {(tags ?? []).length > 0 && (
            <fieldset className="flex flex-wrap gap-3">
              <legend className="label">{t("onlyTags")}</legend>
              {(tags ?? []).map((tag) => (
                <label key={tag.id} className="flex items-center gap-1">
                  <input type="checkbox" name="tag" value={tag.id} /> {tag.name}
                </label>
              ))}
            </fieldset>
          )}
          <div className="flex flex-wrap items-end gap-4">
            <label className="flex items-center gap-2">
              <input type="checkbox" name="anonymous" value="1" defaultChecked /> {t("anonymous")}
            </label>
            <label className="flex flex-col gap-1">
              <span className="label">{t("openUntil")}</span>
              <input type="date" name="open_until" className="input" />
            </label>
          </div>
          <button className="btn-primary self-start">{t("save")}</button>
        </form>
      </details>
    </div>
  );
}
