"use client";

import { useActionState } from "react";
import { createLinkKey, type KeyState } from "../../link-actions";

type Labels = { label: string; create: string; once: string; error: string };

export function KeyForm({ club, labels }: { club: string; labels: Labels }) {
  const [state, action, busy] = useActionState<KeyState, FormData>(createLinkKey, {});
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="club_id" value={club} />
      <div className="flex gap-2">
        <input name="label" className="input py-1" defaultValue="Nextcloud" maxLength={80} aria-label={labels.label} />
        <button className="btn-primary shrink-0" disabled={busy}>{labels.create}</button>
      </div>
      {state.error && <p role="alert" className="text-red-700">{labels.error}</p>}
      {state.key && (
        <div role="status" className="rounded-lg bg-emerald-50 p-3 text-emerald-900">
          <p>{labels.once}</p>
          <code className="mt-1 block break-all text-xs font-semibold select-all">{state.key}</code>
        </div>
      )}
    </form>
  );
}
