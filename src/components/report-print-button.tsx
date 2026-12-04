"use client";

import { useTransition } from "react";
import { logReportPrint } from "@/app/(app)/players/[id]/report/actions";

// "PDF maken": logs the print in the audit log, then opens the browser's print dialog
// (choose "Save as PDF" there).
export function ReportPrintButton({ playerId, label }: { playerId: string; label: string }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() =>
        start(async () => {
          await logReportPrint(playerId);
          window.print();
        })
      }
      className="btn-primary print:hidden"
    >
      {label}
    </button>
  );
}
