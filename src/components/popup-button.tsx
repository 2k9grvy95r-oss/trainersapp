"use client";

import { useEffect, useState, type ReactNode } from "react";

/** A small button that opens its content in a full-screen layer; ✕ or Escape closes it. */
export function PopupButton({ label, title, closeLabel, className, children }: {
  label: ReactNode;
  title: string;
  closeLabel: string;
  className?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [open]);

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className}>
        {label}
      </button>
      {open && (
        <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-[100] flex flex-col bg-slate-950 p-3">
          <div className="flex items-center justify-between gap-2 pb-3 text-white">
            <h2 className="font-semibold">{title}</h2>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label={closeLabel}
              className="flex h-11 w-11 items-center justify-center rounded-full bg-white/15 text-xl"
            >
              ✕
            </button>
          </div>
          <div className="flex flex-1 flex-col justify-center-safe gap-4 overflow-y-auto">{children}</div>
        </div>
      )}
    </>
  );
}
