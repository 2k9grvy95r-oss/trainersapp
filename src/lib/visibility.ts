// Who may see a rating or remark besides the trainers: the player and/or the parents.
// Since 2026-12-04 forms send "note_kind" (external = player and parents, internal =
// trainers and TD only). Older forms (offline copies) may still send the ticks with "vis";
// forms without either keep the default: both.
export function readVisibility(formData: FormData) {
  const kind = formData.get("note_kind");
  if (kind === "internal") return { show_player: false, show_parents: false };
  if (kind === "external") return { show_player: true, show_parents: true };
  if (formData.get("vis") === null) return { show_player: true, show_parents: true };
  return { show_player: formData.get("show_player") === "on", show_parents: formData.get("show_parents") === "on" };
}
