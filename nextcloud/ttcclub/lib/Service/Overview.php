<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

/** What the widget on the dashboard shows: the start page of this app in short, only from the parts this user may see. */
class Overview {
	private const MONTHS = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
	/** A panel of the dashboard has room for this many lines: at most so many to do, and the rest for what comes soon. */
	private const LINES = 5;
	private const TODO = 2;

	/** @var array<string, array> the parts this user may see, also those that belong to another */
	private array $parts = [];
	private string $now = '';

	public function __construct(private Store $store, private Access $access) {
	}

	/** Is there anything here for this user? */
	public function any(): bool {
		foreach ($this->store->parts() as $p) {
			if ($this->access->level($p) !== 'none') {
				return true;
			}
		}
		return false;
	}

	/** @return array{facts: list<array>, todo: list<array>, count: int, soon: list<array>} */
	public function get(): array {
		$this->now = (new \DateTimeImmutable('now', new \DateTimeZone('Europe/Brussels')))->format('Y-m-d');
		$this->parts = array_filter(array_column($this->store->parts(), null, 'part'), fn (array $p) => $this->access->level($p) !== 'none');
		$all = $this->todo();
		$todo = array_slice($all, 0, self::TODO);
		return ['facts' => $this->facts(), 'todo' => $todo, 'count' => count($all), 'soon' => $this->soon(self::LINES - count($todo))];
	}

	/** @return list<array> the data of the records of a part, or nothing when this user may not see it */
	private function data(string $part): array {
		if (!isset($this->parts[$part])) {
			return [];
		}
		return array_values(array_map(static fn (array $r) => ['id' => $r['uuid']] + $r['data'], array_filter($this->store->records($part), static fn (array $r) => $r['deleted_at'] === null)));
	}

	private static function euro(int $cents): string {
		return ($cents < 0 ? '-' : '') . '€ ' . number_format(abs($cents) / 100, 2, ',', '.');
	}

	private static function many(int $n, string $one, string $more): string {
		return $n . ' ' . ($n === 1 ? $one : $more);
	}

	private static function join(string $glue, array $texts): string {
		return implode($glue, array_filter($texts, static fn ($t) => $t !== null && $t !== ''));
	}

	private function facts(): array {
		$out = [];
		if (isset($this->parts['player'])) {
			$active = array_filter($this->data('player'), static fn (array $r) => !empty($r['active']));
			$young = (new \DateTimeImmutable($this->now))->modify('-18 years')->format('Y-m-d');
			$out[] = ['to' => 'player', 'label' => 'Actieve leden', 'big' => (string)count($active),
				'small' => count(array_filter($active, static fn (array $r) => ($r['birth_date'] ?? '') > $young)) . ' jonger dan 18'];
		}
		if (isset($this->parts['fin_entry'])) {
			[$total, $count] = $this->money();
			$out[] = ['to' => 'fin_category', 'label' => $count > 1 ? 'Op alle rekeningen' : 'Op de bank', 'big' => self::euro($total), 'small' => $count > 1 ? $count . ' rekeningen' : ''];
		}
		return $out;
	}

	/** The same sum as accountsOf() in js/main.js. @return array{int, int} the total in cents and the number of accounts */
	private function money(): array {
		$signed = static fn (array $e) => ($e['kind'] === 'income' ? 1 : -1) * (int)$e['amount_cents'];
		$set = $this->data('fin_setting')[0] ?? [];
		$total = (int)($set['opening_bank_cents'] ?? 0) + (int)($set['opening_cash_cents'] ?? 0);
		$cash = !empty($set['opening_cash_cents']);
		foreach ($this->data('fin_entry') as $e) {
			$total += $signed($e);
			$cash = $cash || $e['account'] === 'cash';
		}
		$own = [];
		foreach ($this->data('fin_account') as $a) {
			if ($a['journal'] === 'own') {
				$own[$a['id']] = $a['start_on'];
				$total += (int)($a['start_cents'] ?? 0);
			} elseif ($a['journal'] === 'cash') {
				$cash = true;
				$total += empty($a['start_on']) ? 0 : (int)($a['start_cents'] ?? 0);
			}
		}
		foreach ($this->data('fin_move') as $e) {
			if (isset($own[$e['account']]) && $e['entry_date'] >= $own[$e['account']]) {
				$total += $signed($e);
			}
		}
		return [$total, 1 + (int)$cash + count($own)];
	}

	private function todo(): array {
		$out = [];
		foreach ($this->parts as $p) {
			$n = $this->access->level($p) === 'write' ? count($this->store->issues($p['part'])) : 0;
			if ($n > 0) {
				$out[] = ['to' => $p['parent'] ?? $p['part'], 'text' => $p['label'] . ': ' . self::many($n, 'punt', 'punten') . ' met aandacht nodig'];
			}
		}
		$lines = count(array_filter($this->data('bank_line'), static fn (array $l) => $l['status'] === 'open'));
		if ($lines > 0) {
			$out[] = ['to' => 'fin_category', 'text' => self::many($lines, 'bankverrichting te boeken', 'bankverrichtingen te boeken')];
		}
		$claims = count(array_filter($this->data('expense_claim'), static fn (array $c) => in_array($c['status'], ['submitted', 'approved'], true)));
		if ($claims > 0) {
			$out[] = ['to' => 'fin_category', 'text' => self::many($claims, 'onkostennota te betalen', 'onkostennota’s te betalen')];
		}
		$actions = array_filter($this->data('board_action'), static fn (array $a) => $a['status'] !== 'done');
		usort($actions, static fn (array $a, array $b) => [$a['due_date'] ?? '9999', $a['title']] <=> [$b['due_date'] ?? '9999', $b['title']]);
		foreach ($actions as $a) {
			$due = $a['due_date'] ?? null;
			$out[] = ['to' => 'board_action', 'text' => $a['title'], 'late' => $due !== null && $due < $this->now,
				'small' => self::join(', ', [$a['owner'] ?? null, $due === null ? null : 'tegen ' . $this->day($due)])];
		}
		return $out;
	}

	private function day(string $d): string {
		return (int)substr($d, 8, 2) . ' ' . self::MONTHS[(int)substr($d, 5, 2) - 1] . rtrim(' ' . $this->year($d));
	}

	/** Only when the day and the month alone could be misread. */
	private function year(string $d): string {
		return abs((new \DateTimeImmutable($this->now))->diff(new \DateTimeImmutable($d))->days) > 300 ? substr($d, 0, 4) : '';
	}

	private function soon(int $lines): array {
		$out = [];
		$now = $this->now;
		$add = static function (string $d, string $to, string $text, string $small) use (&$out): void {
			$out[] = ['date' => $d, 'to' => $to, 'text' => $text, 'small' => $small];
		};
		foreach ($this->data('board_meeting') as $m) {
			if ($m['meeting_date'] >= $now) {
				$add($m['meeting_date'], 'board_meeting/' . $m['id'], $m['title'], self::join(', ', [$m['start_time'] ?? null, $m['location'] ?? null]));
			}
		}
		$signups = [];
		foreach ($this->data('volunteer_signup') as $s) {
			$key = $s['slot'] . '/' . $s['task'];
			$signups[$key] = ($signups[$key] ?? 0) + 1;
		}
		$needs = $this->data('volunteer_need');
		foreach ($this->data('volunteer_event') as $e) {
			if (!empty($e['template']) || ($e['ends_on'] ?? $e['starts_on']) < $now) {
				continue;
			}
			$needed = $filled = 0;
			foreach ($needs as $n) {
				if ($n['event'] === $e['id']) {
					$needed += $n['needed'];
					$filled += min($n['needed'], $signups[$n['slot'] . '/' . $n['task']] ?? 0);
				}
			}
			$add($e['starts_on'], 'volunteer_event/' . $e['id'], $e['title'], $needed > 0 ? "$filled van $needed helpers" : 'Evenement');
		}
		foreach ($this->data('club_activity') as $a) {
			$d = $a['starts_on'];
			$end = $a['ends_on'] ?? null;
			$step = (int)($a['every_weeks'] ?? 0) * 7;
			if ($step > 0 && $d < $now) {
				$from = new \DateTimeImmutable($d);
				$d = $from->modify('+' . (int)ceil($from->diff(new \DateTimeImmutable($now))->days / $step) * $step . ' days')->format('Y-m-d');
			}
			if ($step > 0 ? $end === null || $d <= $end : $d >= $now || ($end !== null && $end >= $now)) {
				$add($d, 'club_activity', $a['title'], self::join(', ', [self::join('–', [$a['start_time'] ?? null, $a['end_time'] ?? null]), $a['location'] ?? null]));
			}
		}
		usort($out, static fn (array $a, array $b) => $a['date'] <=> $b['date']);
		$out = array_map(fn (array $x) => ['day' => (string)(int)substr($x['date'], 8, 2), 'month' => self::MONTHS[(int)substr($x['date'], 5, 2) - 1], 'year' => $this->year($x['date'])] + $x, array_slice($out, 0, $lines));
		// Room left: what the yearly calendar asks for this month and the next.
		$month = (int)substr($now, 5, 2);
		$wait = static fn (array $r) => ((int)$r['month'] - $month + 12) % 12;
		$duty = array_filter($this->data('board_calendar_item'), static fn (array $r) => $wait($r) <= 1);
		usort($duty, static fn (array $a, array $b) => $wait($a) <=> $wait($b));
		foreach (array_slice($duty, 0, $lines - count($out)) as $r) {
			$first = new \DateTimeImmutable(substr($now, 0, 7) . '-01');
			$out[] = ['date' => $first->modify('+' . $wait($r) . ' months')->format('Y-m-d'), 'day' => '', 'month' => self::MONTHS[(int)$r['month'] - 1], 'year' => '', 'to' => 'board_calendar_item', 'text' => $r['title'], 'small' => self::join(', ', ['Jaarkalender', $r['owner'] ?? null])];
		}
		usort($out, static fn (array $a, array $b) => $a['date'] <=> $b['date']);
		return $out;
	}
}
