import Link from "next/link";
import { RULES, type RuleKey } from "@/lib/rules";

/** "C.22.1.1": opens the rule behind a warning, with the link to the regulations. `label` is for a book without article numbers. */
export function RuleLink({ rule, label = "§" }: { rule: RuleKey | null; label?: string }) {
  const r = RULES.find((x) => x.key === rule);
  if (!r) return null;
  return (
    <Link href={`/rules#${rule}`} className="whitespace-nowrap font-semibold underline decoration-dotted underline-offset-2">
      {["national", "regional", "internal"].includes(r.book) ? r.article.split(" – ")[0] : label}
    </Link>
  );
}
