<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

/** A tournament of the club itself: signing up, groups drawn by ranking, then a knockout. For more series, the board makes more tournaments. */
class Tour {
	public function __construct(private Kit $kit, private Store $store) {
	}

	/** A is the strongest, then B0, B2, … and NG the last. */
	private static function strength(?string $ranking): int {
		$r = strtoupper((string)$ranking);
		return preg_match('/^([A-E])(\d*)/', $r, $m) ? (ord($m[1]) - 65) * 100 + (int)$m[2] : 900;
	}

	/** @return list<array> of one tournament, with the id in it */
	private function of(string $part, string $tour): array {
		$list = array_values(array_map(static fn (array $r) => ['id' => $r['uuid']] + $r['data'], array_filter($this->kit->live($part), static fn (array $r) => $r['data']['tour'] === $tour)));
		usort($list, $part === 'tour_entry' ? static fn (array $a, array $b) => [$a['group'] ?? 0, $a['seed'] ?? 0, self::strength($a['ranking']), $a['name']] <=> [$b['group'] ?? 0, $b['seed'] ?? 0, self::strength($b['ranking']), $b['name']]
			: static fn (array $a, array $b) => [$a['stage'], $a['group'] ?? 0, $a['round'], $a['slot']] <=> [$b['stage'], $b['group'] ?? 0, $b['round'], $b['slot']]);
		return $list;
	}

	private function tour(string $id): array {
		return $this->kit->there('club_tour', $id, 'Dit tornooi bestaat niet meer.')['data'];
	}

	private static function winner(array $m): ?string {
		return !isset($m['sa'], $m['sb']) ? null : ($m['sa'] > $m['sb'] ? $m['a'] : $m['b']);
	}

	/** @param list<array> $entries of one group. By matches won, then between who is level, then by sets. */
	private static function standing(array $entries, array $matches): array {
		$row = [];
		foreach ($entries as $e) {
			$row[$e['id']] = ['id' => $e['id'], 'name' => $e['name'], 'ranking' => $e['ranking'] ?? null, 'played' => 0, 'won' => 0, 'for' => 0, 'against' => 0, 'out' => !empty($e['out'])];
		}
		$done = array_filter($matches, static fn (array $m) => self::winner($m) !== null && isset($row[$m['a']], $row[$m['b']]));
		foreach ($done as $m) {
			foreach ([[$m['a'], $m['sa'], $m['sb']], [$m['b'], $m['sb'], $m['sa']]] as [$id, $for, $against]) {
				$row[$id]['played']++;
				$row[$id]['won'] += (int)($for > $against);
				$row[$id]['for'] += $for;
				$row[$id]['against'] += $against;
			}
		}
		$list = array_values($row);
		$among = static function (array $a) use ($done, $row): int { // won against those with as many wins
			return count(array_filter($done, static fn (array $m) => self::winner($m) === $a['id'] && $row[$m['a'] === $a['id'] ? $m['b'] : $m['a']]['won'] === $a['won']));
		};
		$keys = [];
		foreach ($list as $r) {
			$keys[$r['id']] = [(int)$r['out'], -$r['won'], -$among($r), $r['against'] - $r['for'], -$r['for']];
		}
		usort($list, static fn (array $a, array $b) => $keys[$a['id']] <=> $keys[$b['id']]);
		return $list;
	}

	/** Everything of one tournament, for the board and for members alike. @param list<string> $ids the members this visitor sees */
	public function view(string $id, array $ids = []): array {
		$d = $this->tour($id);
		$entries = $this->of('tour_entry', $id);
		$matches = $this->of('tour_match', $id);
		$name = array_column($entries, 'name', 'id');
		$mine = array_column(array_filter($entries, static fn (array $e) => !empty($e['player']) && in_array($e['player'], $ids, true)), 'id');
		$shown = static fn (array $m): array => ['id' => $m['id'], 'a' => $name[$m['a'] ?? ''] ?? null, 'b' => $name[$m['b'] ?? ''] ?? null, 'sa' => $m['sa'] ?? null, 'sb' => $m['sb'] ?? null, 'mine' => array_intersect($mine, [$m['a'] ?? '', $m['b'] ?? '']) !== [], 'ready' => !empty($m['a']) && !empty($m['b'])];
		$groups = [];
		foreach ($d['stage'] === 'signup' ? [] : array_unique(array_filter(array_column($entries, 'group'))) as $g) {
			$in = array_values(array_filter($entries, static fn (array $e) => $e['group'] === $g));
			$its = array_values(array_filter($matches, static fn (array $m) => $m['stage'] === 'g' && $m['group'] === $g));
			$groups[] = ['n' => $g, 'rows' => self::standing($in, $its), 'matches' => array_map($shown, $its)];
		}
		$rounds = [];
		foreach ($matches as $m) {
			if ($m['stage'] === 'k') {
				$rounds[$m['round']][] = $shown($m) + ['bye' => $m['round'] === 1 && (empty($m['a']) || empty($m['b']))];
			}
		}
		ksort($rounds);
		$last = end($rounds) ?: [];
		$champion = $last !== [] && $last[0]['sa'] !== null ? ($last[0]['sa'] > $last[0]['sb'] ? $last[0]['a'] : $last[0]['b']) : ($rounds === [] && count($groups) === 1 && $d['stage'] === 'done' ? $groups[0]['rows'][0]['name'] : null);
		return ['id' => $id, 'name' => $d['name'], 'day' => $d['day'], 'start_time' => $d['start_time'] ?? null, 'location' => $d['location'] ?? null, 'info' => $d['info'] ?? null, 'best_of' => (int)$d['best_of'], 'stage' => $d['stage'], 'self' => !empty($d['self']), 'open' => $this->signing($d), 'until' => $d['until'] ?? $d['day'], 'most' => $d['most'] ?? null,
			'entries' => array_map(static fn (array $e) => ['id' => $e['id'], 'name' => $e['name'], 'ranking' => $e['ranking'] ?? null, 'player' => in_array($e['player'] ?? null, $ids, true) ? $e['player'] : null, 'out' => !empty($e['out'])], $entries), 'groups' => $groups, 'rounds' => array_values($rounds), 'champion' => $champion];
	}

	private function signing(array $d): bool {
		return !empty($d['open']) && $d['stage'] === 'signup' && ($d['until'] ?? $d['day']) >= Books::today();
	}

	/** @param list<string> $ids */
	public function mine(array $ids): array {
		$since = (new \DateTimeImmutable(Books::today()))->modify('-30 days')->format('Y-m-d');
		$list = array_filter($this->kit->live('club_tour'), fn (array $r) => $r['data']['day'] >= $since && ($r['data']['stage'] !== 'signup' || $this->signing($r['data']) || $this->of('tour_entry', $r['uuid']) !== []));
		usort($list, static fn (array $a, array $b) => $a['data']['day'] <=> $b['data']['day']);
		return array_values(array_map(fn (array $r) => $this->view($r['uuid'], $ids), $list));
	}

	// --- signing up ----------------------------------------------------------------------------
	/** @param ?array $member record of the member; else a guest that the board adds */
	public function enter(string $tour, ?array $member, string $name, string $ranking, string $by, bool $board = false): void {
		$d = $this->tour($tour);
		if ($d['stage'] !== 'signup' || (!$board && !$this->signing($d))) {
			throw new \InvalidArgumentException('Inschrijven kan niet meer.');
		}
		$there = $this->of('tour_entry', $tour);
		$id = $member === null ? Kit::uuid() : Fields::keyId(['tour', 'player'], ['tour' => $tour, 'player' => $member['uuid']]);
		if (!in_array($id, array_column($there, 'id'), true) && count($there) >= ($board ? 256 : ($d['most'] ?? 256))) {
			throw new \InvalidArgumentException('Het tornooi is volzet.');
		}
		$name = $member === null ? Kit::text($name, 200, 'de naam', true) : $member['data']['first_name'] . ' ' . $member['data']['last_name'];
		$ranking = $member === null ? Kit::text($ranking, 5, 'het klassement') : $member['data']['ranking'] ?? null;
		$this->kit->write('tour_entry', $id, static fn (?array $now) => $now === null ? ['tour' => $tour, 'player' => $member['uuid'] ?? null, 'name' => $name, 'ranking' => $ranking] : null, $by);
	}

	public function withdraw(string $tour, string $player): void {
		if (!$this->signing($this->tour($tour))) {
			throw new \InvalidArgumentException('Uitschrijven kan niet meer. Laat het weten aan het bestuur.');
		}
		$this->store->forget($this->kit->there('tour_entry', Fields::keyId(['tour', 'player'], ['tour' => $tour, 'player' => $player]), 'Deze inschrijving is er niet meer.'));
	}

	// --- playing -------------------------------------------------------------------------------
	/** Groups of about this size. The strongest are spread: first down the groups, then back up. */
	public function draw(string $tour, int $size, string $by): void {
		$d = $this->tour($tour);
		$in = $this->of('tour_entry', $tour);
		if (!in_array($d['stage'], ['signup', 'groups'], true) || array_filter($this->of('tour_match', $tour), static fn (array $m) => self::winner($m) !== null) !== []) {
			throw new \InvalidArgumentException('Er zijn al uitslagen. Opnieuw loten kan niet meer.');
		}
		if (count($in) < 2 || $size < 2 || $size > 12) {
			throw new \InvalidArgumentException(count($in) < 2 ? 'Er zijn minstens twee spelers nodig.' : 'Kies poules van 2 tot 12 spelers.');
		}
		$n = count($in) <= $size ? 1 : (int)ceil(count($in) / $size);
		if (intdiv(count($in), $n) < 2) {
			$n = intdiv(count($in), 2);
		}
		shuffle($in); // who has the same ranking is drawn
		usort($in, static fn (array $a, array $b) => self::strength($a['ranking']) <=> self::strength($b['ranking']));
		$groups = [];
		foreach ($in as $k => $e) {
			$row = intdiv($k, $n);
			$groups[$row % 2 === 0 ? $k % $n : $n - 1 - $k % $n][] = $e['id'];
		}
		ksort($groups);
		$this->store->atomic(function () use ($tour, $groups, $by): void {
			$this->wipe($tour, null);
			foreach ($groups as $g => $ids) {
				foreach ($ids as $s => $id) {
					$this->kit->write('tour_entry', $id, static fn (?array $now) => $now === null ? throw new \InvalidArgumentException('Iemand schreef zich net uit. Probeer opnieuw.') : ['group' => $g + 1, 'seed' => $s + 1, 'out' => false], $by);
				}
				foreach (self::rounds($ids) as [$round, $slot, $a, $b]) {
					$this->kit->write('tour_match', Kit::uuid(), static fn () => ['tour' => $tour, 'stage' => 'g', 'group' => $g + 1, 'round' => $round, 'slot' => $slot, 'a' => $a, 'b' => $b], $by);
				}
			}
			$this->stage($tour, 'groups', $by);
		});
	}

	/** Everyone against everyone, so that nobody plays twice in one round. */
	private static function rounds(array $ids): array {
		if (count($ids) % 2) {
			$ids[] = null;
		}
		$n = count($ids);
		$out = [];
		for ($r = 1; $r < $n; $r++) {
			for ($i = 0; $i < $n / 2; $i++) {
				if ($ids[$i] !== null && $ids[$n - 1 - $i] !== null) {
					$out[] = [$r, $i + 1, $ids[$i], $ids[$n - 1 - $i]];
				}
			}
			array_splice($ids, 1, 0, [array_pop($ids)]);
		}
		return $out;
	}

	private function wipe(string $tour, ?string $stage): void {
		foreach ($this->kit->live('tour_match') as $r) {
			if ($r['data']['tour'] === $tour && ($stage === null || $r['data']['stage'] === $stage)) {
				$this->store->forget($r);
			}
		}
	}

	private function stage(string $tour, string $stage, string $by): void {
		$this->kit->write('club_tour', $tour, static fn (?array $now) => ['stage' => $stage], $by);
	}

	/** The best of every group go on: winners apart from each other, and not against someone of the same group at once where that can be. */
	public function knockout(string $tour, int $through, string $by): void {
		$d = $this->tour($tour);
		$view = $this->view($tour);
		if ($d['stage'] !== 'groups') {
			throw new \InvalidArgumentException('Loot eerst de poules.');
		}
		foreach ($view['groups'] as $g) {
			if (array_filter($g['matches'], static fn (array $m) => $m['sa'] === null) !== []) {
				throw new \InvalidArgumentException("In poule {$g['n']} zijn nog niet alle wedstrijden gespeeld.");
			}
		}
		$in = [];
		for ($p = 0; $p < max(1, min(8, $through)); $p++) {
			$same = [];
			foreach ($view['groups'] as $g) {
				$r = $g['rows'][$p] ?? null;
				if ($r !== null && !$r['out']) {
					$same[] = $r + ['g' => $g['n'], 'rate' => $r['played'] ? $r['won'] / $r['played'] : 0, 'sets' => $r['played'] ? ($r['for'] - $r['against']) / $r['played'] : 0];
				}
			}
			usort($same, static fn (array $a, array $b) => [$b['rate'], $b['sets']] <=> [$a['rate'], $a['sets']]);
			$in = [...$in, ...$same];
		}
		if (count($in) < 2) {
			throw new \InvalidArgumentException('Er moeten minstens twee spelers doorgaan.');
		}
		$size = 2;
		while ($size < count($in)) {
			$size *= 2;
		}
		$seeds = [1]; // 1-8, 4-5, 2-7, 3-6: the first two meet only in the final
		while (count($seeds) < $size) {
			$seeds = array_merge(...array_map(static fn (int $s) => [$s, count($seeds) * 2 + 1 - $s], $seeds));
		}
		$pairs = array_map(static fn (array $p) => [$in[$p[0] - 1] ?? null, $in[$p[1] - 1] ?? null], array_chunk($seeds, 2));
		foreach ($pairs as $i => [$a, $b]) {
			foreach ($a === null || $b === null || $a['g'] !== $b['g'] ? [] : array_keys($pairs) as $j) {
				[$c, $e] = $pairs[$j];
				if ($j !== $i && $c !== null && $e !== null && $c['g'] !== $b['g'] && $e['g'] !== $a['g']) {
					[$pairs[$i][1], $pairs[$j][1]] = [$e, $b];
					break;
				}
			}
		}
		$this->store->atomic(function () use ($tour, $pairs, $by): void {
			$this->wipe($tour, 'k');
			for ($n = count($pairs), $round = 1; $n >= 1; $n = intdiv($n, 2), $round++) {
				for ($slot = 1; $slot <= $n; $slot++) {
					[$a, $b] = $round === 1 ? $pairs[$slot - 1] : [null, null];
					if ($round === 2) { // who had no opponent is there already
						[$a, $b] = array_map(static fn (array $p) => $p[0] === null || $p[1] === null ? $p[0] ?? $p[1] : null, [$pairs[$slot * 2 - 2], $pairs[$slot * 2 - 1]]);
					}
					$this->kit->write('tour_match', Kit::uuid(), static fn () => ['tour' => $tour, 'stage' => 'k', 'round' => $round, 'slot' => $slot, 'a' => $a['id'] ?? null, 'b' => $b['id'] ?? null], $by);
				}
				if ($n === 1) {
					break;
				}
			}
			$this->stage($tour, 'knockout', $by);
		});
	}

	/** Back one step: the knockout goes, or the groups. The board asked to be sure. */
	public function back(string $tour, string $by): void {
		$stage = $this->tour($tour)['stage'];
		$knock = array_filter($this->of('tour_match', $tour), static fn (array $m) => $m['stage'] === 'k') !== [];
		$this->store->atomic(function () use ($tour, $stage, $knock, $by): void {
			if ($stage === 'done') {
				$this->stage($tour, $knock ? 'knockout' : 'groups', $by);
			} elseif ($stage === 'knockout') {
				$this->wipe($tour, 'k');
				$this->stage($tour, 'groups', $by);
			} elseif ($stage === 'groups') {
				$this->wipe($tour, null);
				$this->stage($tour, 'signup', $by);
			}
		});
	}

	public function finish(string $tour, string $by): void {
		if ($this->tour($tour)['stage'] === 'signup') {
			throw new \InvalidArgumentException('Dit tornooi is nog niet begonnen.');
		}
		$this->stage($tour, 'done', $by);
	}

	/** @param ?list<string> $only the members of who asks this; null = the board. $sa null: there is no result after all */
	public function result(string $match, ?int $sa, ?int $sb, ?array $only, string $by): string {
		$m = $this->kit->there('tour_match', $match, 'Deze wedstrijd is er niet meer.')['data'];
		$d = $this->tour($m['tour']);
		if (empty($m['a']) || empty($m['b'])) {
			throw new \InvalidArgumentException('Deze wedstrijd heeft nog geen twee spelers.');
		}
		if ($only !== null) {
			$players = array_filter(array_map(fn (string $e) => $this->store->record('tour_entry', $e)['data']['player'] ?? null, [$m['a'], $m['b']]));
			if (empty($d['self']) || array_intersect($players, $only) === [] || $sa === null) {
				throw new \InvalidArgumentException('Alleen wie speelt, geeft deze uitslag in.');
			}
			if (isset($m['sa'])) {
				throw new \InvalidArgumentException('De uitslag staat er al. Klopt ze niet? Laat het weten aan het bestuur.');
			}
		}
		if ($sa !== null) {
			Ladder::sets($sa, $sb ?? -1, (int)$d['best_of']);
		}
		if ($d['stage'] === 'signup' || ($m['stage'] === 'g' && $d['stage'] !== 'groups') || ($m['stage'] === 'k' && $d['stage'] !== 'knockout')) {
			throw new \InvalidArgumentException('Dit deel van het tornooi is afgesloten.');
		}
		$this->store->atomic(fn () => $this->put($match, $m, $sa, $sb, $by));
		return $m['tour'];
	}

	private function put(string $match, array $m, ?int $sa, ?int $sb, string $by): void {
		$next = $m['stage'] !== 'k' ? null : array_values(array_filter($this->of('tour_match', $m['tour']), static fn (array $x) => $x['stage'] === 'k' && $x['round'] === $m['round'] + 1 && $x['slot'] === (int)ceil($m['slot'] / 2)))[0] ?? null;
		$won = $sa === null ? null : ($sa > $sb ? $m['a'] : $m['b']);
		if ($next !== null && isset($next['sa']) && $won !== self::winner($m)) {
			throw new \InvalidArgumentException('De volgende ronde is al gespeeld. Wis eerst die uitslag.');
		}
		$this->kit->write('tour_match', $match, static fn () => ['sa' => $sa, 'sb' => $sa === null ? null : $sb], $by);
		if ($next !== null) {
			$this->kit->write('tour_match', $next['id'], static fn () => [$m['slot'] % 2 ? 'a' : 'b' => $won], $by);
		}
	}

	/** Someone stops: what they still had to play is lost. */
	public function out(string $entry, string $by): void {
		$e = $this->kit->there('tour_entry', $entry, 'Deze speler doet niet meer mee.')['data'];
		$d = $this->tour($e['tour']);
		if ($d['stage'] === 'signup') {
			throw new \InvalidArgumentException('Er is nog niet geloot. Haal de speler gewoon uit de lijst.');
		}
		$need = intdiv((int)$d['best_of'], 2) + 1;
		$this->store->atomic(function () use ($e, $entry, $need, $by): void {
			$this->kit->write('tour_entry', $entry, static fn () => ['out' => true], $by);
			foreach ($this->of('tour_match', $e['tour']) as $m) {
				if (!isset($m['sa']) && !empty($m['a']) && !empty($m['b']) && in_array($entry, [$m['a'], $m['b']], true)) {
					$this->put($m['id'], $m, $m['a'] === $entry ? 0 : $need, $m['a'] === $entry ? $need : 0, $by);
				}
			}
		});
	}

	public function check(string $part, ?array $old, ?array $new): void {
		if ($part === 'tour_entry' && $new === null && $this->tour($old['tour'])['stage'] !== 'signup') {
			throw new \InvalidArgumentException('Er is al geloot. Kies “Geeft op” als deze speler stopt.');
		}
		if ($part === 'club_tour' && $old !== null && $new !== null && $old['best_of'] !== $new['best_of'] && $old['stage'] !== 'signup') {
			throw new \InvalidArgumentException('Het aantal sets ligt vast zodra er geloot is.');
		}
	}
}
