import { getTranslations } from "next-intl/server";

// Ticks under a rating form: trainers always see it; the trainer chooses player and/or parents.
export async function VisibilityTicks({ player = true, parents = true }: { player?: boolean; parents?: boolean }) {
  const t = await getTranslations("visibility");
  return (
    <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
      <input type="hidden" name="vis" value="1" />
      <legend className="sr-only">{t("label")}</legend>
      <span aria-hidden="true">{t("label")}</span>
      <span>✓ {t("trainers")}</span>
      <label className="flex items-center gap-1">
        <input type="checkbox" name="show_player" defaultChecked={player} /> {t("player")}
      </label>
      <label className="flex items-center gap-1">
        <input type="checkbox" name="show_parents" defaultChecked={parents} /> {t("parents")}
      </label>
    </fieldset>
  );
}
