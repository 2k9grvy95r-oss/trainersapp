<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

/**
 * Setting up the teams, and who drives to an away match. A trainer puts players on their places as a draft; the players see it
 * when it is made known. "published" of a match holds who plays, in order, as the players were told.
 */
class Lineup {
	private const GONE = 'Deze wedstrijd staat niet meer op de kalender.';

	public function __construct(private Kit $kit, private Store $store, private Squads $squads) {
	}

	/** @return list<string> */
	public static function published(array $match): array {
		$l = json_decode((string)($match['published'] ?? ''), true);
		return is_array($l) ? array_values(array_filter($l, 'is_string')) : [];
	}

	private function coming(string $match): array {
		$m = $this->kit->there('ic_match', $match, self::GONE);
		if ($m['data']['date'] < Books::today() || $m['data']['score_home'] !== null) {
			throw new \InvalidArgumentException('Deze wedstrijd is al gespeeld.');
		}
		return $m;
	}

	/** The players in order, the first on place 1. An empty string leaves a place open. @param list<string> $players */
	public function set(string $match, array $players, string $who): void {
		$this->kit->there('ic_match', $match, self::GONE);
		$players = array_values(array_filter($players, 'is_string'));
		$named = array_filter($players, static fn (string $p) => $p !== '');
		if (count($players) > 12 || count(array_unique($named)) !== count($named) || count($this->store->some('player', array_values($named))) !== count($named)) {
			throw new \InvalidArgumentException('Deze opstelling klopt niet. Vernieuw de pagina.');
		}
		$this->store->atomic(function () use ($match, $players, $named, $who): void {
			foreach ($this->kit->live('ic_pick') as $r) {
				if ($r['data']['match'] === $match && !empty($r['data']['picked']) && !in_array($r['data']['player'], $named, true)) {
					$this->kit->write('ic_pick', $r['uuid'], static fn () => ['picked' => false, 'position' => null, 'answer' => null], $who);
				}
			}
			foreach ($named as $n => $p) {
				$this->kit->write('ic_pick', Fields::keyId(['match', 'player'], ['match' => $match, 'player' => $p]), static fn (?array $now) => !empty($now['picked']) && ($now['position'] ?? null) === $n + 1 ? null : ['match' => $match, 'player' => $p, 'picked' => true, 'position' => $n + 1], $who);
			}
		});
	}

	private static function when(array $m): string {
		return ucfirst(Kit::day($m['date'])) . (empty($m['start_time']) ? '' : ' om ' . $m['start_time']) . ": {$m['home_team']} – {$m['away_team']}";
	}

	/** Makes the line-up known. Only who is new in it, or not in it any more, gets a message. @return array{new: int, gone: int} */
	public function publish(string $match, string $who): array {
		$m = $this->coming($match);
		$now = [];
		foreach ($this->kit->live('ic_pick') as $r) {
			if ($r['data']['match'] === $match && !empty($r['data']['picked'])) {
				$now[$r['data']['player']] = $r['data']['position'] ?? 99;
			}
		}
		asort($now);
		$now = array_map('strval', array_keys($now));
		$was = [];
		$this->kit->write('ic_match', $match, static function (?array $d) use ($now, &$was): array {
			$was = self::published($d ?? throw new \InvalidArgumentException(self::GONE));
			return ['published' => $now === [] ? null : json_encode($now)];
		}, $who);
		$new = array_values(array_diff($now, $was));
		$gone = array_values(array_diff($was, $now));
		$text = self::when($m['data']);
		foreach ($new as $p) {
			$this->kit->tell([$p], ($this->store->record('player', $p)['data']['first_name'] ?? 'Je') . ' speelt mee', $text, 'page=sport', "match-$match-$p");
		}
		foreach ($gone as $p) {
			$this->kit->tell([$p], ($this->store->record('player', $p)['data']['first_name'] ?? 'Je') . ' speelt toch niet mee', $text, 'page=sport', "match-$match-$p");
		}
		return ['new' => count($new), 'gone' => count($gone)];
	}

	/** A player says whether the line-up is fine. */
	public function confirm(string $match, array $m, bool $ok, string $note, string $who): void {
		$d = $this->coming($match)['data'];
		$player = $m['r']['uuid'];
		if (!in_array($player, self::published($d), true)) {
			throw new \InvalidArgumentException('Je staat niet meer in deze opstelling.');
		}
		$note = Kit::text($note, 200, 'het bericht');
		$this->kit->write('ic_pick', Fields::keyId(['match', 'player'], ['match' => $match, 'player' => $player]), static fn () => ['match' => $match, 'player' => $player, 'answer' => $ok ? 'yes' : 'no'] + ($ok ? [] : ['reply' => 'no', 'note' => $note]), $who);
		if (!$ok) {
			$name = $m['r']['data']['first_name'] . ' ' . $m['r']['data']['last_name'];
			$this->kit->ring(array_keys($this->kit->staff('ic_team')), "$name kan toch niet spelen", self::when($d) . ($note === null ? '' : ". $note"), 'ic_team/m-' . $match, 'match-' . substr($match, 0, 13) . '-' . substr($player, 0, 13));
			$captain = $this->store->record('ic_team', $d['team'])['data']['captain'] ?? null;
			if ($captain !== null && $captain !== $player) {
				$this->kit->tell([$captain], "$name kan toch niet spelen", self::when($d), 'page=sport', "match-$match-$player");
			}
		}
	}

	/** Days of the week on which a member never plays: "1,5" is Monday and Friday. @param list<int> $days */
	public function wish(string $player, array $days, string $note, string $who): void {
		$days = array_values(array_unique(array_filter($days, static fn (mixed $d) => is_int($d) && $d >= 1 && $d <= 7)));
		sort($days);
		$note = Kit::text($note, 200, 'het bericht');
		$this->kit->there('player', $player, 'Dit lid bestaat niet meer.');
		$this->kit->write('ic_wish', Fields::keyId(['player'], ['player' => $player]), static fn () => ['player' => $player, 'never' => implode(',', $days) ?: null, 'note' => $note], $who);
	}

	// --- who drives ----------------------------------------------------------------------------
	/** Whether this member has something to do with the match: in the team, in the line-up, or signed up. */
	private function belongs(array $match, string $player): bool {
		if (in_array($player, self::published($match['data']), true)) {
			return true;
		}
		$id = Fields::keyId(['match', 'player'], ['match' => $match['uuid'], 'player' => $player]);
		return $this->squads->in($match['data']['team'], $player) || in_array($this->store->some('ic_pick', [$id])[$id]['data']['reply'] ?? null, ['yes', 'maybe'], true);
	}

	private function name(string $player): string {
		$d = $this->store->record('player', $player)['data'] ?? null;
		return $d === null ? 'Onbekend' : $d['first_name'] . ' ' . $d['last_name'];
	}

	/** @return array{drivers: list<array>, asks: list<string>} */
	public function rides(string $match): array {
		$seats = [];
		foreach ($this->kit->live('ic_seat') as $s) {
			if ($s['data']['match'] === $match) {
				$seats[$s['data']['driver']][] = ['player' => $s['data']['player'], 'name' => $this->name($s['data']['player'])];
			}
		}
		$drivers = $asks = [];
		foreach ($this->kit->live('ic_ride') as $r) {
			$d = $r['data'];
			if ($d['match'] !== $match) {
				continue;
			}
			if ($d['kind'] === 'offer') {
				$in = $seats[$d['player']] ?? [];
				$drivers[] = ['player' => $d['player'], 'name' => $this->name($d['player']), 'seats' => (int)($d['seats'] ?? 0), 'left' => max(0, (int)($d['seats'] ?? 0) - count($in)), 'note' => $d['note'] ?? null, 'with' => $in];
			} else {
				$asks[] = ['player' => $d['player'], 'name' => $this->name($d['player']), 'note' => $d['note'] ?? null];
			}
		}
		return ['drivers' => $drivers, 'asks' => $asks];
	}

	/** $kind: offer, ask, or none to take it back. */
	public function ride(string $match, string $player, string $kind, int $seats, string $note, string $who): void {
		$m = $this->coming($match);
		if (!empty($m['data']['home']) || !$this->belongs($m, $player)) {
			throw new \InvalidArgumentException('Vervoer regel je voor een uitwedstrijd van je eigen ploeg.');
		}
		$note = Kit::text($note, 200, 'waar en wanneer');
		if (!in_array($kind, ['offer', 'ask', 'none'], true) || $kind === 'offer' && ($seats < 1 || $seats > 8)) {
			throw new \InvalidArgumentException('Kies hoeveel plaatsen je vrij hebt.');
		}
		$id = Fields::keyId(['match', 'player'], ['match' => $match, 'player' => $player]);
		$left = [];
		$this->locked($match, function () use ($match, $player, $kind, $seats, $note, $who, $id, &$left): void {
			$with = array_values(array_filter($this->kit->live('ic_seat'), static fn (array $s) => $s['data']['match'] === $match && $s['data']['driver'] === $player));
			if ($kind === 'offer' && count($with) > $seats) {
				throw new \InvalidArgumentException('Er rijden al ' . count($with) . ' mensen mee.');
			}
			if ($kind !== 'offer') {
				foreach ($with as $s) {
					$left[] = $s['data']['player'];
					$this->store->forget($s);
				}
			}
			$seat = $this->store->record('ic_seat', $id);
			if ($seat !== null) { // who drives, or asks again, does not ride along
				$this->store->forget($seat);
			}
			if ($kind === 'none') {
				$r = $this->store->record('ic_ride', $id);
				$r !== null && $this->store->forget($r);
				return;
			}
			$this->kit->write('ic_ride', $id, static fn () => ['match' => $match, 'player' => $player, 'kind' => $kind, 'seats' => $kind === 'offer' ? $seats : null, 'note' => $note], $who);
		});
		$this->kit->tell($left, 'Vervoer: ' . $this->name($player) . ' rijdt niet meer', self::when($m['data']) . '. Zoek een andere plaats.', 'page=sport', "ride-$match");
	}

	/** Rides along with a driver, or not any more with an empty driver. */
	public function seat(string $match, string $player, string $driver, string $who): void {
		$m = $this->coming($match);
		if (!empty($m['data']['home']) || !$this->belongs($m, $player)) {
			throw new \InvalidArgumentException('Vervoer regel je voor een uitwedstrijd van je eigen ploeg.');
		}
		$id = Fields::keyId(['match', 'player'], ['match' => $match, 'player' => $player]);
		$this->locked($match, function () use ($match, $player, $driver, $who, $id): void {
			if ($driver === '') {
				$r = $this->store->record('ic_seat', $id);
				$r !== null && $this->store->forget($r);
				return;
			}
			$car = $this->store->record('ic_ride', Fields::keyId(['match', 'player'], ['match' => $match, 'player' => $driver]));
			if ($car === null || $car['data']['kind'] !== 'offer' || $driver === $player) {
				throw new \InvalidArgumentException('Deze auto rijdt niet meer.');
			}
			$in = array_filter($this->kit->live('ic_seat'), static fn (array $s) => $s['data']['match'] === $match && $s['data']['driver'] === $driver && $s['data']['player'] !== $player);
			if (count($in) >= $car['data']['seats']) {
				throw new \InvalidArgumentException('Deze auto is intussen vol.');
			}
			$own = $this->store->record('ic_ride', $id);
			if ($own !== null && $own['data']['kind'] === 'offer') {
				throw new \InvalidArgumentException('Je rijdt zelf. Haal dat eerst weg.');
			}
			$own !== null && $this->store->forget($own);
			$this->kit->write('ic_seat', $id, static fn () => ['match' => $match, 'player' => $player, 'driver' => $driver], $who);
		});
		if ($driver !== '') {
			$this->kit->tell([$driver], $this->name($player) . ' rijdt mee', self::when($m['data']), 'page=sport', "ride-$match-$player");
		}
	}

	/** One at a time for the same match, so that the last seat is given once. */
	private function locked(string $match, callable $f): void {
		for ($try = 0; $try < 8; $try++) {
			$ok = $this->store->atomic(function () use ($match, $f): bool {
				$r = $this->store->record('ic_match', $match);
				if ($r !== null && !$this->store->setRecord($r, ['changed_at' => $r['changed_at']])) {
					return false;
				}
				$f();
				return true;
			});
			if ($ok) {
				return;
			}
			usleep(50000);
		}
		throw new \InvalidArgumentException('Het is nu druk. Probeer opnieuw.');
	}
}
