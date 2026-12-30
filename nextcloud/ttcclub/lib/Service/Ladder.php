<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

/** The ladder: challenge someone a few places higher. Who wins from below takes that place, and everyone in between goes one down. */
class Ladder {
	public function __construct(private Kit $kit, private Store $store) {
	}

	/** @return array<string, list<array>> the players of every ladder, first place first */
	private function rows(): array {
		$out = [];
		foreach ($this->kit->live('ladder_player') as $r) {
			$out[$r['data']['ladder']][] = $r;
		}
		foreach ($out as &$list) {
			usort($list, static fn (array $a, array $b) => [$a['data']['place'], $a['uuid']] <=> [$b['data']['place'], $b['uuid']]);
		}
		return $out;
	}

	/** @return array<string, list<array>> the challenges of every ladder that still have to be played */
	private function open(): array {
		$out = [];
		foreach ($this->kit->live('ladder_match') as $r) {
			if (empty($r['data']['played_on'])) {
				$out[$r['data']['ladder']][] = $r;
			}
		}
		return $out;
	}

	private static function busy(array $open, string $row): bool {
		return array_filter($open, static fn (array $m) => in_array($row, [$m['data']['a'], $m['data']['b']], true)) !== [];
	}

	/** @param list<array> $rows @return list<string> whom this one may challenge now */
	private static function can(array $ladder, array $rows, array $open, string $me): array {
		$at = array_search($me, array_column($rows, 'uuid'), true);
		if ($at === false || empty($ladder['active']) || !empty($rows[$at]['data']['paused']) || self::busy($open, $me)) {
			return [];
		}
		$above = array_slice($rows, max(0, $at - $ladder['reach']), min($at, $ladder['reach']));
		return array_values(array_map(static fn (array $r) => $r['uuid'], array_filter($above, static fn (array $r) => empty($r['data']['paused']) && !self::busy($open, $r['uuid']))));
	}

	/** @param list<string> $ids the members this visitor sees */
	public function mine(array $ids): array {
		$rows = $this->rows();
		$open = $this->open();
		$done = [];
		foreach ($this->kit->live('ladder_match') as $m) {
			if (!empty($m['data']['played_on'])) {
				$done[$m['data']['ladder']][] = $m;
			}
		}
		$out = [];
		foreach ($this->kit->live('ladder') as $l) {
			$list = $rows[$l['uuid']] ?? [];
			$mine = array_values(array_filter($list, static fn (array $r) => in_array($r['data']['player'], $ids, true)));
			if (empty($l['data']['active']) || ($list === [] && empty($l['data']['join']))) {
				continue;
			}
			$at = array_flip(array_column($list, 'uuid'));
			$who = fn (string $row): string => isset($at[$row]) ? $this->kit->name($list[$at[$row]]['data']['player']) : 'Vroegere speler';
			$own = array_column($mine, 'uuid');
			$match = static fn (array $m): array => ['id' => $m['uuid'], 'a' => $who($m['data']['a']), 'b' => $who($m['data']['b']), 'until' => $m['data']['until'], 'played_on' => $m['data']['played_on'] ?? null, 'sa' => $m['data']['sa'] ?? null, 'sb' => $m['data']['sb'] ?? null, 'mine' => array_intersect($own, [$m['data']['a'], $m['data']['b']]) !== []];
			$last = $done[$l['uuid']] ?? [];
			usort($last, static fn (array $a, array $b) => [$b['data']['played_on'], $b['changed_at']] <=> [$a['data']['played_on'], $a['changed_at']]);
			$out[] = ['id' => $l['uuid'], 'name' => $l['data']['name'], 'info' => $l['data']['info'] ?? null, 'reach' => $l['data']['reach'], 'days' => $l['data']['days'], 'best_of' => (int)$l['data']['best_of'], 'join' => !empty($l['data']['join']),
				'rows' => array_map(fn (array $r) => ['id' => $r['uuid'], 'name' => $this->kit->name($r['data']['player']), 'paused' => !empty($r['data']['paused']), 'mine' => in_array($r['uuid'], $own, true)], $list),
				'mine' => array_map(static fn (array $r) => ['row' => $r['uuid'], 'player' => $r['data']['player'], 'paused' => !empty($r['data']['paused']), 'can' => self::can($l['data'], $list, $open[$l['uuid']] ?? [], $r['uuid'])], $mine),
				'open' => array_map($match, $open[$l['uuid']] ?? []), 'done' => array_map($match, array_slice($last, 0, 10))];
		}
		return $out;
	}

	private function ladder(string $id, bool $active = true): array {
		$l = $this->kit->there('ladder', $id, 'Deze ladder bestaat niet meer.')['data'];
		return !$active || !empty($l['active']) ? $l : throw new \InvalidArgumentException('Deze ladder loopt nu niet.');
	}

	/** At the bottom, where everyone starts. @param list<string> $players */
	public function add(string $ladder, array $players, string $by, bool $board = false): void {
		$l = $this->ladder($ladder, !$board);
		if (!$board && empty($l['join'])) {
			throw new \InvalidArgumentException('Het bestuur kiest wie op deze ladder staat.');
		}
		$last = max([0, ...array_map(static fn (array $r) => (int)$r['data']['place'], $this->rows()[$ladder] ?? [])]);
		foreach ($players as $p) {
			$this->kit->there('player', is_string($p) ? $p : '', 'Dit lid bestaat niet meer.');
			$this->kit->write('ladder_player', Fields::keyId(['ladder', 'player'], ['ladder' => $ladder, 'player' => $p]), static function (?array $now) use ($ladder, $p, &$last): ?array {
				return $now === null ? ['ladder' => $ladder, 'player' => $p, 'place' => ++$last] : null;
			}, $by);
		}
	}

	/** Not for a while: keeps the place, but nobody can challenge. Or away for good. */
	public function pause(string $row, bool $paused, string $by): void {
		if ($paused) {
			$this->free($row);
		}
		$this->kit->write('ladder_player', $row, static fn (?array $now) => $now === null ? throw new \InvalidArgumentException('Deze speler staat niet meer op de ladder.') : ['paused' => $paused], $by);
	}

	public function leave(string $row): void {
		$r = $this->kit->there('ladder_player', $row, 'Deze speler staat niet meer op de ladder.');
		$this->free($row);
		$this->store->forget($r);
	}

	private function free(string $row): void {
		$r = $this->kit->there('ladder_player', $row, 'Deze speler staat niet meer op de ladder.');
		if (self::busy($this->open()[$r['data']['ladder']] ?? [], $row)) {
			throw new \InvalidArgumentException('Er staat nog een uitdaging open. Speel die eerst, of vraag het bestuur om ze weg te halen.');
		}
	}

	public function player(string $row): string {
		return $this->kit->there('ladder_player', $row, 'Deze speler staat niet meer op de ladder.')['data']['player'];
	}

	/** The new order, first place first. @param list<string> $order rows */
	public function order(string $ladder, array $order, string $by): void {
		$this->ladder($ladder, false);
		$have = array_column($this->rows()[$ladder] ?? [], 'uuid');
		if (count($order) !== count($have) || array_diff($have, array_filter($order, 'is_string')) !== []) {
			throw new \InvalidArgumentException('De ladder is intussen gewijzigd. Probeer opnieuw.');
		}
		$this->store->atomic(fn () => $this->places(array_values($order), $by));
	}

	/** @param list<string> $order */
	private function places(array $order, string $by): void {
		foreach ($order as $n => $row) {
			$this->kit->write('ladder_player', $row, static fn (?array $now) => $now === null || $now['place'] === $n + 1 ? null : ['place' => $n + 1], $by);
		}
	}

	public function challenge(string $me, string $other, string $by): void {
		$r = $this->kit->there('ladder_player', $me, 'Je staat niet op deze ladder.');
		$id = $r['data']['ladder'];
		$l = $this->ladder($id);
		if (!in_array($other, self::can($l, $this->rows()[$id], $this->open()[$id] ?? [], $me), true)) {
			throw new \InvalidArgumentException("Deze speler kun je nu niet uitdagen. Kies iemand die hoogstens {$l['reach']} plaatsen hoger staat en geen wedstrijd open heeft.");
		}
		$until = (new \DateTimeImmutable(Books::today()))->modify("+{$l['days']} days")->format('Y-m-d');
		$this->kit->write('ladder_match', Kit::uuid(), static fn () => ['ladder' => $id, 'a' => $me, 'b' => $other, 'day' => Books::today(), 'until' => $until], $by);
		$this->kit->tell([$this->player($other)], $l['name'], $this->kit->name($r['data']['player']) . ' daagt ' . $this->kit->name($this->player($other)) . ' uit. Speel voor ' . Kit::day($until) . '.', 'page=club', 'ladder');
	}

	/** @param ?list<string> $only the members of who asks this; null = the board */
	public function result(string $match, int $sa, int $sb, ?array $only, string $by): void {
		$m = $this->kit->there('ladder_match', $match, 'Deze uitdaging is er niet meer.')['data'];
		$l = $this->ladder($m['ladder'], $only !== null);
		self::sets($sa, $sb, (int)$l['best_of']);
		[$a, $b] = [$this->player($m['a']), $this->player($m['b'])];
		if ($only !== null && array_intersect([$a, $b], $only) === []) {
			throw new \InvalidArgumentException('Alleen wie speelt, geeft deze uitslag in.');
		}
		$this->store->atomic(function () use ($match, $m, $sa, $sb, $by): void {
			$this->kit->write('ladder_match', $match, static fn (?array $now) => $now === null || !empty($now['played_on']) ? throw new \InvalidArgumentException('De uitslag staat er al.') : ['played_on' => Books::today(), 'sa' => $sa, 'sb' => $sb, 'by' => $by], $by);
			$order = array_column($this->rows()[$m['ladder']], 'uuid');
			$at = array_search($m['a'], $order, true);
			$to = array_search($m['b'], $order, true);
			if ($sa > $sb && $at > $to) {
				array_splice($order, $at, 1);
				array_splice($order, $to, 0, [$m['a']]);
				$this->places($order, $by);
			}
		});
		$text = $this->kit->name($a) . " – " . $this->kit->name($b) . ": $sa-$sb";
		$this->kit->tell(array_values(array_diff([$a, $b], $only ?? [])), $l['name'], $text . '. Klopt dit niet? Laat het weten aan het bestuur.', 'page=club', 'ladder');
	}

	/** Someone wins as soon as they have more than half of the sets. */
	public static function sets(int $a, int $b, int $best): void {
		$need = intdiv($best, 2) + 1;
		if (max($a, $b) !== $need || min($a, $b) < 0 || min($a, $b) >= $need) {
			throw new \InvalidArgumentException("Deze uitslag kan niet. Wie wint, heeft $need sets.");
		}
	}
}
