import { getTranslations } from "next-intl/server";
import { closePoll, createPoll, votePoll } from "@/app/(app)/together-actions";

export type Poll = {
  id: string; question: string; options: string[]; multiple: boolean; closed: boolean; own: boolean;
  counts: number[]; voters: number; mine: number[];
};

// A poll inside the chat: tap an answer (one, or several and save); everybody sees the counts.
export async function ChatPoll({ poll, channelId }: { poll: Poll; channelId: string }) {
  const t = await getTranslations("together");
  const hidden = (
    <>
      <input type="hidden" name="poll_id" value={poll.id} />
      <input type="hidden" name="back" value={`/chat/${channelId}`} />
    </>
  );
  const line = (o: string, i: number) => {
    const n = poll.counts[i] ?? 0;
    return (
      <span className="relative block overflow-hidden rounded-lg bg-slate-100 px-2 py-1.5 text-left">
        <span className="absolute inset-y-0 left-0 bg-teal-200" style={{ width: `${poll.voters ? (100 * n) / poll.voters : 0}%` }} />
        <span className="relative flex justify-between gap-3">
          <span>{poll.mine.includes(i + 1) ? "✓ " : ""}{o}</span>
          <span className="font-semibold">{n}</span>
        </span>
      </span>
    );
  };
  return (
    <div id={`p${poll.id}`} className="flex w-64 max-w-full flex-col gap-2 text-sm text-slate-900">
      <div className="font-semibold">📊 {poll.question}</div>
      {poll.closed ? (
        poll.options.map((o, i) => <div key={i}>{line(o, i)}</div>)
      ) : poll.multiple ? (
        <form action={votePoll} className="flex flex-col gap-1.5">
          {hidden}
          {poll.options.map((o, i) => (
            <label key={i} className="flex items-center gap-2">
              <input type="checkbox" name="option" value={i + 1} defaultChecked={poll.mine.includes(i + 1)} />
              <span className="flex-1">{line(o, i)}</span>
            </label>
          ))}
          <button className="btn-secondary self-start">{t("vote")}</button>
        </form>
      ) : (
        <form action={votePoll} className="flex flex-col gap-1.5">
          {hidden}
          {poll.options.map((o, i) => (
            <button key={i} name="option" value={i + 1} aria-pressed={poll.mine.includes(i + 1)} className="w-full">{line(o, i)}</button>
          ))}
        </form>
      )}
      <div className="flex items-center justify-between text-xs text-slate-500">
        <span>{t("voters", { n: poll.voters })}{poll.closed ? ` · ${t("closed")}` : ""}</span>
        {poll.own && !poll.closed && (
          <form action={closePoll}>
            {hidden}
            <button className="text-brand underline">{t("closePoll")}</button>
          </form>
        )}
      </div>
    </div>
  );
}

export async function NewPoll({ channelId }: { channelId: string }) {
  const t = await getTranslations("together");
  return (
    <details className="card text-sm">
      <summary className="cursor-pointer font-semibold">📊 {t("newPoll")}</summary>
      <form action={createPoll} className="mt-2 flex flex-col gap-2">
        <input type="hidden" name="channel_id" value={channelId} />
        <input name="question" required maxLength={300} className="input" placeholder={t("question")} aria-label={t("question")} />
        <textarea name="options" required rows={4} className="input" placeholder={t("optionsExample")} aria-label={t("options")} />
        <span className="text-xs text-slate-500">{t("optionsHelp")}</span>
        <label className="flex items-center gap-2"><input type="checkbox" name="multiple" value="1" /> {t("multiple")}</label>
        <button className="btn-primary self-start">{t("placePoll")}</button>
      </form>
    </details>
  );
}
