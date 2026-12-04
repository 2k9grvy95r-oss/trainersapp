"use client";

import { Children, useRef, useState, type ReactNode } from "react";

// Cards side by side: swipe left/right on a phone (scroll snap), dots below to jump.
export function Swipe({ children, labels }: { children: ReactNode; labels: string[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const items = Children.toArray(children);
  const onScroll = () => {
    const el = ref.current;
    if (el) setActive(Math.round(el.scrollLeft / el.clientWidth));
  };
  const go = (i: number) => ref.current?.scrollTo({ left: i * ref.current.clientWidth, behavior: "smooth" });
  return (
    <div className="flex flex-col gap-2">
      <div
        ref={ref}
        onScroll={onScroll}
        className="-mx-1 flex snap-x snap-mandatory overflow-x-auto scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {items.map((child, i) => (
          <div key={i} className="w-full shrink-0 snap-center px-1">
            {child}
          </div>
        ))}
      </div>
      {items.length > 1 && (
        <div className="flex justify-center gap-2" role="tablist">
          {items.map((_, i) => (
            <button
              key={i}
              type="button"
              role="tab"
              aria-selected={i === active}
              aria-label={labels[i]}
              onClick={() => go(i)}
              className={`h-2 rounded-full transition-all ${i === active ? "w-6 bg-slate-900" : "w-2 bg-slate-300"}`}
            />
          ))}
        </div>
      )}
    </div>
  );
}
