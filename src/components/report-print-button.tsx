"use client";

import { useTransition } from "react";

// "PDF maken": logs the print in the audit log (a bound server action), then opens the
// browser's print dialog (choose "Save as PDF" there).
export function ReportPrintButton({ log, label }: { log: () => Promise<boolean>; label: string }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() =>
        start(async () => {
          await log();
          window.print();
        })
      }
      className="btn-primary print:hidden"
    >
      {label}
    </button>
  );
}
