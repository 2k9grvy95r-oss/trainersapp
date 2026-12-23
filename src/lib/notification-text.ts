// Text and link of a notification, shared by the notifications page and the
// delivery by push and e-mail (/api/notify).

export type Note = {
  id: string;
  kind: string;
  payload: Record<string, string | number | null>;
  read_at?: string | null;
  created_at: string;
};

export const NOTE_KINDS = [
  "absence",
  "selected",
  "training_cancelled",
  "training_planned",
  "chat_message",
  "erasure_requested",
  "consent_requested",
  "consent_expiring",
  "app_error",
  "join_request",
  "join_approved",
  "test",
  "club_manager_request",
  "club_manager_approved",
  "club_manager_rejected",
  "monthly_report",
  "availability",
  "match_focus",
  "live_result",
  "live_set",
  "volunteer_call",
  "volunteer_reminder",
  "lineup_published",
  "lineup_declined",
  "expense_claim",
  "board_meeting",
  "weekdigest",
  "member_application",
  "club_mailing",
  "camp_invite",
  "survey",
  "fee_reminder",
  "training_rsvp",
  "ride",
  "board_action",
  "camp_spot",
  "camp_place",
  "apparel_open",
  "certificate_expiring",
  "certificate_renew",
  "tournament_call",
  "tournament_umpire",
  "rules_review",
  "federation_date",
  "trial_booked",
  "camp_guest",
  "club_news",
  "ladder_challenge",
  "ladder_result",
] as const;

// Kinds someone can switch on or off on the Meer page (others always follow the default).
export const PREF_KINDS = [
  "absence",
  "chat_message",
  "training_planned",
  "training_cancelled",
  "selected",
  "consent_requested",
  "join_request",
  "monthly_report",
  "availability",
  "match_focus",
  "live_result",
  "live_set",
  "volunteer_call",
  "volunteer_reminder",
  "lineup_published",
  "lineup_declined",
  "expense_claim",
  "board_meeting",
  "weekdigest",
  "member_application",
  "club_mailing",
  "camp_invite",
  "survey",
  "fee_reminder",
  "training_rsvp",
  "ride",
  "board_action",
  "camp_spot",
  "camp_place",
  "apparel_open",
  "certificate_expiring",
  "certificate_renew",
  "tournament_call",
  "tournament_umpire",
  "rules_review",
  "federation_date",
  "trial_booked",
  "camp_guest",
  "club_news",
  "ladder_challenge",
  "ladder_result",
] as const;

// Same rule as public.default_email in the database.
export const DEFAULT_EMAIL = new Set([
  "rules_review",
  "federation_date",
  "trial_booked",
  "camp_guest",
  "ladder_challenge",
  "consent_requested",
  "consent_expiring",
  "join_request",
  "join_approved",
  "erasure_requested",
  "selected",
  "training_cancelled",
  "training_planned",
  "app_error",
  "club_manager_request",
  "club_manager_approved",
  "club_manager_rejected",
  "monthly_report",
  "volunteer_call",
  "volunteer_reminder",
  "lineup_published",
  "board_meeting",
  "expense_claim",
  "weekdigest",
  "member_application",
  "club_mailing",
  "camp_invite",
  "survey",
  "fee_reminder",
  "training_rsvp",
  "ride",
  "board_action",
  "camp_spot",
  "camp_place",
  "apparel_open",
  "certificate_expiring",
  "certificate_renew",
]);

export function noteTarget(n: Pick<Note, "kind" | "payload">) {
  const p = n.payload;
  switch (n.kind) {
    case "absence":
      return `/players/${p.player_id}#absences`;
    case "selected":
      return `/matches/${p.event_id}`;
    case "training_cancelled":
    case "training_planned":
      return "/trainings";
    case "chat_message":
      return `/chat/${p.channel_id}`;
    case "join_request":
      return `/groups/${p.group_id}#requests`;
    case "join_approved":
    case "test":
      return "/";
    case "club_manager_request":
      return "/club-requests";
    case "club_manager_approved":
      return `/clubs/${p.club_id}`;
    case "club_manager_rejected":
      return "/club-request";
    case "app_error":
      return "/admin#errors";
    case "erasure_requested":
      return `/clubs/${p.club_id}`;
    case "monthly_report":
      return String(p.path ?? "/");
    case "availability":
      return `/matches/${p.event_id}#availability`;
    case "match_focus":
      return `/players/${p.player_id}#analysis`;
    case "live_result":
    case "live_set":
      return `/live/${p.event_id}`;
    case "volunteer_call":
    case "volunteer_reminder":
      return `/volunteer/${p.event_id}`;
    case "lineup_published":
      return "/club/lineups";
    case "lineup_declined":
      return `/club/${p.club_id}/interclub?tab=week&from=${p.date}`;
    case "expense_claim":
      return `/org/${p.org_type}/${p.org_id}/finance?tab=claims`;
    case "member_application":
      return `/club/${p.club_id}/applications`;
    case "club_mailing":
      return `/club/mail/${p.mailing_id}`;
    case "camp_invite":
      return `/camps#c${p.camp_id}`;
    case "camp_spot":
      return `/camps/${p.camp_id}`;
    case "camp_place":
      return `/camps#c${p.camp_id}`;
    case "apparel_open":
      return `/club/${p.club_id}/apparel`;
    case "certificate_expiring":
      return `/club/${p.club_id}/certificates`;
    case "certificate_renew":
      return "/club";
    case "training_rsvp":
      return "/agenda";
    case "ride":
      return String(p.path ?? "/agenda");
    case "fee_reminder":
      return "/club/fees";
    case "survey":
      return `/survey/${p.survey_id}`;
    case "rules_review":
      return "/rules?edit=1";
    case "tournament_umpire":
      return p.match_id ? `/umpire/${p.match_id}` : `/t/${p.token}`;
    case "tournament_call":
      return `/t/${p.token}`;
    case "weekdigest":
      return `/club/${p.club_id}/digest?from=${p.from}`;
    case "trial_booked":
      return `/trainings/${p.training_id}`;
    case "camp_guest":
      return `/camps/${p.camp_id}`;
    case "club_news":
      return `/club/${p.club_id}/news#${p.news_id}`;
    case "ladder_challenge":
    case "ladder_result":
      return `/club/${p.club_id}/ladder`;
    case "federation_date":
      return `/org/club/${p.org_id}/board?tab=${p.key === "season_start" ? "duties" : "calendar"}`;
    case "board_action":
      return `/org/${p.org_type}/${p.org_id}/board?tab=actions`;
    case "board_meeting":
      return `/org/${p.org_type}/${p.org_id}/board/${p.meeting_id}`;
    default:
      return "/privacy";
  }
}

type T = (key: string, values?: Record<string, string | number>) => string;

export function noteText(t: T, date: (v: unknown) => string, n: Pick<Note, "kind" | "payload">) {
  const p = n.payload;
  if (!(NOTE_KINDS as readonly string[]).includes(n.kind)) return n.kind;
  return t(`kind.${n.kind}`, {
    player: String(p.player ?? ""),
    from: date(p.from),
    to: date(p.to),
    event: String(p.event ?? ""),
    date: date(p.date),
    time: String(p.time ?? ""),
    group: String(p.group ?? ""),
    club: String(p.club ?? ""),
    requester: String(p.requester ?? ""),
    author: String(p.author ?? ""),
    channel: String(p.channel ?? ""),
    preview: String(p.preview ?? ""),
    days: Number(p.days_left ?? 0),
    path: String(p.path ?? "/"),
    message: String(p.message ?? ""),
    amount: String(p.amount ?? ""),
    reference: String(p.reference ?? ""),
    call: String(p.call ?? "call"),
    task: String(p.note ?? ""),
    what: n.kind === "federation_date" ? t(`fed.${p.key}`) : "",
    status: String(p.status ?? ""),
    scope: String(p.scope ?? ""),
    region: String(p.region ?? ""),
    attended: Number(p.attended ?? 0),
    total: Number(p.total ?? 0),
    stars: p.stars == null ? "–" : String(p.stars),
    won: Number(p.won ?? 0),
    played: Number(p.played ?? 0),
    trainings: Number(p.trainings ?? 0),
    pct: p.pct == null ? "–" : String(p.pct),
    clubs: Number(p.clubs ?? 0),
    players: Number(p.players ?? 0),
    note: String(p.note ?? ""),
    opponent: String(p.opponent ?? ""),
    score: String(p.score ?? ""),
    set: Number(p.set ?? 0),
    setScore: String(p.set_score ?? ""),
    series: String(p.series ?? ""),
    number: Number(p.number ?? 0),
    table: Number(p.table ?? 0),
    points: String(p.strokes ?? "")
      .split(",")
      .filter(Boolean)
      .map((s) => t(`stroke.${s}`))
      .join(", "),
  });
}
