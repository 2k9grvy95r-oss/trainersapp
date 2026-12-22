import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { TabBack } from "@/components/tiles";
import { todayBrussels } from "@/lib/volunteer";
import { answerSurvey } from "../../club/work-actions";

type Question = { q: string; type: "scale" | "yesno" | "text" };

// A member answers a club survey (once).
export default async function SurveyPage({ params, searchParams }: PageProps<"/survey/[id]">) {
  const { id } = await params;
  const sp = await searchParams;
  const t = await getTranslations("work");
  const { supabase, user } = await requireUser();

  const [{ data: survey }, { data: invite }] = await Promise.all([
    supabase.from("survey").select("id, title, intro, questions, anonymous, open_until, closed_at, club(name)").eq("id", id).maybeSingle(),
    supabase.from("survey_invite").select("answered").eq("survey_id", id).eq("user_id", user.id).maybeSingle(),
  ]);
  if (!survey || !invite) notFound();
  const qs = (survey.questions ?? []) as Question[];
  const clubName = (survey.club as unknown as { name: string } | null)?.name ?? "";

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{survey.title}</h1>
        <p className="page-sub">{clubName}</p>
      </div>
      <TabBack href="/" label={t("home")} tab={null} />
      <Flash msg={sp.msg} />
      {invite.answered ? (
        <p className="card text-sm text-emerald-800">{t("thanks")}</p>
      ) : survey.closed_at || (survey.open_until && survey.open_until < todayBrussels()) ? (
        <p className="card text-sm text-slate-600">{t("surveyClosed")}</p>
      ) : (
        <form action={answerSurvey} className="card flex flex-col gap-4 text-sm">
          <input type="hidden" name="survey_id" value={id} />
          <input type="hidden" name="n" value={qs.length} />
          {survey.intro && <p className="whitespace-pre-line text-slate-700">{survey.intro}</p>}
          <p className="text-xs text-slate-500">{survey.anonymous ? t("isAnonymous") : t("notAnonymous")}</p>
          {qs.map((q, i) => (
            <fieldset key={i} className="flex flex-col gap-1">
              <legend className="font-medium">{q.q}</legend>
              {q.type === "scale" && (
                <div className="flex gap-3">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <label key={n} className="flex items-center gap-1">
                      <input type="radio" name={`a${i}`} value={n} /> {n}★
                    </label>
                  ))}
                </div>
              )}
              {q.type === "yesno" && (
                <div className="flex gap-3">
                  <label className="flex items-center gap-1"><input type="radio" name={`a${i}`} value="yes" /> {t("yes")}</label>
                  <label className="flex items-center gap-1"><input type="radio" name={`a${i}`} value="no" /> {t("no")}</label>
                </div>
              )}
              {q.type === "text" && <textarea name={`a${i}`} rows={3} maxLength={2000} className="input" />}
            </fieldset>
          ))}
          <button className="btn-primary self-start">{t("submit")}</button>
        </form>
      )}
    </div>
  );
}
