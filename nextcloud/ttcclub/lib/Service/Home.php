<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

/**
 * What the start page of Club needs, and no more: with years of bookings and trainings the whole parts are far too much for it.
 * In the shape of the parts themselves, for drawStart() in js/main.js. Overview::data() gives only what this user may see.
 */
class Home {
	public function __construct(private Overview $see, private Store $store, private Access $access, private Sport $sport, private Join $join) {
	}

	/** @param list<array> $all @param ?list<string> $names the fields that are asked for; null = all */
	private static function rows(array $all, ?array $names = null): array {
		$only = $names === null ? null : array_flip($names);
		return ['records' => array_values(array_map(static fn (array $r) => ['id' => $r['id'], 'data' => $only === null ? array_diff_key($r, ['id' => 1, 'source' => 1]) : array_intersect_key($r, $only)], $all))];
	}

	/** Bookings added up per key: one line for income and one for expenses. */
	private static function sums(array $all, callable $key): array {
		$out = [];
		foreach ($all as $e) {
			$k = $key($e);
			if ($k !== null) {
				$out["$k/{$e['kind']}"] ??= ['id' => "$k/{$e['kind']}", 'account' => $e['account'], 'kind' => $e['kind'], 'entry_date' => $e['entry_date'], 'amount_cents' => 0];
				$out["$k/{$e['kind']}"]['amount_cents'] += (int)$e['amount_cents'];
			}
		}
		return self::rows(array_values($out));
	}

	public function get(): array {
		$see = $this->see->see();
		$now = Books::today();
		$day = static fn (int $n): string => (new \DateTimeImmutable($now))->modify("$n days")->format('Y-m-d');
		$data = $this->see->data(...);
		$out = [];
		$add = function (string $part, array $own, array $children = []) use (&$out, $see): void {
			if (!isset($see[$part])) {
				return;
			}
			$issues = [];
			foreach ($this->access->level($see[$part]) === 'write' ? [$see[$part], ...$this->store->childParts($part)] : [] as $p) {
				$issues = [...$issues, ...$this->store->issues($p['part'])];
			}
			$out[$part] = $own + ['issues' => $issues, 'children' => (object)array_intersect_key($children, $see)];
		};
		$of = static fn (array $list, string $name): array => array_flip(array_column($list, $name));

		$year = (int)substr($now, 0, 4) - ((int)substr($now, 5, 2) >= 7 ? 0 : 1);
		$plans = array_filter($data('fee_plan'), static fn (array $p) => $p['season'] === $year . '-' . ($year + 1));
		$these = $of($plans, 'id');
		$add('player', self::rows($data('player'), ['active', 'birth_date']), ['fee_plan' => self::rows($plans, ['season', 'name']),
			'member_fee' => self::rows(array_filter($data('member_fee'), static fn (array $f) => isset($these[$f['plan'] ?? ''])), ['player', 'plan', 'state', 'amount_cents', 'paid_cents'])]);

		// A booking on an own account from before its first day does not count.
		$starts = array_column(array_filter($data('fin_account'), static fn (array $a) => $a['journal'] === 'own'), 'start_on', 'id');
		$wait = static fn (array $c): bool => in_array($c['status'], ['submitted', 'approved'], true);
		$add('fin_category', ['records' => []], ['fin_entry' => self::sums($data('fin_entry'), static fn (array $e) => $e['account']),
			'fin_move' => self::sums($data('fin_move'), static fn (array $e) => isset($starts[$e['account']]) && $e['entry_date'] >= $starts[$e['account']] ? $e['account'] : null),
			'fin_setting' => self::rows($data('fin_setting')), 'fin_account' => self::rows($data('fin_account'), ['name', 'journal', 'bank', 'start_on', 'start_cents']),
			'bank_line' => self::rows(array_filter($data('bank_line'), static fn (array $l) => $l['status'] === 'open'), ['status']),
			'expense_claim' => self::rows(array_filter($data('expense_claim'), $wait), ['status']), 'expense_note' => self::rows(array_filter($data('expense_note'), $wait), ['status'])]);

		$add('applicant', self::rows(array_filter($data('applicant'), static fn (array $a) => $a['status'] === 'new'), ['status', 'first_name', 'last_name']) + ['form' => $this->join->get()]);
		$add('board_action', self::rows(array_filter($data('board_action'), static fn (array $a) => $a['status'] !== 'done'), ['status', 'title', 'owner', 'due_date']));
		$add('board_meeting', self::rows(array_filter($data('board_meeting'), static fn (array $m) => $m['meeting_date'] >= $now), ['meeting_date', 'title', 'start_time', 'location']));
		$add('club_activity', self::rows(array_filter($data('club_activity'), static fn (array $a) => !empty($a['every_weeks']) || ($a['ends_on'] ?? $a['starts_on']) >= $now), ['title', 'starts_on', 'ends_on', 'every_weeks', 'start_time', 'end_time', 'location']));
		$add('board_calendar_item', self::rows($data('board_calendar_item'), ['title', 'month', 'owner']));

		$events = array_filter($data('volunteer_event'), static fn (array $e) => empty($e['template']) && ($e['ends_on'] ?? $e['starts_on']) >= $now);
		$these = $of($events, 'id');
		$in = static fn (string $part, array $names): array => self::rows(array_filter($data($part), static fn (array $r) => isset($these[$r['event'] ?? ''])), $names);
		$add('volunteer_event', self::rows($events, ['title', 'starts_on', 'ends_on', 'template']), ['volunteer_need' => $in('volunteer_need', ['event', 'slot', 'task', 'needed']), 'volunteer_signup' => $in('volunteer_signup', ['event', 'slot', 'task'])]);

		// A week back for who still has to fill in who was there, and a week ahead.
		$near = static fn (array $r): bool => $r['date'] >= $day(-7) && $r['date'] <= $day(7);
		$trainings = array_filter($data('training'), $near);
		$these = $of($trainings, 'id');
		$add('training_group', self::rows($data('training_group'), ['name']), ['training' => self::rows($trainings, ['group', 'date', 'start_time', 'end_time', 'location', 'cancelled']),
			'training_presence' => self::rows(array_filter($data('training_presence'), static fn (array $r) => isset($these[$r['training']]) && !empty($r['status'])), ['training', 'status'])]);

		$season = $this->sport->season();
		$teams = $of(array_filter($data('ic_team'), static fn (array $t) => $t['season'] === $season), 'id');
		$add('ic_team', ['records' => []], ['ic_match' => self::rows(array_filter($data('ic_match'), static fn (array $m) => $near($m) && $m['date'] >= $now && isset($teams[$m['team']])), ['date', 'home_team', 'away_team', 'start_time', 'published'])]);
		return $out;
	}
}
