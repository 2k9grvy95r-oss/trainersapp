// Who may see a rating or remark besides the trainers: the player and/or the parents.
// Forms send "vis" with the ticks; forms without it (older offline copies) keep the default: both.
export function readVisibility(formData: FormData) {
  if (formData.get("vis") === null) return { show_player: true, show_parents: true };
  return { show_player: formData.get("show_player") === "on", show_parents: formData.get("show_parents") === "on" };
}
