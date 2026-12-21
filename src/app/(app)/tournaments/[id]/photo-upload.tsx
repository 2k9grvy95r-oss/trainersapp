"use client";

import { useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { createBrowserClient } from "@supabase/ssr";
import { PHOTO_BUCKET, photoPath, photoUrl, shrinkPhoto } from "@/lib/tournament/photo.ts";
import { tournamentAction } from "../actions";

/**
 * Podium photo of a series: made smaller in the browser, uploaded straight to storage (a phone photo is too big
 * for a form), then saved on the series with the form below.
 */
export function PhotoUpload({ url, anonKey, tournamentId, seriesId, current, back }: {
  url: string; anonKey: string; tournamentId: string; seriesId: string; current: string | null; back: string;
}) {
  const t = useTranslations("tournaments");
  const supabase = useMemo(() => createBrowserClient(url, anonKey), [url, anonKey]);
  const form = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const src = photoUrl(url, current);

  const save = (path: string) => {
    const f = form.current!;
    (f.elements.namedItem("path") as HTMLInputElement).value = path;
    f.requestSubmit();
  };

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const blob = await shrinkPhoto(file);
      const next = photoPath(tournamentId, seriesId);
      const { error: err } = await supabase.storage.from(PHOTO_BUCKET).upload(next, blob, { contentType: "image/jpeg" });
      if (err) throw err;
      if (current) await supabase.storage.from(PHOTO_BUCKET).remove([current]);
      save(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  const remove = async () => {
    if (current) await supabase.storage.from(PHOTO_BUCKET).remove([current]);
    save("");
  };

  return (
    <div className="flex flex-col gap-2">
      {/* eslint-disable-next-line @next/next/no-img-element -- photo from the public bucket */}
      {src && <img src={src} alt={t("podiumPhoto")} className="max-h-64 w-full rounded-lg object-contain" />}
      <form ref={form} action={tournamentAction}>
        <input type="hidden" name="tournament_id" value={tournamentId} />
        <input type="hidden" name="back" value={back} />
        <input type="hidden" name="op" value="photo" />
        <input type="hidden" name="series_id" value={seriesId} />
        <input type="hidden" name="path" defaultValue={current ?? ""} />
      </form>
      <div className="flex flex-wrap items-center gap-2">
        <label className={`btn-secondary cursor-pointer ${busy ? "opacity-50" : ""}`}>
          {busy ? t("photoBusy") : current ? t("photoChange") : t("photoAdd")}
          <input type="file" accept="image/*" className="sr-only" disabled={busy} onChange={(ev) => void upload(ev.target.files?.[0])} />
        </label>
        {current && <button type="button" className="btn-secondary" onClick={() => void remove()}>{t("photoRemove")}</button>}
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>
  );
}
