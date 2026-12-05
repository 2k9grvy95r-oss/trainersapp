// Simple line icons (no emoji) for the menu and the top bar.
const P = { fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", viewBox: "0 0 24 24" } as const;

export type IconName =
  | "home" | "trainings" | "exercises" | "groups" | "more" | "chat" | "bell"
  | "trophy" | "user" | "club" | "map" | "gear" | "chart" | "shield" | "star" | "qr" | "video" | "print"
  | "play" | "copy" | "alert" | "lock" | "globe" | "mail" | "eye" | "target" | "list" | "tag" | "sync" | "book" | "plus" | "board";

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
    case "trophy":
      return <svg {...P} className={className} aria-hidden="true"><path d="M7 4h10v5a5 5 0 0 1-10 0zM7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4M12 14v4M8 21h8" /></svg>;
    case "user":
      return <svg {...P} className={className} aria-hidden="true"><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></svg>;
    case "club":
      return <svg {...P} className={className} aria-hidden="true"><path d="M3 21V9l9-5 9 5v12M9 21v-6h6v6" /></svg>;
    case "map":
      return <svg {...P} className={className} aria-hidden="true"><path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2zM9 4v14M15 6v14" /></svg>;
    case "gear":
      return <svg {...P} className={className} aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1" /></svg>;
    case "chart":
      return <svg {...P} className={className} aria-hidden="true"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></svg>;
    case "shield":
      return <svg {...P} className={className} aria-hidden="true"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" /></svg>;
    case "star":
      return <svg {...P} className={className} aria-hidden="true"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2-5.5-2.9-5.5 2.9 1-6.2L3 9.6l6.2-.9z" /></svg>;
    case "qr":
      return <svg {...P} className={className} aria-hidden="true"><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /><path d="M14 14h3v3M21 14v7h-4M17 21v-2" /></svg>;
    case "video":
      return <svg {...P} className={className} aria-hidden="true"><rect x="3" y="6" width="13" height="12" rx="2" /><path d="m16 10 5-3v10l-5-3" /></svg>;
    case "print":
      return <svg {...P} className={className} aria-hidden="true"><path d="M7 9V3h10v6" /><rect x="3" y="9" width="18" height="8" rx="2" /><path d="M7 14h10v7H7z" /></svg>;
    case "play":
      return <svg {...P} className={className} aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="m10 8 6 4-6 4z" /></svg>;
    case "copy":
      return <svg {...P} className={className} aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" /></svg>;
    case "alert":
      return <svg {...P} className={className} aria-hidden="true"><path d="M12 3l10 18H2zM12 10v5M12 18v.5" /></svg>;
    case "lock":
      return <svg {...P} className={className} aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>;
    case "globe":
      return <svg {...P} className={className} aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" /></svg>;
    case "mail":
      return <svg {...P} className={className} aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></svg>;
    case "eye":
      return <svg {...P} className={className} aria-hidden="true"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>;
    case "target":
      return <svg {...P} className={className} aria-hidden="true"><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5" /><circle cx="12" cy="12" r="1" /></svg>;
    case "list":
      return <svg {...P} className={className} aria-hidden="true"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" /></svg>;
    case "tag":
      return <svg {...P} className={className} aria-hidden="true"><path d="M3 12V3h9l9 9-9 9z" /><circle cx="7.5" cy="7.5" r="1.5" /></svg>;
    case "sync":
      return <svg {...P} className={className} aria-hidden="true"><path d="M4 12a8 8 0 0 1 14-5l2 2M20 12a8 8 0 0 1-14 5l-2-2M20 4v5h-5M4 20v-5h5" /></svg>;
    case "book":
      return <svg {...P} className={className} aria-hidden="true"><path d="M4 4h7a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H4zM20 4h-4a3 3 0 0 0-3 3M20 4v14h-6" /></svg>;
    case "plus":
      return <svg {...P} className={className} aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>;
    case "board":
      return <svg {...P} className={className} aria-hidden="true"><rect x="6" y="2.5" width="12" height="19" rx="1" /><path d="M3.5 12h17M9 17l5-8M14 9h-2.8M14 9v2.8" /></svg>;
    case "bell":
      return <svg {...P} className={className} aria-hidden="true"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0" /></svg>;
  }
}
