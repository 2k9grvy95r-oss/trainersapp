// Shown at once after a tap while the next page loads (loading.tsx in each route),
// so a phone on weak signal in the sports hall never looks frozen.
export function PageLoading() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" role="status">
      <div className="h-1 overflow-hidden rounded-full bg-slate-200">
        <div className="h-full w-1/3 animate-[page-loading_1s_ease-in-out_infinite] rounded-full bg-brand" />
      </div>
      <div className="h-7 w-2/3 animate-pulse rounded-lg bg-slate-200" />
      <div className="card flex flex-col gap-3">
        <div className="h-4 w-full animate-pulse rounded bg-slate-200" />
        <div className="h-4 w-5/6 animate-pulse rounded bg-slate-200" />
        <div className="h-4 w-2/3 animate-pulse rounded bg-slate-200" />
      </div>
      <div className="card flex flex-col gap-3">
        <div className="h-4 w-full animate-pulse rounded bg-slate-200" />
        <div className="h-4 w-1/2 animate-pulse rounded bg-slate-200" />
      </div>
    </div>
  );
}
