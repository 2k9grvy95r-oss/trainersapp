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
	/** @var array<string, list<array>> */
	private array $read = [];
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
		$this->see();
		$all = $this->todo();
		$todo = array_slice($all, 0, self::TODO);
		return ['facts' => $this->facts(), 'todo' => $todo, 'count' => count($all), 'soon' => $this->soon(self::LINES - count($todo))];
	}

	/** The parts this user may see; to be called before all else here. @return array<string, array> */
	public function see(): array {
		if ($this->now === '') {
			$this->now = Books::today();
			$this->parts = array_filter(array_column($this->store->parts(), null, 'part'), fn (array $p) => $this->access->level($p) !== 'none');
		}
		return $this->parts;
	}

	/** @return list<array> the data of the records of a part, or nothing when this user may not see it */
	public function data(string $part): array {
		if (!isset($this->parts[$part])) {
			return [];
		}
		return $this->read[$part] ??= array_values(array_map(static fn (array $r) => ['id' => $r['uuid']] + $r['data'], array_filter($this->store->records($part), static fn (array $r) => $r['deleted_at'] === null)));
	}

	public static function euro(int $cents): string {
		return ($cents < 0 ? '-' : '') . '€ ' . number_format(abs($cents) / 100, 2, ',', '.');
	}

	public static function many(int $n, string $one, string $more): string {
		return $n . ' ' . ($n === 1 ? $one : $more);
	}

	public static function join(string $glue, array $texts): string {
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
			$accounts = $this->accounts();
			$count = count($accounts);
			$total = array_sum(array_column($accounts, 1));
			$out[] = ['to' => 'fin_category', 'label' => $count > 1 ? 'Op alle rekeningen' : 'Op de bank', 'big' => self::euro($total), 'small' => $count > 1 ? $count . ' rekeningen' : ''];
		}
		return $out;
	}

	/** The same sums as accountsOf() in js/main.js. @return list<array{string, int}> the name of each account and what is on it in cents */
	public function accounts(): array {
		$signed = static fn (array $e) => ($e['kind'] === 'income' ? 1 : -1) * (int)$e['amount_cents'];
		$set = $this->data('fin_setting')[0] ?? [];
		$sum = ['bank' => (int)($set['opening_bank_cents'] ?? 0), 'cash' => (int)($set['opening_cash_cents'] ?? 0)];
		$name = ['bank' => 'Bank', 'cash' => 'Kas'];
		$cash = !empty($set['opening_cash_cents']);
		foreach ($this->data('fin_entry') as $e) {
			$sum[$e['account']] += $signed($e);
			$cash = $cash || $e['account'] === 'cash';
		}
		$own = [];
		foreach ($this->data('fin_account') as $a) {
			if ($a['journal'] === 'own') {
				$own[$a['id']] = [$a['name'], $a['start_on'], (int)($a['start_cents'] ?? 0)];
				continue;
			}
			$name[$a['journal']] = $a['name'];
			if ($a['journal'] === 'cash') {
				$cash = true;
				$sum['cash'] += empty($a['start_on']) ? 0 : (int)($a['start_cents'] ?? 0);
			}
		}
		foreach ($this->data('fin_move') as $e) {
			if (isset($own[$e['account']]) && $e['entry_date'] >= $own[$e['account']][1]) {
				$own[$e['account']][2] += $signed($e);
			}
		}
		usort($own, static fn (array $a, array $b) => strnatcasecmp($a[0], $b[0]));
		return [[$name['bank'], $sum['bank']], ...($cash ? [[$name['cash'], $sum['cash']]] : []), ...array_map(static fn (array $a) => [$a[0], $a[2]], $own)];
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

	public function day(string $d): string {
		return (int)substr($d, 8, 2) . ' ' . self::MONTHS[(int)substr($d, 5, 2) - 1] . rtrim(' ' . $this->year($d));
	}

	/** Only when the day and the month alone could be misread. */
	public function year(string $d): string {
		return abs((new \DateTimeImmutable($this->now))->diff(new \DateTimeImmutable($d))->days) > 300 ? substr($d, 0, 4) : '';
	}

	/** What is planned, the first one first. @return list<array{date: string, to: string, text: string, small: string}> */
	public function planned(string ...$kinds): array {
		$out = [];
		$now = $this->now;
		$add = static function (string $d, string $to, string $text, string $small) use (&$out, $kinds): void {
			if (in_array(explode('/', $to)[0], $kinds, true)) {
				$out[] = ['date' => $d, 'to' => $to, 'text' => $text, 'small' => $small];
			}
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
		return $out;
	}

	/** The little calendar in front of a line. */
	public function leaf(string $d): array {
		return ['day' => (string)(int)substr($d, 8, 2), 'month' => self::MONTHS[(int)substr($d, 5, 2) - 1], 'year' => $this->year($d)];
	}

	private function soon(int $lines): array {
		$now = $this->now;
		$out = $this->planned('board_meeting', 'volunteer_event', 'club_activity');
		$out = array_map(fn (array $x) => $this->leaf($x['date']) + $x, array_slice($out, 0, $lines));
		// Room left: what the yearly calendar asks for this month and the next.
		foreach (array_slice($this->duty(), 0, $lines - count($out)) as $r) {
			$out[] = ['small' => self::join(', ', ['Jaarkalender', $r['small']])] + $r;
		}
		usort($out, static fn (array $a, array $b) => $a['date'] <=> $b['date']);
		return $out;
	}

	/** What the yearly calendar asks this month and the next. */
	public function duty(): array {
		$month = (int)substr($this->now, 5, 2);
		$first = new \DateTimeImmutable(substr($this->now, 0, 7) . '-01');
		$wait = static fn (array $r) => ((int)$r['month'] - $month + 12) % 12;
		$duty = array_filter($this->data('board_calendar_item'), static fn (array $r) => $wait($r) <= 1);
		usort($duty, static fn (array $a, array $b) => $wait($a) <=> $wait($b));
		return array_map(static fn (array $r) => ['date' => $first->modify('+' . $wait($r) . ' months')->format('Y-m-d'), 'day' => '', 'month' => self::MONTHS[(int)$r['month'] - 1], 'year' => '', 'to' => 'board_calendar_item', 'text' => $r['title'], 'small' => (string)($r['owner'] ?? '')], $duty);
	}
}
