import { getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { bookYear, isOrgType } from "@/lib/club";
import { booksUrl } from "@/lib/books";
import { loadEntries } from "@/lib/fin-entries";
import { todayBrussels } from "@/lib/volunteer";
import { excelResponse, writeXlsx, type Cell } from "@/lib/xlsx";

// The journal of one book year as an Excel file, for the treasurer or the auditors.
export async function GET(request: Request, { params }: RouteContext<"/org/[type]/[id]/finance/export">) {
  const { type, id } = await params;
  const notFound = () => new Response("Not found", { status: 404 });
  if (!isOrgType(type) || !/^[0-9a-f-]{36}$/.test(id)) return notFound();
  const supabase = await createClient();
  if (await booksUrl(supabase, type, id)) return notFound();
  const { data: setting } = await supabase.from("fin_setting").select("year_start_month").eq("org_type", type).eq("org_id", id).maybeSingle();
  const year = Number(new URL(request.url).searchParams.get("year")) || bookYear(todayBrussels(), setting?.year_start_month ?? 7);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return notFound();
  // Only the board gets the overview, so only the board gets the file.
  const { data: overview } = await supabase.rpc("fin_overview", { p_type: type, p_org: id, p_year: year });
  if (!overview) return notFound();

  const t = await getTranslations("finance");
  const entries = await loadEntries(supabase, type, id, overview.from, overview.to);
  const rows: Cell[][] = [
    [t("date"), t("description"), t("category"), t("event"), t("account"), t("income"), t("expense"), t("document")],
    ...entries.map((e): Cell[] => [
      e.entry_date, e.description, e.category?.name ?? "", e.event?.title ?? "", t(e.account === "cash" ? "cash" : "bank"),
      e.kind === "income" ? { cents: e.amount_cents } : "", e.kind === "expense" ? { cents: e.amount_cents } : "", e.document_url ?? "",
    ]),
  ];
  const sum = (kind: string) => entries.filter((e) => e.kind === kind).reduce((s, e) => s + e.amount_cents, 0);
  rows.push(["", t("total"), "", "", "", { cents: sum("income") }, { cents: sum("expense") }, ""]);
  return excelResponse(writeXlsx(rows, [12, 45, 24, 24, 10, 14, 14, 40], t("journal")), `${t("journal").toLowerCase()}-${year}.xlsx`);
}
