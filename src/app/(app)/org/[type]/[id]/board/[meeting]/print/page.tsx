import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { TabBack } from "@/components/tiles";
import { PrintButton } from "@/components/print-button";
import { isOrgType } from "@/lib/club";
import { dayDate } from "@/lib/volunteer";

// The minutes of one meeting on paper, or as a PDF through the print window of the browser.
export default async function MinutesPrintPage({ params }: PageProps<"/org/[type]/[id]/board/[meeting]/print">) {
  const { type, id, meeting } = await params;
  if (!isOrgType(type)) notFound();
  const t = await getTranslations("clubExtra");
  const tb = await getTranslations("boardRoom");
  const format = await getFormatter();
  const { supabase } = await requireUser();
  const [{ data: org }, { data: m }, { data: items }, { data: att }, { data: members }, { data: actions }] = await Promise.all([
    supabase.rpc("org_name", { p_type: type, p_org: id }),
    supabase.from("board_meeting").select("title, meeting_date, start_time, location, notes, minutes_approved").eq("id", meeting).eq("org_type", type).eq("org_id", id).maybeSingle(),
    supabase.from("board_agenda_item").select("id, title, presenter, decision").eq("meeting_id", meeting).order("sort"),
    supabase.from("board_attendance").select("user_id, status").eq("meeting_id", meeting),
    supabase.rpc("org_board_users", { p_type: type, p_org: id }),
    supabase.from("board_action").select("id, title, owner, due_date, status").eq("meeting_id", meeting).order("due_date", { nullsFirst: false }),
  ]);
  if (!m) notFound();
  const names = new Map(((members ?? []) as { user_id: string; name: string }[]).map((p) => [p.user_id, p.name]));
  const here = (status: string) => (att ?? []).filter((a) => a.status === status).map((a) => names.get(a.user_id as string)).filter(Boolean).join(", ");
  const day = format.dateTime(dayDate(m.meeting_date), { dateStyle: "full", timeZone: "UTC" });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2 print:hidden">
        <TabBack href={`/org/${type}/${id}/board/${meeting}`} label={m.title} tab={null} />
        <PrintButton label={t("print")} />
      </div>
      <p className="text-sm text-slate-600 print:hidden">{t("printHelp")}</p>
      <article className="card flex flex-col gap-4 text-sm print:border-0 print:p-0 print:shadow-none">
        <header>
          <p className="text-slate-600">{org as string}</p>
          <h1 className="text-xl font-bold">{t("minutesOf", { title: m.title })}</h1>
          <p>{[day, m.start_time?.slice(0, 5), m.location].filter(Boolean).join(" · ")}</p>
          <p className="text-xs text-slate-600">{m.minutes_approved ? t("approvedYes") : t("approvedNo")}</p>
        </header>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          {(["present", "excused", "absent"] as const).map((s) => here(s) && (
            <div key={s} className="contents">
              <dt className="font-semibold">{tb(s)}</dt>
              <dd>{here(s)}</dd>
            </div>
          ))}
        </dl>
        <ol className="flex flex-col gap-3">
          {(items ?? []).map((a, i) => (
            <li key={a.id} className="break-inside-avoid">
              <h2 className="font-semibold">{i + 1}. {a.title}{a.presenter && <span className="font-normal text-slate-600"> ({a.presenter})</span>}</h2>
              {a.decision && <p className="whitespace-pre-line">{a.decision}</p>}
            </li>
          ))}
        </ol>
        {(actions ?? []).length > 0 && (
          <section className="break-inside-avoid">
            <h2 className="font-semibold">{t("actionsOf")}</h2>
            <table className="mt-1 w-full">
              <thead className="text-left text-xs text-slate-600">
                <tr><th scope="col">{tb("action")}</th><th scope="col">{tb("owner")}</th><th scope="col">{tb("due")}</th></tr>
              </thead>
              <tbody>
                {(actions ?? []).map((a) => (
                  <tr key={a.id} className="border-t border-slate-200 align-top">
                    <td className="py-1 pr-2">{a.title}</td>
                    <td className="py-1 pr-2">{a.owner ?? "–"}</td>
                    <td className="whitespace-nowrap py-1">{a.due_date ? format.dateTime(dayDate(a.due_date), { dateStyle: "medium", timeZone: "UTC" }) : "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
        {m.notes && (
          <section>
            <h2 className="font-semibold">{tb("notes")}</h2>
            <p className="whitespace-pre-line">{m.notes}</p>
          </section>
        )}
      </article>
    </div>
  );
}
