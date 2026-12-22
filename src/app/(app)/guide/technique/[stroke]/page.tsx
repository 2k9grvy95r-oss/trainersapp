import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { TechniqueFigure } from "@/components/technique-figure";
import { drawing, isStroke, PHASES, STROKES } from "@/lib/technique";
import { embedUrl } from "@/lib/video";
import { addTechniqueVideo, removeTechniqueVideo } from "../actions";

// One stroke explained: four still pictures with what to do, the usual mistakes and how to practise.
export default async function StrokePage({ params, searchParams }: PageProps<"/guide/technique/[stroke]">) {
  const { stroke } = await params;
  if (!isStroke(stroke)) notFound();
  const { msg } = await searchParams;
  const t = await getTranslations("technique");
  const { supabase } = await requireUser();
  const [{ data: videos }, { data: admin }] = await Promise.all([
    supabase.from("technique_video").select("id, provider, provider_video_id").eq("stroke", stroke).order("created_at"),
    supabase.rpc("is_admin"),
  ]);
  const name = t(`stroke.${stroke}.name`);
  const pictures = drawing(stroke);
  const text = { ready: t(stroke === "serve" ? "readyServe" : "readyText"), back: t(`stroke.${stroke}.back`), contact: t(`stroke.${stroke}.contact`), follow: t(`stroke.${stroke}.follow`) };
  const at = STROKES.indexOf(stroke);
  const next = STROKES[(at + 1) % STROKES.length];
  const previous = STROKES[(at + STROKES.length - 1) % STROKES.length];
  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href="/guide/technique" className="text-sm text-slate-500 hover:text-brand">← {t("title")}</Link>
        <h1 className="page-title">{name}</h1>
        <p className="text-slate-700">{t(`stroke.${stroke}.goal`)}</p>
      </div>
      <Flash msg={msg} />
      <ol className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {PHASES.map((p) => (
          <li key={p} className="card flex flex-col gap-2 p-3">
            <TechniqueFigure drawing={pictures} phase={p} id={stroke} label={t("figure", { stroke: name, phase: t(`phase.${p}`) })} />
            <h2 className="font-semibold">{t(`phase.${p}`)}</h2>
            <p className="text-sm">{text[p]}</p>
            {p === "contact" && <p className="text-xs text-slate-500">{t("legend")}</p>}
          </li>
        ))}
      </ol>
      <div className="grid gap-3 sm:grid-cols-2">
        <section className="card flex flex-col gap-2">
          <h2 className="font-semibold">{t("mistakes")}</h2>
          <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
            <li>{t(`stroke.${stroke}.mistake1`)}</li>
            <li>{t(`stroke.${stroke}.mistake2`)}</li>
          </ul>
        </section>
        <section className="card flex flex-col gap-2">
          <h2 className="font-semibold">{t("tip")}</h2>
          <p className="text-sm">{t(`stroke.${stroke}.tip`)}</p>
        </section>
      </div>
      {((videos ?? []).length > 0 || admin) && (
        <section className="card flex flex-col gap-3">
          <h2 className="font-semibold">{t("videos")}</h2>
          {(videos ?? []).map((v) => {
            const src = embedUrl(v.provider, v.provider_video_id);
            return src && (
              <div key={v.id} className="flex max-w-xl flex-col gap-1">
                <iframe src={src} title={name} className="aspect-video w-full rounded-lg bg-black" allow="fullscreen; picture-in-picture" allowFullScreen loading="lazy" />
                {admin && (
                  <form action={removeTechniqueVideo} data-confirm className="self-end">
                    <input type="hidden" name="id" value={v.id} />
                    <input type="hidden" name="stroke" value={stroke} />
                    <button className="text-xs text-red-700 hover:underline">{t("remove")}</button>
                  </form>
                )}
              </div>
            );
          })}
          {admin && (
            <form action={addTechniqueVideo} className="flex flex-wrap gap-2">
              <input type="hidden" name="stroke" value={stroke} />
              <input name="url" type="url" required placeholder="https://youtu.be/…" aria-label={t("addVideo")} className="input min-w-56 flex-1" />
              <button className="btn-secondary">{t("add")}</button>
            </form>
          )}
        </section>
      )}
      <p className="text-xs text-slate-500">{t("rightHanded")}</p>
      <nav className="flex justify-between gap-2 text-sm font-semibold text-brand">
        <Link href={`/guide/technique/${previous}`}>← {t(`stroke.${previous}.name`)}</Link>
        <Link href={`/guide/technique/${next}`} className="text-right">{t(`stroke.${next}.name`)} →</Link>
      </nav>
    </div>
  );
}
