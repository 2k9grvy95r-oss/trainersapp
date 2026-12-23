import { centsInput } from "@/lib/money";

// Form fields of a camp or stage, shared by the new-camp form and the camp page.
type Camp = {
  title?: string; details?: string | null; starts_on?: string; ends_on?: string; location?: string | null; price_cents?: number;
  max_participants?: number | null; deadline?: string | null; open_to_club?: boolean; open_to_public?: boolean; iban?: string | null; account_name?: string | null;
};

export function CampFields({ t, c = {}, club = true }: { t: (k: string) => string; c?: Camp; club?: boolean }) {
  return (
    <>
      <label className="flex flex-col gap-1">
        <span className="label">{t("title")}</span>
        <input name="title" required maxLength={150} className="input" defaultValue={c.title} placeholder={t("titlePlaceholder")} />
      </label>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          <span className="label">{t("from")}</span>
          <input type="date" name="starts_on" required className="input" defaultValue={c.starts_on} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="label">{t("to")}</span>
          <input type="date" name="ends_on" className="input" defaultValue={c.ends_on} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="label">{t("location")}</span>
          <input name="location" maxLength={200} className="input" defaultValue={c.location ?? ""} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="label">{t("price")}</span>
          <input name="price" inputMode="decimal" className="input" defaultValue={c.price_cents ? centsInput(c.price_cents) : ""} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="label">{t("max")}</span>
          <input type="number" name="max" min={1} max={1000} className="input" defaultValue={c.max_participants ?? ""} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="label">{t("deadlineLabel")}</span>
          <input type="date" name="deadline" className="input" defaultValue={c.deadline ?? ""} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="label">{t("iban")}</span>
          <input name="iban" maxLength={40} className="input" defaultValue={c.iban ?? ""} placeholder={club ? t("ibanClub") : ""} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="label">{t("accountName")}</span>
          <input name="account_name" maxLength={120} className="input" defaultValue={c.account_name ?? ""} />
        </label>
      </div>
      <label className="flex flex-col gap-1">
        <span className="label">{t("details")}</span>
        <textarea name="details" rows={4} maxLength={5000} className="input" defaultValue={c.details ?? ""} />
      </label>
      {club && (
        <label className="flex items-center gap-2">
          <input type="checkbox" name="open_to_club" value="1" defaultChecked={c.open_to_club} />
          {t("openToClub")}
        </label>
      )}
      <label className="flex items-center gap-2">
        <input type="checkbox" name="open_to_public" value="1" defaultChecked={c.open_to_public} />
        {t("openToPublic")}
      </label>
    </>
  );
}
