"use client";

import { useEffect } from "react";
import { reportError } from "@/lib/report-error";

// Last resort when even the layout fails (no translations available here).
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    if (!error.digest) reportError(error);
  }, [error]);
  return (
    <html lang="nl">
      <body style={{ fontFamily: "system-ui", padding: 24 }}>
        <h1>Er ging iets mis · Une erreur s&apos;est produite · Something went wrong</h1>
        <button onClick={reset}>Opnieuw · Réessayer · Retry</button>
      </body>
    </html>
  );
}
