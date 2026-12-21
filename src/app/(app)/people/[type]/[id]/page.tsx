import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/supabase/server";
import { Flash } from "@/components/flash";
import { Icon } from "@/components/icons";
import { HAT_STYLE, PLACE_TYPES, ROLE_TASKS, taskGroups, type PlaceType } from "@/lib/hats";
import { saveTasks } from "../../actions";

type Person = { user_id: string | null; name: string; email: string | null; tasks: string[]; waiting: boolean };
type PlaceTask = { task: string; can_edit: boolean };
type Member = { user_id: string; first_name: string; last_name: string };

// "Mensen en taken": everybody with a task in a club, province, wing or the federation in one
// list. "Wijzig" shows all tasks per hat as ticks; one save gives and takes them.
export default async function PeoplePage({ params, searchParams }: PageProps<"/people/[type]/[id]">) {
  const { type: rawType, id } = await params;
  if (!(PLACE_TYPES as readonly string[]).includes(rawType)) notFound();
  const type = rawType as PlaceType;
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const t = await getTranslations("people");
  const th = await getTranslations("hats");
  const tr = await getTranslations("roles");
  const tf = await getTranslations("clubFunctions");
  const { supabase } = await requireUser();

  const [{ data: place }, { data: peopleData, error }, { data: tasksData }] = await Promise.all([
    supabase.from(type).select("name").eq("id", id).maybeSingle(),
    supabase.rpc("place_people", { p_type: type, p_id: id }),
    supabase.rpc("place_tasks", { p_type: type, p_id: id }),
  ]);
  if (!place || error) notFound();
  const people = (peopleData ?? []) as Person[];
  const editable = new Set(((tasksData ?? []) as PlaceTask[]).filter((x) => x.can_edit).map((x) => x.task));

  const path = `/people/${type}/${id}`;
  const groups = taskGroups(type)
    .map((g) => ({ ...g, tasks: g.tasks.filter((x) => (tasksData ?? []).some((y: PlaceTask) => y.task === x)) }))
    .filter((g) => g.tasks.length > 0);
  const label = (task: string) => (ROLE_TASKS.has(task) ? tr(task) : tf(task));
  const keyOf = (p: Person) => p.user_id ?? p.email ?? "";
  const editing = people.find((p) => keyOf(p) === one(sp.edit)) ?? null;
  const adding = !editing && one(sp.add) === "1";
  const q = one(sp.q).trim().toLowerCase();
  const shown = q ? people.filter((p) => `${p.name} ${p.email} ${p.tasks.map(label).join(" ")}`.toLowerCase().includes(q)) : people;

  // Members of the club with an account can be picked by name instead of by e-mail address.
  let members: Member[] = [];
  if (adding && type === "club") {
    const { data } = await supabase.from("player").select("user_id, first_name, last_name").eq("club_id", id).eq("active", true)
      .not("user_id", "is", null).order("last_name").order("first_name");
    const known = new Set(people.map((p) => p.user_id));
    members = ((data ?? []) as Member[]).filter((m) => !known.has(m.user_id));
  }

  const form = (person: Person | null) => (
    <form action={saveTasks} className="card flex flex-col gap-4">
      <input type="hidden" name="type" value={type} />
      <input type="hidden" name="id" value={id} />
      {person ? (
        <>
          <input type="hidden" name="user_id" value={person.user_id ?? ""} />
          {!person.user_id && <input type="hidden" name="email" value={person.email ?? ""} />}
          <div>
            <h2 className="text-lg">{t("whatDoes", { name: person.name })}</h2>
            <p className="text-sm text-slate-600">{person.waiting ? t("waitingHelp") : t("tickHelp")}</p>
          </div>
        </>
      ) : (
        <>
          <input type="hidden" name="adding" value="1" />
          <h2 className="text-lg">{t("add")}</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-sm font-semibold">
              {t("email")}
              <input name="email" type="email" className="input" />
              <span className="text-xs font-normal text-slate-500">{t("emailHelp")}</span>
            </label>
            {members.length > 0 && (
              <label className="flex flex-col gap-1 text-sm font-semibold">
                {t("orMember")}
                <select name="user_id" className="input" defaultValue="">
                  <option value="">{t("chooseMember")}</option>
                  {members.map((m) => (
                    <option key={m.user_id} value={m.user_id}>{m.last_name} {m.first_name}</option>
                  ))}
                </select>
              </label>
            )}
          </div>
        </>
      )}
      {groups.map((g) => (
        <fieldset key={g.hat} className="flex flex-col gap-1.5">
          <legend className={`mb-1.5 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-bold ${HAT_STYLE[g.hat].soft}`}>
            <Icon name={HAT_STYLE[g.hat].icon} className="h-4 w-4" />
            {th(g.hat)}
          </legend>
          <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2 lg:grid-cols-3">
            {g.tasks.map((task) => (
              <label key={task} className={`flex items-start gap-2.5 rounded-xl py-2 text-sm ${editable.has(task) ? "" : "opacity-50"}`}>
                <input
                  type="checkbox"
                  name="task"
                  value={task}
                  defaultChecked={person?.tasks.includes(task)}
                  disabled={!editable.has(task)}
                  className="mt-0.5 h-5 w-5 shrink-0 accent-brand"
                />
                <span>
                  <span className="font-semibold">{label(task)}</span>
                  <span className="block text-xs text-slate-500">{t(`help.${task}`)}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      <div className="flex flex-wrap gap-2">
        <button className="btn-primary">{t("save")}</button>
        <Link href={path} className="btn-secondary">{t("cancel")}</Link>
      </div>
    </form>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="page-title">{t("title")}</h1>
          <p className="page-sub">{place.name}</p>
        </div>
        {!editing && !adding && (
          <Link href={`${path}?add=1`} className="btn-primary">+ {t("add")}</Link>
        )}
      </div>
      {(editing || adding) && (
        <Link href={path} className="self-start text-sm font-semibold text-brand hover:underline">← {t("all")}</Link>
      )}
      <Flash msg={sp.msg} />
      {editing && form(editing)}
      {adding && form(null)}

      {!editing && !adding && (
        <>
          <p className="text-sm text-slate-600">{t("intro")}</p>
          {people.length > 8 && (
            <form className="flex gap-2">
              <input name="q" defaultValue={one(sp.q)} placeholder={t("search")} aria-label={t("search")} className="input flex-1" />
              <button className="btn-secondary">{t("searchButton")}</button>
            </form>
          )}
          <ul className="card flex flex-col divide-y divide-slate-100 py-1">
            {shown.map((p) => (
              <li key={keyOf(p)} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 lg:flex-nowrap">
                <div className="min-w-0 flex-1 lg:w-64 lg:flex-none">
                  <div className="truncate font-bold">{p.name}</div>
                  {p.name !== p.email && <div className="truncate text-xs text-slate-500">{p.email}</div>}
                  {p.waiting && <div className="text-xs font-semibold text-amber-700">{t("waiting")}</div>}
                </div>
                <Link href={`${path}?edit=${encodeURIComponent(keyOf(p))}`} aria-label={t("editName", { name: p.name })}
                  className="btn-secondary px-3 py-1.5 text-sm lg:order-last">
                  {t("edit")}
                </Link>
                <div className="flex w-full flex-wrap gap-1.5 lg:w-auto lg:flex-1">
                  {groups.flatMap((g) => g.tasks.filter((x) => p.tasks.includes(x)).map((x) => (
                    <span key={x} className={`rounded-full px-2.5 py-1 text-xs font-semibold ${HAT_STYLE[g.hat].soft}`}>{label(x)}</span>
                  )))}
                </div>
              </li>
            ))}
            {!shown.length && <li className="py-3 text-sm text-slate-600">{t("none")}</li>}
          </ul>
        </>
      )}
    </div>
  );
}
