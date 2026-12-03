// Tap 1 to 5 stars; works without JavaScript (radio buttons). "×" clears the score.
// Stars up to the chosen one light up: in the DOM they come from 5 down to 1 and the row is
// shown reversed, so "the checked one and all after it" are the visible stars on the left.
export function StarInput({ name, value, label, small }: { name: string; value?: number | null; label?: string; small?: boolean }) {
  return (
    <span
      role="radiogroup"
      aria-label={label ?? name}
      className={`inline-flex flex-row-reverse items-center ${small ? "text-lg" : "text-2xl"} leading-none text-slate-300 [&>label:has(:checked)]:text-amber-500 [&>label:has(:checked)~label]:text-amber-500 [&>label:hover]:text-amber-400! [&>label:hover~label]:text-amber-400!`}
    >
      {[5, 4, 3, 2, 1].map((n) => (
        <label key={n} className="cursor-pointer px-0.5" title={`${n}`}>
          <input type="radio" name={name} value={n} defaultChecked={value === n} className="sr-only" aria-label={`${n}`} />★
        </label>
      ))}
      <label className="cursor-pointer px-1 text-sm text-slate-400!" title="–">
        <input type="radio" name={name} value="" defaultChecked={!value} className="sr-only" aria-label="–" />×
      </label>
    </span>
  );
}
