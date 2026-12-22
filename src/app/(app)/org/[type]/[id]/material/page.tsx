import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { centsInput } from "@/lib/money";
import { Flash } from "@/components/flash";
import { TabBack } from "@/components/tiles";
import { isOrgType } from "@/lib/club";
import { deleteMaterial, saveMaterial } from "../../../money-actions";

type Item = {
  id: string; name: string; category: string | null; quantity: number; location: string | null; bought_on: string | null;
  value_cents: number | null; condition: string; note: string | null;
};
const CONDITIONS = ["new", "good", "worn", "broken"] as const;

// Materiaallijst (as in Ledenbeheer): tables, nets, robots, balls... with where they are and their
// state. Kept by the board and the club's "materiaal" function.
export default async function MaterialPage({ params, searchParams }: PageProps<"/org/[type]/[id]/material">) {
  const { type, id } = await params;
  const sp = await searchParams;
  if (!isOrgType(type)) notFound();
  const path = `/org/${type}/${id}/material`;
  const t = await getTranslations("money");
  const format = await getFormatter();
  const { supabase } = await requireUser();

  const [{ data: name }, { data: may }, { data: itemsData }] = await Promise.all([
    supabase.rpc("org_name", { p_type: type, p_org: id }),
    supabase.rpc("can_manage_material", { p_type: type, p_org: id }),
    supabase.from("material").select("id, name, category, quantity, location, bought_on, value_cents, condition, note").eq("org_type", type).eq("org_id", id).order("category").order("name"),
  ]);
  if (!name || !may) notFound();
  const items = (itemsData ?? []) as Item[];
  const eur = (c: number) => format.number(c / 100, { style: "currency", currency: "EUR" });
  const value = items.reduce((a, i) => a + (i.value_cents ?? 0) * Math.max(1, i.quantity), 0);
  const categories = [...new Set(items.map((i) => i.category ?? ""))];
  const back = <input type="hidden" name="back" value={path} />;

  const form = (i?: Item) => (
    <form key={i?.id ?? "new"} action={saveMaterial} className="flex flex-col gap-2">
      <input type="hidden" name="org_type" value={type} />
      <input type="hidden" name="org_id" value={id} />
      {i && <input type="hidden" name="id" value={i.id} />}
      {back}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <input name="name" required className="input py-1 sm:col-span-2" defaultValue={i?.name ?? ""} placeholder={t("itemName")} aria-label={t("itemName")} />
        <input name="quantity" type="number" min={0} className="input py-1" defaultValue={i?.quantity ?? 1} aria-label={t("quantity")} />
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <input name="category" list="material-categories" className="input py-1" defaultValue={i?.category ?? ""} placeholder={t("itemCategory")} aria-label={t("itemCategory")} />
        <input name="location" className="input py-1" defaultValue={i?.location ?? ""} placeholder={t("itemLocation")} aria-label={t("itemLocation")} />
        <select name="condition" className="input py-1" defaultValue={i?.condition ?? "good"} aria-label={t("condition")}>
          {CONDITIONS.map((c) => <option key={c} value={c}>{t(`cond_${c}`)}</option>)}
        </select>
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <input name="bought_on" type="date" className="input py-1" defaultValue={i?.bought_on ?? ""} aria-label={t("boughtOn")} />
        <input name="value" inputMode="decimal" className="input py-1" defaultValue={centsInput(i?.value_cents)} placeholder={t("valueEach")} aria-label={t("valueEach")} />
      </div>
      <input name="note" className="input py-1" defaultValue={i?.note ?? ""} placeholder={t("note")} aria-label={t("note")} />
      <button className={i ? "btn-secondary self-start" : "btn-primary self-start"}>{i ? t("save") : t("add")}</button>
    </form>
  );

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">{t("material")}</h1>
        <p className="page-sub">{name as string} · {t("materialValue", { value: eur(value), count: items.length })}</p>
      </div>
      <TabBack href={`/org/${type}/${id}/finance`} label={t("finance")} tab={null} />
      <Flash msg={sp.msg} />
      <datalist id="material-categories">
        {["Tafels", "Netten", "Robots", "Ballen", "Afbakening", "Scheidsrechterstafels", "Kledij", "Bar", ...categories].filter((v, k, a) => v && a.indexOf(v) === k).map((c) => <option key={c} value={c} />)}
      </datalist>

      {categories.map((c) => (
        <section key={c || "-"} className="flex flex-col gap-2">
          <h2 className="section-title">{c || t("noCategory")}</h2>
          {items.filter((i) => (i.category ?? "") === c).map((i) => (
            <details key={i.id} className="card text-sm">
              <summary className="flex cursor-pointer items-baseline justify-between gap-2">
                <span className="font-medium">{i.quantity}× {i.name}</span>
                <span className={`text-xs ${i.condition === "broken" ? "text-red-700" : i.condition === "worn" ? "text-amber-700" : "text-slate-500"}`}>
                  {t(`cond_${i.condition}`)}{i.location ? ` · ${i.location}` : ""}
                </span>
              </summary>
              <div className="mt-2 flex flex-col gap-2">
                {form(i)}
                <form action={deleteMaterial} data-confirm className="self-end">
                  <input type="hidden" name="id" value={i.id} />
                  {back}
                  <button className="text-xs text-red-700 hover:underline">{t("delete")}</button>
                </form>
              </div>
            </details>
          ))}
        </section>
      ))}

      <section className="card flex flex-col gap-2 text-sm">
        <h2 className="section-title">{t("newItem")}</h2>
        {form()}
      </section>
    </div>
  );
}
