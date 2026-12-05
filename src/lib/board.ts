import { z } from "zod";

// A drawing on one or more tables seen from above, in the style of the exercise cards:
// player A below the net, B above it, numbered arrows for the ball paths.
// Coordinates are in SVG units: each table panel is PANEL_W wide and PANEL_H high.
export const PANEL_W = 200;
export const PANEL_H = 300;
export const TABLE = { x: 45, y: 62, w: 110, h: 176 }; // inside a panel
export const NET_Y = TABLE.y + TABLE.h / 2;
export const MAX_PANELS = 5;

export const COLORS = ["#111827", "#dc2626", "#2563eb", "#16a34a"] as const;
export const SYMBOLS = ["ball", "playerA", "playerB", "topspin", "backspin", "sidespin", "target", "cross"] as const;
export type Symbol = (typeof SYMBOLS)[number];

const point = z.tuple([z.number(), z.number()]);
const color = z.enum(COLORS);

export const boardItem = z.discriminatedUnion("t", [
  // Straight arrow (ball path), numbered in drawing order like on the cards.
  z.object({ t: z.literal("arrow"), a: point, b: point, c: color, n: z.number().int().min(0).max(99) }),
  // Dashed arrow: where a player moves to (footwork).
  z.object({ t: z.literal("move"), a: point, b: point, c: color }),
  // Free line with an arrow head: a curved ball path.
  z.object({ t: z.literal("free"), p: z.array(point).min(2).max(400), c: color }),
  z.object({ t: z.literal("sym"), k: z.enum(SYMBOLS), x: z.number(), y: z.number(), c: color }),
  z.object({ t: z.literal("text"), x: z.number(), y: z.number(), s: z.string().min(1).max(40), c: color }),
]);
export type BoardItem = z.infer<typeof boardItem>;

export const boardData = z.object({
  v: z.literal(1),
  panels: z.number().int().min(1).max(MAX_PANELS),
  items: z.array(boardItem).max(300),
});
export type BoardData = z.infer<typeof boardData>;

export function emptyBoard(panels = 1): BoardData {
  return { v: 1, panels, items: [] };
}

// Parses stored or posted JSON; anything invalid becomes null.
export function parseBoard(raw: unknown): BoardData | null {
  try {
    const value = typeof raw === "string" ? JSON.parse(raw) : raw;
    const parsed = boardData.safeParse(value);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function isEmptyBoard(b: BoardData | null) {
  return !b || b.items.length === 0;
}
