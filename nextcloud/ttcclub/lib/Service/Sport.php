<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

/** What belongs to the parts of SportParts: planning trainings, who is there, who plays, and counting a match while it is played. */
class Sport {
	/** These show players by name, also to someone who may not see the list of members. */
	public const NAMES = ['training_group', 'ic_team', 'assessment', 'injury', 'shop_item', 'ladder', 'club_tour', 'camp'];

	public function __construct(private Store $store, private Door $door, private Notes $notes, private Away $away, private Squads $squads) {
	}

	public function on(string $part): bool {
		return !empty($this->store->part($part)['enabled']);
	}

	private function live(string $part): array {
		return array_values(array_filter($this->store->records($part), static fn (array $r) => $r['deleted_at'] === null));
	}

	private function there(string $part, string $id, string $gone): array {
		$r = $this->store->record($part, $id);
		return $r !== null && $r['deleted_at'] === null ? $r : throw new \InvalidArgumentException($gone);
	}

	/** Only the names, to choose from and to show. */
	public function names(): array {
		$out = [];
		foreach ($this->live('player') as $r) {
			$out[$r['uuid']] = ['last' => $r['data']['last_name'], 'first' => $r['data']['first_name'], 'ranking' => $r['data']['ranking'] ?? null, 'active' => !empty($r['data']['active'])];
		}
		return $out;
	}

	/** Who trains others, by the card of the member or as a trainer with a code. @return list<string> */
	public function trainers(): array {
		$names = $this->names();
		$out = [];
		foreach ($this->live('member_card') as $c) {
			$n = $names[$c['data']['player']] ?? null;
			if (!empty($c['data']['trainer']) && $n !== null && $n['active']) {
				$out[] = $n['first'] . ' ' . $n['last'];
			}
		}
		foreach ($this->on('account') ? $this->live('account') : [] as $r) {
			if (!empty($r['data']['active'])) {
				$out[] = $r['data']['name'];
			}
		}
		$out = array_values(array_unique($out));
		sort($out);
		return $out;
	}

	/** Trainings of more than a year ago, and seasons that are over, stay in the database but are not sent along. */
	public function shown(string $part, array $r, array $live, ?string $season): bool {
		return match ($part) {
			'training' => $r['data']['date'] >= (new \DateTimeImmutable(Books::today()))->modify('-400 days')->format('Y-m-d'),
			'training_presence' => isset($live['training'][$r['data']['training']]),
			'ic_team' => $r['data']['season'] === $season,
			'ic_match', 'ic_member' => isset($live['ic_team'][$r['data']['team']]),
			'ic_pick' => isset($live['ic_match'][$r['data']['match']]),
			'ic_live', 'ic_season' => false,
			default => true,
		};
	}

	public function season(): ?string {
		$all = array_map(static fn (array $r) => $r['data']['season'], $this->live('ic_team'));
		return $all === [] ? null : max($all);
	}

	/** Before something of these parts is written by hand. @throws \InvalidArgumentException */
	public function check(string $part, ?array $old, ?array $new, string $who): ?array {
		if ($part === 'injury' && $new !== null && empty($new['consent'])) {
			throw new \InvalidArgumentException('Een blessure is een gegeven over gezondheid. Vraag eerst of de speler (of een ouder) dit goed vindt, en vink dat aan.');
		}
		if ($part === 'assessment' && $new !== null && $old === null) {
			$new['author'] = $who;
		}
		return $new;
	}

	/**
	 * Writes some fields of a record with a key, made when it is not there yet. The other fields stay as they are, so a trainer
	 * and a parent can write about the same training. $f gets the record as it is now and may refuse.
	 */
	public function put(string $part, array $key, array $set, string $who, ?callable $f = null): void {
		$p = $this->store->part($part);
		if (empty($p['enabled'])) {
			throw new \InvalidArgumentException('Dit onderdeel staat uit.');
		}
		$id = Fields::keyId($p['key_fields'], $key);
		$set = Fields::clean($p['fields'], $key + $set);
		for ($try = 0; $try < 5; $try++) {
			$r = $this->store->record($part, $id);
			$f !== null && $f($r['data'] ?? null);
			$start = array_column(array_filter($p['fields'], static fn (array $x) => isset($x['default'])), 'default', 'name');
			$data = Fields::pick($p['fields'], array_merge($start, $r['data'] ?? [], $set));
			if ($r !== null && $r['data'] === $data) {
				return;
			}
			$values = ['data' => $data, 'deleted_at' => null, 'changed_at' => Store::now(), 'changed_by' => $who];
			if ($r !== null) {
				if ($this->store->setRecord($r, $values)) {
					return;
				}
				continue;
			}
			try {
				$this->store->addRecord(['part' => $part, 'uuid' => $id] + $values);
				return;
			} catch (\OCP\DB\Exception $e) {
				if ($e->getReason() !== \OCP\DB\Exception::REASON_UNIQUE_CONSTRAINT_VIOLATION) {
					throw $e;
				}
			}
		}
		throw new \InvalidArgumentException('Iemand anders wijzigt dit nu ook. Probeer opnieuw.');
	}

	// --- trainings -----------------------------------------------------------------------------
	/** Makes the trainings of a group from its fixed moments; those that are there already stay. @return array{made: int, skipped: int} */
	public function plan(string $group, string $from, string $until, string $who): array {
		$this->there('training_group', $group, 'Deze groep bestaat niet meer.');
		$fields = [['name' => 'a', 'type' => 'date', 'label' => 'Van', 'required' => true], ['name' => 'b', 'type' => 'date', 'label' => 'Tot en met', 'required' => true, 'after' => 'a']];
		$d = Fields::clean($fields, ['a' => $from, 'b' => $until]);
		Fields::compare($fields, $d);
		$end = new \DateTimeImmutable($until);
		if ((new \DateTimeImmutable($from))->diff($end)->days > 370) {
			throw new \InvalidArgumentException('Plan hoogstens een jaar tegelijk.');
		}
		$slots = [];
		foreach ($this->live('training_slot') as $s) {
			if ($s['data']['group'] === $group) {
				$slots[$s['data']['weekday']] ??= $s['data'];
			}
		}
		if ($slots === []) {
			throw new \InvalidArgumentException('Voeg eerst een vast moment toe.');
		}
		$closed = array_column($this->live('training_closed'), 'data');
		$made = $skipped = 0;
		$p = $this->store->part('training');
		$this->store->atomic(function () use ($from, $end, $slots, $closed, $group, $who, $p, &$made, &$skipped): void {
			for ($day = new \DateTimeImmutable($from); $day <= $end; $day = $day->modify('+1 day')) {
				$s = $slots[$day->format('N')] ?? null;
				$on = $day->format('Y-m-d');
				if ($s === null) {
					continue;
				}
				if (array_filter($closed, static fn (array $c) => $c['from_on'] <= $on && $on <= $c['until_on']) !== []) {
					$skipped++;
					continue;
				}
				$data = Fields::pick($p['fields'], ['group' => $group, 'date' => $on, 'start_time' => $s['start_time'], 'end_time' => $s['end_time'] ?? null, 'location' => $s['location'] ?? null, 'cancelled' => false]);
				$id = Fields::keyId(['group', 'date'], $data);
				if ($this->store->record('training', $id) === null) {
					$this->store->addRecord(['part' => 'training', 'uuid' => $id, 'data' => $data, 'changed_at' => Store::now(), 'changed_by' => $who]);
					$made++;
				}
			}
		});
		return ['made' => $made, 'skipped' => $skipped];
	}

	/** @param array<string, ?string> $status player => present, late, excused, absent or nothing */
	public function presence(string $training, array $status, string $who): void {
		$this->there('training', $training, 'Deze training bestaat niet meer.');
		$known = $this->store->some('player', array_map('strval', array_keys($status)));
		foreach ($status as $player => $s) {
			if (isset($known[$player])) {
				$this->put('training_presence', ['training' => $training, 'player' => (string)$player], ['status' => $s], $who);
			}
		}
	}

	public function reply(string $training, string $player, bool $coming, string $reason, string $who): void {
		$t = $this->there('training', $training, 'Deze training bestaat niet meer.')['data'];
		if ($t['date'] < Books::today() || !empty($t['cancelled'])) {
			throw new \InvalidArgumentException('Voor deze training kun je niet meer antwoorden.');
		}
		$g = $this->store->record('training_group', $t['group'])['data'] ?? [];
		if (!empty($g['free']) && !empty($g['active'])) {
			$this->freely($training, $player, $coming, $g['places'] ?? null, $who);
			return;
		}
		$in = Fields::keyId(['group', 'player'], ['group' => $t['group'], 'player' => $player]);
		if (!isset($this->store->some('training_member', [$in])[$in])) {
			throw new \InvalidArgumentException('Deze speler zit niet in deze groep.');
		}
		$this->put('training_presence', ['training' => $training, 'player' => $player], ['reply' => $coming ? 'yes' : 'no', 'reason' => $coming ? null : $reason], $who);
	}

	/** Free play: whoever comes first has a place. */
	private function freely(string $training, string $player, bool $coming, ?int $places, string $who): void {
		for ($try = 0; $try < 8; $try++) {
			$r = $this->there('training', $training, 'Deze training bestaat niet meer.');
			$done = $this->store->atomic(function () use ($r, $training, $player, $coming, $places, $who): bool {
				if (!$this->store->setRecord($r, ['data' => $r['data']])) {
					return false;
				}
				if ($coming && $places !== null && count(array_diff($this->comers()[$training] ?? [], [$player])) >= $places) {
					throw new \InvalidArgumentException('Er is geen plaats meer.');
				}
				$this->put('training_presence', ['training' => $training, 'player' => $player], ['reply' => $coming ? 'yes' : null, 'reason' => null], $who);
				return true;
			});
			if ($done) {
				return;
			}
			usleep(50000);
		}
		throw new \InvalidArgumentException('Het is nu druk. Probeer opnieuw.');
	}

	/** @return array<string, list<string>> training => who said yes */
	private function comers(): array {
		$out = [];
		foreach ($this->live('training_presence') as $r) {
			if (($r['data']['reply'] ?? null) === 'yes') {
				$out[$r['data']['training']][] = $r['data']['player'];
			}
		}
		return $out;
	}

	// --- competition ---------------------------------------------------------------------------
	/** Whether a member can play. */
	public function available(string $match, string $player, string $reply, string $note, string $who): void {
		$m = $this->there('ic_match', $match, 'Deze wedstrijd staat niet meer op de kalender.')['data'];
		if ($m['date'] < Books::today() || $m['score_home'] !== null) {
			throw new \InvalidArgumentException('Deze wedstrijd is al gespeeld.');
		}
		if (!$this->squads->may($m['team'], $player)) {
			throw new \InvalidArgumentException('Deze speler heeft geen lidnummer van de federatie. Vraag het aan het bestuur.');
		}
		$this->put('ic_pick', ['match' => $match, 'player' => $player], ['reply' => $reply, 'note' => $note], $who);
	}

	private static function day(string $d): string {
		$t = new \DateTimeImmutable($d);
		return ucfirst(['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag'][(int)$t->format('w')]) . ' ' . $t->format('j') . ' ' . ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'][(int)$t->format('n') - 1];
	}

	/** To these members, and of a child also to the parents. %s in the title is their first name. @param list<string> $players */
	private function tell(array $players, string $title, string $text, string $at, string $tag): void {
		foreach ($this->door->members() as $m) {
			if (in_array($m['r']['uuid'], $players, true)) {
				$this->notes->tell(Door::ways($m, Mine::minor($m)), sprintf($title, $m['r']['data']['first_name']), $text, $at, $tag);
			}
		}
	}

	/** After something of these parts was written by hand. */
	public function after(string $part, ?array $old, ?array $new): void {
		if ($part !== 'training' || $new === null || empty($new['cancelled']) || !empty($old['cancelled']) || $new['date'] < Books::today()) {
			return;
		}
		$players = array_map(static fn (array $r) => $r['data']['player'], array_filter($this->live('training_member'), static fn (array $r) => $r['data']['group'] === $new['group']));
		$group = $this->store->record('training_group', $new['group'])['data']['name'] ?? '';
		$this->tell(array_values($players), 'Training gaat niet door', "$group, " . lcfirst(self::day($new['date'])) . (empty($new['start_time']) ? '' : " om {$new['start_time']}"), 'page=agenda', "training-{$new['group']}-{$new['date']}");
	}

	/** The players of one match as they may know it: those of the team, and who is in the line-up that was made known. */
	public function lineup(array $match): array {
		$names = $this->names();
		$out = [];
		$known = Lineup::published($match['data']);
		$said = array_map(static fn (array $r) => $r['data']['player'], array_filter($this->live('ic_pick'), static fn (array $r) => $r['data']['match'] === $match['uuid'] && !empty($r['data']['reply'])));
		foreach ([...$known, ...$this->squads->of($match['data']['team']), ...$said] as $p) {
			$at = array_search($p, $known, true);
			$out[$p] ??= ['picked' => $at !== false, 'at' => $at === false ? 99 : $at, 'reply' => null, 'note' => null, 'answer' => null];
		}
		foreach ($this->live('ic_pick') as $r) {
			if ($r['data']['match'] === $match['uuid'] && isset($out[$r['data']['player']])) {
				$out[$r['data']['player']] = ['reply' => $r['data']['reply'] ?? null, 'note' => $r['data']['note'] ?? null, 'answer' => $r['data']['answer'] ?? null] + $out[$r['data']['player']];
			}
		}
		$list = [];
		foreach ($out as $id => $x) {
			if (isset($names[$id])) {
				$gone = $x['reply'] === null && $x['answer'] === null ? $this->away->on($id, $match['data']['date'], 'match') : null;
				if ($gone !== null) {
					$x = ['reply' => 'no', 'note' => $gone['note']] + $x;
				}
				$list[] = ['id' => $id, 'name' => $names[$id]['first'] . ' ' . $names[$id]['last'], 'ranking' => $names[$id]['ranking']] + $x;
			}
		}
		usort($list, static fn (array $a, array $b) => [$a['at'], $a['name']] <=> [$b['at'], $b['name']]);
		return $list;
	}

	public function match(string $id): array {
		return $this->there('ic_match', $id, 'Deze wedstrijd staat niet meer op de kalender.');
	}

	// --- live ----------------------------------------------------------------------------------
	/**
	 * The points of a game as a row of letters: w = for us, l = for the other. A set goes to 11, with 2 ahead.
	 * @return array{sets: list<array{int, int}>, us: int, them: int, now: array{int, int}, done: bool, used: int} used = letters up to the end of the game
	 */
	public static function score(string $points, int $best): array {
		$sets = [];
		$won = $now = [0, 0];
		$need = intdiv($best, 2) + 1;
		$used = 0;
		foreach (str_split($points) as $c) {
			if ($c === '' || max($won) === $need) {
				break;
			}
			$used++;
			$now[$c === 'w' ? 0 : 1]++;
			if (max($now) >= 11 && abs($now[0] - $now[1]) >= 2) {
				$sets[] = $now;
				$won[$now[0] > $now[1] ? 0 : 1]++;
				$now = [0, 0];
			}
		}
		return ['sets' => $sets, 'us' => $won[0], 'them' => $won[1], 'now' => $now, 'done' => max($won) === $need, 'used' => $used];
	}

	/** The matches of today with what is counted at the tables. $may: whether this visitor counts for that match. */
	public function today(callable $may): array {
		$out = [];
		$games = null;
		foreach ($this->live('ic_match') as $m) {
			$d = $m['data'];
			if ($d['date'] !== Books::today()) {
				continue;
			}
			$games ??= $this->live('ic_live');
			$list = array_values(array_filter($games, static fn (array $g) => $g['data']['match'] === $m['uuid']));
			usort($list, static fn (array $a, array $b) => $a['data']['number'] <=> $b['data']['number']);
			$can = $may($m);
			$out[] = ['id' => $m['uuid'], 'team' => $d['team'], 'home' => $d['home'], 'home_team' => $d['home_team'], 'away_team' => $d['away_team'], 'start' => $d['start_time'], 'score' => $d['score_home'] === null ? null : [$d['score_home'], $d['score_away']], 'final' => !empty($d['final']), 'may' => $can,
				'players' => $can ? array_column(array_filter($this->lineup($m), static fn (array $p) => $p['picked'] || $p['reply'] !== 'no'), 'name') : [],
				'games' => array_map(static fn (array $g) => ['number' => $g['data']['number'], 'ours' => $g['data']['ours'], 'theirs' => $g['data']['theirs'], 'best' => $g['data']['best'], 'points' => $g['data']['points'] ?? '', 'at' => $g['changed_at']], $list)];
		}
		usort($out, static fn (array $a, array $b) => [$a['start'], $a['home_team']] <=> [$b['start'], $b['home_team']]);
		return $out;
	}

	/** Who counts in Mijn: those who play this match (or their parents); when nobody was chosen yet, those of the team. */
	public function counts(array $match, array $players): bool {
		$some = false;
		$mine = false;
		$team = false;
		foreach ($this->lineup($match) as $p) {
			$some = $some || $p['picked'];
			$mine = $mine || ($p['picked'] && in_array($p['id'], $players, true));
			$team = $team || in_array($p['id'], $players, true);
		}
		return $some ? $mine : $team;
	}

	/**
	 * One step of counting. $was = the points as this phone knew them: when another phone counted meanwhile, nothing is written.
	 * $points null = take this game away.
	 */
	public function count(string $match, int $number, ?string $was, ?string $points, string $ours, string $theirs, int $best, string $who): void {
		$m = $this->match($match);
		if ($m['data']['date'] !== Books::today()) {
			throw new \InvalidArgumentException('Live tellen kan alleen op de dag van de wedstrijd.');
		}
		$key = ['match' => $match, 'number' => $number];
		if ($points === null) {
			$r = $this->store->record('ic_live', Fields::keyId(['match', 'number'], $key));
			$r !== null && $this->store->forget($r);
			return;
		}
		if (!in_array($best, [3, 5, 7], true) || !preg_match('/^[wl]{0,400}$/D', $points) || self::score($points, $best)['used'] !== strlen($points)) {
			throw new \InvalidArgumentException('Deze stand klopt niet.');
		}
		$this->put('ic_live', $key, ['ours' => $ours, 'theirs' => $theirs, 'best' => $best, 'points' => $points], $who, static function (?array $now) use ($was): void {
			if (($now === null ? null : $now['points'] ?? '') !== $was) {
				throw new \InvalidArgumentException('Iemand anders telt deze partij ook. Dit is de laatste stand.');
			}
		});
	}

	/** What was counted live is of no use once the federation has the result. */
	public function purge(): void {
		foreach ($this->store->records('ic_live') as $r) {
			$m = $this->store->record('ic_match', $r['data']['match']);
			if ($m === null || $m['data']['date'] < (new \DateTimeImmutable(Books::today()))->modify('-30 days')->format('Y-m-d')) {
				$this->store->forget($r);
			}
		}
	}

	// --- for members and parents ---------------------------------------------------------------
	/** @param list<array> $people see Door::people(); $decides: whether this visitor may see what trainers wrote about them */
	public function mine(array $people, callable $decides, int $days = 28): array {
		$ids = array_map(static fn (array $m) => $m['r']['uuid'], $people);
		return ['trainings' => $this->on('training_group') ? $this->myTrainings($people, $days) : [], 'competition' => $this->on('ic_team') ? $this->myCompetition($ids) : null,
			'follow' => $this->myFollow(array_values(array_filter($people, $decides)))];
	}

	private function myTrainings(array $people, int $days): array {
		$groups = array_column(array_map(static fn (array $r) => ['id' => $r['uuid']] + $r['data'], $this->live('training_group')), null, 'id');
		$in = [];
		foreach ($this->live('training_member') as $r) {
			$in[$r['data']['group']][$r['data']['player']] = true;
		}
		$until = (new \DateTimeImmutable(Books::today()))->modify("+$days days")->format('Y-m-d');
		$out = [];
		foreach ($this->live('training') as $r) {
			$t = $r['data'];
			$free = !empty($groups[$t['group']]['free']);
			$mine = $free ? $people : array_values(array_filter($people, static fn (array $m) => isset($in[$t['group']][$m['r']['uuid']])));
			if ($mine === [] || $t['date'] < Books::today() || $t['date'] > $until || empty($groups[$t['group']]['active'])) {
				continue;
			}
			$keys = array_map(static fn (array $m) => Fields::keyId(['training', 'player'], ['training' => $r['uuid'], 'player' => $m['r']['uuid']]), $mine);
			$out[] = [['id' => $r['uuid'], 'group' => $groups[$t['group']]['name'], 'trainer' => $groups[$t['group']]['trainer'] ?? null, 'note' => $groups[$t['group']]['note'] ?? null, 'day' => $t['date'], 'start' => $t['start_time'], 'end' => $t['end_time'] ?? null, 'location' => $t['location'] ?? null, 'cancelled' => !empty($t['cancelled']), 'plan' => $t['plan'] ?? null]
				+ ($free ? ['free' => true, 'places' => $groups[$t['group']]['places'] ?? null] : []), $mine, $keys];
		}
		$comers = array_filter($out, static fn (array $x) => isset($x[0]['free'])) === [] ? [] : $this->comers();
		$known = $this->store->some('training_presence', array_merge([], ...array_column($out, 2)));
		foreach ($out as &$x) {
			if (isset($x[0]['free'])) {
				$x[0]['coming'] = count($comers[$x[0]['id']] ?? []);
			}
			foreach ($x[1] as $n => $m) {
				$d = $known[$x[2][$n]]['data'] ?? [];
				$gone = isset($d['reply']) || isset($x[0]['free']) ? null : $this->away->on($m['r']['uuid'], $x[0]['day'], 'training');
				$x[0]['mine'][] = ['player' => $m['r']['uuid'], 'first' => $m['r']['data']['first_name'], 'reply' => $d['reply'] ?? ($gone === null ? null : 'no'), 'reason' => $d['reason'] ?? $gone['note'] ?? null, 'away' => $gone !== null];
			}
			$x = $x[0];
		}
		unset($x);
		usort($out, static fn (array $a, array $b) => [$a['day'], $a['start']] <=> [$b['day'], $b['start']]);
		return $out;
	}

	private function myCompetition(array $ids): ?array {
		$season = $this->season();
		if ($season === null) {
			return null;
		}
		$mine = [];
		foreach ($this->squads->all() as $team => $list) {
			foreach (array_intersect($ids, array_map('strval', array_keys($list))) as $player) {
				$mine[$team][] = $player;
			}
		}
		$tables = [];
		foreach ($this->live('ic_table') as $r) {
			$tables[$r['data']['division_id']] = json_decode((string)$r['data']['rows'], true) ?: [];
		}
		$picks = [];
		foreach ($this->live('ic_pick') as $r) {
			if (in_array($r['data']['player'], $ids, true)) {
				$picks[$r['data']['match']][$r['data']['player']] = $r['data'];
			}
		}
		$teams = [];
		foreach ($this->live('ic_team') as $r) {
			if ($r['data']['season'] === $season) {
				$teams[$r['uuid']] = ['id' => $r['uuid'], 'name' => $r['data']['name'], 'division' => $r['data']['division'], 'mine' => isset($mine[$r['uuid']]), 'table' => $tables[$r['data']['division_id']] ?? [], 'matches' => []];
			}
		}
		foreach ($this->live('ic_match') as $r) {
			$d = $r['data'];
			if (!isset($teams[$d['team']])) {
				continue;
			}
			$about = [];
			$known = Lineup::published($d);
			$ahead = $d['score_home'] === null && $d['date'] >= Books::today();
			foreach (array_unique([...$mine[$d['team']] ?? [], ...array_intersect($known, $ids), ...($ahead ? array_filter($ids, fn (string $p) => $this->squads->may($d['team'], $p)) : [])]) as $player) {
				$p = $picks[$r['uuid']][$player] ?? [];
				$gone = isset($p['reply']) || isset($p['answer']) ? null : $this->away->on($player, $d['date'], 'match');
				$about[] = ['player' => $player, 'reply' => $p['reply'] ?? ($gone === null ? null : 'no'), 'note' => $p['note'] ?? $gone['note'] ?? null, 'away' => $gone !== null, 'picked' => in_array($player, $known, true), 'answer' => $p['answer'] ?? null, 'team' => in_array($player, $mine[$d['team']] ?? [], true)];
			}
			$teams[$d['team']]['matches'][] = ['id' => $r['uuid'], 'day' => $d['date'], 'time' => $d['start_time'], 'home' => $d['home'], 'home_team' => $d['home_team'], 'away_team' => $d['away_team'], 'venue' => $d['venue'],
				'score' => $d['score_home'] === null ? null : [$d['score_home'], $d['score_away']], 'score_note' => $d['score_note'], 'going' => $d['score_home'] !== null && $d['date'] === Books::today() && empty($d['final']), 'lines' => $d['lines'] !== null, 'known' => $known !== [], 'note' => isset($mine[$d['team']]) || array_filter($about, static fn (array $a) => $a['picked'] || $a['reply'] === 'yes') !== [] ? $d['note'] : null, 'mine' => $about];
		}
		foreach ($teams as &$t) {
			usort($t['matches'], static fn (array $a, array $b) => [$a['day'], $a['time']] <=> [$b['day'], $b['time']]);
			// Who plays in the next match, as far as it was made known.
			foreach ($t['matches'] as &$m) {
				if ($m['score'] === null && $m['day'] >= Books::today()) {
					// Only for who has to do with it: in the team, in the line-up, or signed up.
					if (!$t['mine'] && array_filter($m['mine'], static fn (array $a) => $a['picked'] || in_array($a['reply'], ['yes', 'maybe'], true)) === []) {
						break;
					}
					$who = $this->lineup($this->match($m['id']));
					$m['who'] = array_values(array_map(static fn (array $x) => ['id' => $x['id'], 'name' => $x['name'], 'answer' => $x['answer'] ?? ($x['reply'] === 'no' ? 'no' : null)], array_filter($who, static fn (array $x) => $x['picked'])));
					$m['can'] = ['yes' => [], 'maybe' => [], 'no' => [], 'none' => []];
					foreach ($who as $x) {
						$m['can'][$x['answer'] ?? $x['reply'] ?? 'none'][] = $x['name'];
					}
					break;
				}
			}
			unset($m);
		}
		unset($t);
		usort($teams, static fn (array $a, array $b) => [!$a['mine'], $a['name'], $a['division']] <=> [!$b['mine'], $b['name'], $b['division']]);
		return ['season' => $season, 'teams' => $teams];
	}

	/** How a player sees it: one for each day, so a second one on the same day takes its place. @param array<string, mixed> $v */
	public function self(string $player, array $v, string $who): void {
		$p = $this->on('self_view') ? $this->store->part('self_view') : throw new \InvalidArgumentException('Dit kan nu niet.');
		$set = [];
		foreach (['technique', 'physical', 'mental', 'behaviour'] as $n) {
			$x = $v[$n] ?? null;
			if ($x !== null && (!is_int($x) || $x < 1 || $x > 5)) {
				throw new \InvalidArgumentException('Kies van 1 tot 5.');
			}
			$set[$n] = $x;
		}
		$set['note'] = Kit::text(is_string($v['note'] ?? null) ? $v['note'] : '', 1000, 'je tekst');
		if (array_filter($set, static fn (mixed $x) => $x !== null) === []) {
			throw new \InvalidArgumentException('Vul minstens één ding in.');
		}
		$key = ['player' => $player, 'day' => Books::today()];
		$id = Fields::keyId($p['key_fields'], $key);
		$r = $this->store->record('self_view', $id);
		$values = ['data' => Fields::pick($p['fields'], $key + $set), 'deleted_at' => null, 'changed_at' => Store::now(), 'changed_by' => $who];
		$r === null ? $this->store->addRecord(['part' => 'self_view', 'uuid' => $id] + $values) : $this->store->setRecord($r, $values);
	}

	private function myFollow(array $people): array {
		$out = [];
		$rows = [];
		foreach (['assessment', 'goal', 'injury', 'fit_result', 'self_view'] as $part) {
			$rows[$part] = $people !== [] && $this->on($part) ? array_column($this->live($part), 'data') : [];
		}
		$points = $people !== [] && $this->on('ic_team') ? array_column($this->live('ic_points'), 'data') : [];
		$tests = $rows['fit_result'] === [] ? [] : array_column(array_map(static fn (array $r) => ['id' => $r['uuid']] + $r['data'], $this->live('fit_test')), null, 'id');
		$trains = $people !== [] && $this->on('self_view') ? array_column(array_column($this->live('training_member'), 'data'), 'player', 'player') : [];
		$rated = $this->on('drill_rating');
		foreach ($people as $m) {
			$id = $m['r']['uuid'];
			$of = static fn (string $part, callable $f): array => array_values(array_filter($rows[$part], static fn (array $d) => $d['player'] === $id && $f($d)));
			$pick = static fn (array $list, array $names): array => array_map(static fn (array $d) => array_intersect_key($d, array_flip($names)), $list);
			$mine = array_values(array_filter($points, static fn (array $d) => $d['player'] === $id));
			usort($mine, static fn (array $a, array $b) => $a['date'] <=> $b['date']);
			$seen = $of('assessment', static fn (array $d) => !empty($d['shared']));
			usort($seen, static fn (array $a, array $b) => $b['day'] <=> $a['day']);
			$done = [];
			foreach ($of('fit_result', static fn (array $d) => isset($tests[$d['test']])) as $d) {
				$done[$d['test']][] = ['day' => $d['day'], 'value' => $d['value']];
			}
			$fit = [];
			foreach ($done as $t => $list) {
				usort($list, static fn (array $a, array $b) => $a['day'] <=> $b['day']);
				$fit[] = ['name' => $tests[$t]['name'], 'unit' => $tests[$t]['unit'] ?? null, 'lower' => !empty($tests[$t]['lower']), 'list' => array_slice($list, -10)];
			}
			usort($fit, static fn (array $a, array $b) => strcasecmp($a['name'], $b['name']));
			$self = $of('self_view', static fn () => true);
			usort($self, static fn (array $a, array $b) => $b['day'] <=> $a['day']);
			$out[$id] = ['advice' => $rated && (isset($trains[$id]) || $seen !== [] || $self !== []), 'tests' => $fit, 'self' => isset($trains[$id]) || $seen !== [] || $self !== [] ? ($pick(array_slice($self, 0, 1), ['day', 'technique', 'physical', 'mental', 'behaviour', 'note'])[0] ?? []) : null, 'assessments' => $pick(array_slice($seen, 0, 6), ['day', 'author', 'technique', 'physical', 'mental', 'behaviour', 'strengths', 'next']), 'goals' => $pick($of('goal', static fn (array $d) => !empty($d['shared']) && $d['status'] !== 'dropped'), ['title', 'target_date', 'status', 'note']),
				'injuries' => $pick($of('injury', static fn (array $d) => $d['status'] === 'active'), ['what', 'start_date', 'expected_return', 'training']), 'points' => $pick(array_slice($mine, -30), ['date', 'points']), 'figures' => $this->on('ic_team') && !empty($m['r']['data']['member_number'])];
		}
		return $out;
	}
}
