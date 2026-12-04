// Video links on an exercise: YouTube or Vimeo, played in the card (no storage needed).

export type VideoRef = { provider: "youtube" | "vimeo"; id: string };

export function parseVideoUrl(input: string): VideoRef | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\.|^m\./, "");
  if (host === "youtu.be") {
    const id = url.pathname.slice(1).split("/")[0];
    return /^[\w-]{11}$/.test(id) ? { provider: "youtube", id } : null;
  }
  if (host === "youtube.com" || host === "youtube-nocookie.com") {
    const id = url.searchParams.get("v") ?? url.pathname.match(/^\/(?:embed|shorts|live)\/([\w-]{11})/)?.[1] ?? "";
    return /^[\w-]{11}$/.test(id) ? { provider: "youtube", id } : null;
  }
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const id = url.pathname.match(/(\d{6,})/)?.[1];
    return id ? { provider: "vimeo", id } : null;
  }
  return null;
}

export function embedUrl(provider: string, id: string) {
  if (provider === "youtube") return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}`;
  if (provider === "vimeo") return `https://player.vimeo.com/video/${encodeURIComponent(id)}?dnt=1`;
  return null;
}
