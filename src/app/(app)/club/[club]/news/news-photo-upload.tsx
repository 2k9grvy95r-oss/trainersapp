"use client";

import { useMemo, useRef, useState } from "react";
import { createBrowserClient } from "@supabase/ssr";
import { CLUB_PHOTOS, clubPhotoPath } from "@/lib/club-photo";
import { shrinkPhoto } from "@/lib/tournament/photo.ts";
import { addNewsPhoto } from "../../open-actions";

/** Makes a photo smaller in the browser, puts it in the private store and adds it to the news item (still hidden). */
export function NewsPhotoUpload({ url, anonKey, club, newsId, back, texts }: {
  url: string; anonKey: string; club: string; newsId: string; back: string; texts: { add: string; busy: string; failed: string };
}) {
  const supabase = useMemo(() => createBrowserClient(url, anonKey), [url, anonKey]);
  const form = useRef<HTMLFormElement>(null);
  const [state, setState] = useState<"" | "busy" | "failed">("");
  const upload = async (file: File | undefined) => {
    if (!file) return;
    setState("busy");
    try {
      const path = clubPhotoPath(club);
      const { error } = await supabase.storage.from(CLUB_PHOTOS).upload(path, await shrinkPhoto(file), { contentType: "image/jpeg" });
      if (error) throw error;
      (form.current!.elements.namedItem("path") as HTMLInputElement).value = path;
      form.current!.requestSubmit();
    } catch {
      setState("failed");
    }
  };
  return (
    <form ref={form} action={addNewsPhoto} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="news_id" value={newsId} />
      <input type="hidden" name="back" value={back} />
      <input type="hidden" name="path" defaultValue="" />
      <label className={`btn-secondary cursor-pointer ${state === "busy" ? "opacity-50" : ""}`}>
        {state === "busy" ? texts.busy : texts.add}
        <input type="file" accept="image/*" className="sr-only" disabled={state === "busy"} onChange={(e) => void upload(e.target.files?.[0])} />
      </label>
      {state === "failed" && <span role="alert" className="text-sm text-red-700">{texts.failed}</span>}
    </form>
  );
}
