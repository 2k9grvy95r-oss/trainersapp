<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

/** The club in figures over one season (July to June), and the matches of one week. Counted from what is there; nothing of it is kept. */
class Report {
	private const AGES = [[0, 'Jonger dan 12'], [12, '12 tot 17'], [18, '18 tot 39'], [40, '40 tot 59'], [60, '60 en ouder']];

	public function __construct(private Kit $kit) {
	}

	private static function count(array $list): array {
		$out = [];
		foreach ($list as $x) {
			$out[$x] = ($out[$x] ?? 0) + 1;
		}
		return array_map(static fn (string|int $k, int $n) => [(string)$k, $n], array_keys($out), $out);
	}

	/** @param callable(string): bool $may whether the asker sees a part */
	public function season(int $year, callable $may): array {
		if ($year < 2000 || $year > 2100) {
			throw new \InvalidArgumentException('Kies een seizoen.');
		}
		$from = "$year-07-01";
		$until = ($year + 1) . '-06-30';
		$in = static fn (?string $d): bool => $d !== null && $d >= $from && $d <= $until;
		$out = ['year' => $year, 'members' => $this->members($in, $may)];
		if ($may('training_group') && $this->kit->on('training_group')) {
			$out['groups'] = $this->groups($in);
		}
		if ($may('ic_team') && $this->kit->on('ic_team')) {
			$out['teams'] = $this->teams($in);
		}
		if ($may('volunteer_event') && $this->kit->on('volunteer_event')) {
			$out['events'] = $this->events($in);
		}
		return $out;
	}

	private function members(callable $in, callable $may): array {
		$cards = array_column(array_column($this->kit->live('member_card'), 'data'), null, 'player');
		$options = static fn (?array $p, string $name): array => array_column(array_column($p['fields'] ?? [], 'options', 'name')[$name] ?? [], 1, 0);
		$kinds = $options($this->kit->part('player'), 'membership');
		$today = new \DateTimeImmutable(Books::today());
		$ages = array_fill_keys(array_column(self::AGES, 1), 0);
		$unknown = 0;
		$sexes = $kind = [];
		$new = 0;
		$live = array_filter($this->kit->live('player'), static fn (array $r) => !empty($r['data']['active']));
		foreach ($live as $r) {
			$card = $cards[$r['uuid']] ?? [];
			if (empty($r['data']['birth_date'])) {
				$unknown++;
			} else {
				$age = (new \DateTimeImmutable($r['data']['birth_date']))->diff($today)->y;
				$ages[array_slice(array_filter(self::AGES, static fn (array $a) => $age >= $a[0]), -1)[0][1]]++;
			}
			$sexes[] = ['m' => 'Man', 'f' => 'Vrouw', 'x' => 'X'][$card['sex'] ?? ''] ?? 'Niet ingevuld';
			$kind[] = $kinds[$r['data']['membership'] ?? $r['data']['member_status'] ?? ''] ?? 'Niet ingevuld';
			$new += $in($card['member_since'] ?? null) ? 1 : 0;
		}
		$rows = array_map(static fn (string $k, int $n) => [$k, $n], array_keys($ages), $ages);
		sort($sexes);
		sort($kind);
		return ['count' => count($live), 'new' => $new, 'left' => $may('member_past') ? count(array_filter($this->kit->live('member_past'), static fn (array $r) => $in($r['data']['left_on'] ?? null))) : null,
			'ages' => $unknown ? [...$rows, ['Niet ingevuld', $unknown]] : $rows, 'sexes' => self::count($sexes), 'kinds' => self::count($kind)];
	}

	/** Only trainings where someone filled in who was there. */
	private function groups(callable $in): array {
		$there = [];
		foreach ($this->kit->live('training_presence') as $r) {
			if (!empty($r['data']['status'])) {
				$there[$r['data']['training']][] = in_array($r['data']['status'], ['present', 'late'], true) ? 1 : 0;
			}
		}
		$members = array_count_values(array_column(array_column($this->kit->live('training_member'), 'data'), 'group'));
		$held = [];
		foreach ($this->kit->live('training') as $r) {
			$t = $r['data'];
			if ($in($t['date']) && $t['date'] <= Books::today() && empty($t['cancelled'])) {
				$held[$t['group']]['all'] = ($held[$t['group']]['all'] ?? 0) + 1;
				if (isset($there[$r['uuid']])) {
					$held[$t['group']]['rows'][] = $there[$r['uuid']];
				}
			}
		}
		$out = [];
		foreach ($this->kit->byId('training_group') as $id => $g) {
			$rows = $held[$id]['rows'] ?? [];
			if (!empty($g['data']['active']) || $rows !== []) {
				$all = array_merge([], ...$rows);
				$out[] = ['name' => $g['data']['name'], 'members' => $members[$id] ?? 0, 'held' => $held[$id]['all'] ?? 0, 'noted' => count($rows), 'average' => $rows === [] ? null : round(array_sum($all) / count($rows), 1), 'share' => $all === [] ? null : (int)round(100 * array_sum($all) / count($all))];
			}
		}
		usort($out, static fn (array $a, array $b) => strnatcasecmp($a['name'], $b['name']));
		return $out;
	}

	/** Who won, for us: 1, 0 or -1; null = not played. */
	private static function result(array $m): ?int {
		return $m['score_home'] === null ? null : ($m['home'] ? 1 : -1) * ($m['score_home'] <=> $m['score_away']);
	}

	private function teams(callable $in): array {
		$places = [];
		foreach ($this->kit->live('ic_table') as $r) {
			$rows = json_decode((string)$r['data']['rows'], true) ?: [];
			$places[$r['data']['division_id']] = [$rows, count($rows)];
		}
		$teams = $this->kit->byId('ic_team');
		$count = [];
		foreach ($this->kit->live('ic_match') as $r) {
			$x = $in($r['data']['date']) ? self::result($r['data']) : null;
			if ($x !== null) {
				$count[$r['data']['team']][$x] = ($count[$r['data']['team']][$x] ?? 0) + 1;
			}
		}
		$out = [];
		foreach ($count as $id => $n) {
			$t = $teams[$id]['data'] ?? null;
			if ($t !== null) {
				[$rows, $size] = $places[$t['division_id']] ?? [[], 0];
				$ours = array_values(array_filter($rows, static fn (array $x) => !empty($x['ours'])));
				$out[] = ['name' => $t['name'], 'division' => $t['division'], 'won' => $n[1] ?? 0, 'draw' => $n[0] ?? 0, 'lost' => $n[-1] ?? 0, 'place' => count($ours) === 1 ? [$ours[0]['pos'], $size] : null];
			}
		}
		usort($out, static fn (array $a, array $b) => [$a['name'], $a['division']] <=> [$b['name'], $b['division']]);
		return $out;
	}

	private function events(callable $in): array {
		$need = $have = $people = [];
		foreach ($this->kit->live('volunteer_need') as $r) {
			$need[$r['data']['event']] = ($need[$r['data']['event']] ?? 0) + $r['data']['needed'];
		}
		foreach ($this->kit->live('volunteer_signup') as $r) {
			$have[$r['data']['event']] = ($have[$r['data']['event']] ?? 0) + 1;
			$people[$r['data']['event']][mb_strtolower($r['data']['player'] ?? $r['data']['name'])] = true;
		}
		$out = [];
		foreach ($this->kit->live('volunteer_event') as $r) {
			$d = $r['data'];
			if (empty($d['template']) && $in($d['starts_on'])) {
				$out[] = ['title' => $d['title'], 'day' => $d['starts_on'], 'needed' => $need[$r['uuid']] ?? 0, 'filled' => $have[$r['uuid']] ?? 0, 'people' => count($people[$r['uuid']] ?? [])];
			}
		}
		usort($out, static fn (array $a, array $b) => $a['day'] <=> $b['day']);
		return $out;
	}

	/** Monday to Sunday, with what our own players won. */
	public function week(string $day): array {
		$d = \DateTimeImmutable::createFromFormat('!Y-m-d', $day);
		if ($d === false || $d->format('Y-m-d') !== $day) {
			throw new \InvalidArgumentException('Kies een week.');
		}
		$from = $d->modify('-' . ((int)$d->format('N') - 1) . ' days');
		$a = $from->format('Y-m-d');
		$b = $from->modify('+6 days')->format('Y-m-d');
		$teams = $this->kit->byId('ic_team');
		$out = [];
		foreach ($this->kit->live('ic_match') as $r) {
			$m = $r['data'];
			if ($m['date'] < $a || $m['date'] > $b || !isset($teams[$m['team']])) {
				continue;
			}
			$lines = json_decode((string)($m['lines'] ?? 'null'), true);
			$side = $m['home'] ? 'home' : 'away';
			$at = $m['home'] ? 'h' : 'a';
			$players = [];
			foreach ($lines[$side] ?? [] as $p) {
				$games = array_filter($lines['games'] ?? [], static fn (array $g) => $g[$at] === [$p['at']] && $g['hs'] !== $g['as']);
				if ($games !== []) {
					$players[] = ['name' => $p['name'], 'ranking' => $p['ranking'], 'played' => count($games), 'won' => count(array_filter($games, static fn (array $g) => ($g['hs'] > $g['as']) === (bool)$m['home']))];
				}
			}
			$out[] = ['id' => $r['uuid'], 'day' => $m['date'], 'time' => $m['start_time'], 'team' => $teams[$m['team']]['data']['name'], 'division' => $teams[$m['team']]['data']['division'], 'home' => (bool)$m['home'], 'home_team' => $m['home_team'], 'away_team' => $m['away_team'],
				'score' => $m['score_home'] === null ? null : [$m['score_home'], $m['score_away']], 'note' => $m['score_note'] ?? null, 'result' => self::result($m), 'players' => $players];
		}
		usort($out, static fn (array $x, array $y) => [$x['day'], $x['time'], $x['team']] <=> [$y['day'], $y['time'], $y['team']]);
		return ['from' => $a, 'until' => $b, 'matches' => $out];
	}
}
