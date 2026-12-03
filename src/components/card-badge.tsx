import { CARD_COLORS } from "@/lib/exercises";

export function CardBadge({ type, label }: { type: string; label: string }) {
  return (
    <span className={`inline-flex min-w-12 justify-center rounded-md px-2 py-1 text-sm font-bold ${CARD_COLORS[type] ?? ""}`}>
      {label}
    </span>
  );
}
