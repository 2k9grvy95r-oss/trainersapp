"use client";

import { useEffect, useState } from "react";

/** Image that opens full screen when tapped; tap again, the ✕ or Escape closes it. */
export function ZoomImage({ src, alt, className, closeLabel, hint }: {
  src: string;
  alt: string;
  className?: string;
  closeLabel: string;
  hint: string;
}) {
  const [open, setOpen] = useState(false);
  // A wide drawing on an upright phone is shown turned a quarter, so it fills the screen.
  const [rotate, setRotate] = useState(false);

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
      <button type="button" onClick={() => { setRotate(false); setOpen(true); }} className={`relative block cursor-zoom-in ${className ?? ""}`} aria-label={hint}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={alt} className="w-full" />
        <span aria-hidden className="absolute right-2 bottom-2 rounded-full bg-slate-900/60 px-2 py-0.5 text-xs text-white">⤢</span>
      </button>
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={alt}
          onClick={() => setOpen(false)}
          className="fixed inset-0 z-[100] flex items-center justify-center bg-white p-2"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={src}
            alt={alt}
            onLoad={(e) => {
              const img = e.currentTarget;
              setRotate(img.naturalWidth > img.naturalHeight * 1.2 && window.innerHeight > window.innerWidth * 1.2);
            }}
            className="object-contain"
            style={
              rotate
                ? { width: "calc(100dvh - 24px)", height: "calc(100vw - 16px)", maxWidth: "none", transform: "rotate(90deg)" }
                : { maxWidth: "100%", maxHeight: "100%" }
            }
          />
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label={closeLabel}
            className="absolute top-3 right-3 flex h-11 w-11 items-center justify-center rounded-full bg-slate-900/80 text-xl text-white"
          >
            ✕
          </button>
        </div>
      )}
    </>
  );
}
