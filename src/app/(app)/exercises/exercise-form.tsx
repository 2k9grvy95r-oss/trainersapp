import { getTranslations } from "next-intl/server";
import { TacticBoard } from "@/components/tactic-board";
import { ATTACK_DEFENSE, CARD_TYPES } from "@/lib/exercises";
import type { BoardData } from "@/lib/board";

export type ExerciseValues = {
  id?: string;
  title: string | null;
  card_type: string;
  attack_defense: string | null;
  level: number | null;
  duration_min: number | null;
  instruction: string | null;
  ball_paths_text: string | null;
  remarks: string | null;
  board: BoardData | null;
};

// One form for a new exercise and for changing an own one: the text fields of a card
// plus the drawing, made on the same board as the tactic board.
export async function ExerciseForm({
  action,
  values,
  isAdmin,
}: {
  action: (formData: FormData) => Promise<void>;
  values?: ExerciseValues;
  isAdmin?: boolean;
}) {
  const t = await getTranslations("exerciseForm");
  const te = await getTranslations("enums");
  const label = "flex flex-col gap-1 text-sm font-medium";
  return (
    <form action={action} className="flex flex-col gap-3">
      {values?.id && <input type="hidden" name="id" value={values.id} />}
      <label className={label}>
        {t("title")}
        <input name="title" required maxLength={120} defaultValue={values?.title ?? ""} placeholder={t("titlePlaceholder")} className="input" />
      </label>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <label className={label}>
          {t("cardType")}
          <select name="card_type" defaultValue={values?.card_type ?? "custom"} className="input">
            {CARD_TYPES.map((c) => (
              <option key={c} value={c}>{te(`cardType.${c}`)}</option>
            ))}
          </select>
        </label>
        <label className={label}>
          {t("attackDefense")}
          <select name="attack_defense" defaultValue={values?.attack_defense ?? ""} className="input">
            <option value="">–</option>
            {ATTACK_DEFENSE.map((a) => (
              <option key={a} value={a}>{te(`attackDefense.${a}`)}</option>
            ))}
          </select>
        </label>
        <label className={label}>
          {t("level")}
          <select name="level" defaultValue={values?.level ?? ""} className="input">
            <option value="">–</option>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>{n}</option>
            ))}
          </select>
        </label>
        <label className={label}>
          {t("duration")}
          <input name="duration_min" type="number" min={1} max={240} defaultValue={values?.duration_min ?? ""} className="input" />
        </label>
      </div>
      <div className="flex flex-col gap-1">
        <span className="text-sm font-medium">{t("drawing")}</span>
        <p className="text-xs text-slate-500">{t("drawingHelp")}</p>
        <TacticBoard name="board" initial={values?.board} defaultPanels={3} />
      </div>
      <label className={label}>
        {t("ballPaths")}
        <textarea name="ball_paths_text" rows={4} defaultValue={values?.ball_paths_text ?? ""} placeholder={t("ballPathsPlaceholder")} className="input" />
      </label>
      <label className={label}>
        {t("instruction")}
        <textarea name="instruction" rows={3} defaultValue={values?.instruction ?? ""} className="input" />
      </label>
      <label className={label}>
        {t("remarks")}
        <textarea name="remarks" rows={2} defaultValue={values?.remarks ?? ""} className="input" />
      </label>
      {isAdmin && !values?.id && (
        <div className="card flex flex-col gap-2 bg-slate-50 p-3">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="shared" /> {t("shared")}
          </label>
          <label className={label}>
            {t("number")}
            <input name="number" type="number" min={1} className="input w-32" />
          </label>
        </div>
      )}
      {!isAdmin && !values?.id && <p className="text-xs text-slate-500">{t("privateHelp")}</p>}
      <button className="btn-primary self-start">{t("save")}</button>
    </form>
  );
}
