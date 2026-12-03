"use client";

// "Iedereen 3 sterren": fills every empty star row in the same form with the default,
// after which the trainer only taps the exceptions.
export function FillStars({ label, stars = 3, prefix }: { label: string; stars?: number; prefix?: string }) {
  return (
    <button
      type="button"
      className="btn-secondary self-start text-sm"
      onClick={(e) => {
        const form = e.currentTarget.closest("form");
        if (!form) return;
        const names = new Set(
          Array.from(form.querySelectorAll<HTMLInputElement>('input[type="radio"]'))
            .map((i) => i.name)
            .filter((n) => !prefix || n.startsWith(prefix)),
        );
        for (const name of names) {
          const checked = form.querySelector<HTMLInputElement>(`input[type="radio"][name="${name}"]:checked`);
          if (checked && checked.value) continue;
          const target = form.querySelector<HTMLInputElement>(`input[type="radio"][name="${name}"][value="${stars}"]`);
          if (target) target.checked = true;
        }
      }}
    >
      {label}
    </button>
  );
}
