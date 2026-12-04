// Simple line icons (no emoji) for the menu and the top bar.
const P = { fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", viewBox: "0 0 24 24" } as const;

export type IconName = "home" | "trainings" | "exercises" | "groups" | "more" | "chat" | "bell";

export function Icon({ name, className = "h-6 w-6" }: { name: IconName; className?: string }) {
  switch (name) {
    case "home":
      return <svg {...P} className={className} aria-hidden="true"><path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" /></svg>;
    case "trainings":
      return <svg {...P} className={className} aria-hidden="true"><rect x="4" y="4" width="16" height="17" rx="2" /><path d="M8 2v4M16 2v4M4 10h16" /></svg>;
    case "exercises":
      return <svg {...P} className={className} aria-hidden="true"><rect x="3" y="6" width="12" height="15" rx="2" /><path d="M7 3h12a2 2 0 0 1 2 2v13" /></svg>;
    case "groups":
      return <svg {...P} className={className} aria-hidden="true"><circle cx="9" cy="8" r="3.5" /><path d="M2 20c0-3.5 3-6 7-6s7 2.5 7 6M16 4a3.5 3.5 0 0 1 0 7M22 20c0-3-2-5-4-5.6" /></svg>;
    case "more":
      return <svg {...P} className={className} aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16" /></svg>;
    case "chat":
      return <svg {...P} className={className} aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" /></svg>;
    case "bell":
      return <svg {...P} className={className} aria-hidden="true"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0" /></svg>;
  }
}
