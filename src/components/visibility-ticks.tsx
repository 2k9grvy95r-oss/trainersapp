import { getTranslations } from "next-intl/server";

// Under a rating form: an internal note, for trainers and technical directors only
// (kept in staff_note, never shown to the player or the parents).
export async function InternalNoteField({ name = "note_internal", value }: { name?: string; value?: string | null }) {
  const t = await getTranslations("evaluate");
  return (
    <label className="flex flex-col gap-1 text-sm font-medium">
      <span>
        🔒 {t("noteInternal")} <span className="font-normal text-slate-500">· {t("noteInternalHelp")}</span>
      </span>
      <textarea name={name} rows={2} defaultValue={value ?? ""} className="input text-sm" />
    </label>
  );
}

// For a loose remark (e.g. a work point of a match): external (player and parents) or
// internal (trainers and TD only). Replaces the former "who sees this?" ticks.
export async function NoteKindChoice({ internal = false }: { internal?: boolean }) {
  const t = await getTranslations("visibility");
  return (
    <fieldset className="flex flex-col gap-1 text-sm">
      <legend className="mb-1 font-medium">{t("kind")}</legend>
      <label className="flex items-center gap-2">
        <input type="radio" name="note_kind" value="external" defaultChecked={!internal} /> {t("external")}
      </label>
      <label className="flex items-center gap-2">
        <input type="radio" name="note_kind" value="internal" defaultChecked={internal} /> 🔒 {t("internal")}
      </label>
    </fieldset>
  );
}
