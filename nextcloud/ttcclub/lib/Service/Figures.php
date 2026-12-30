<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

use OCA\TtcClub\AppInfo\Application;
use OCP\DB\QueryBuilder\IQueryBuilder;
use OCP\IAppConfig;
use OCP\IConfig;
use OCP\IDBConnection;
use Psr\Log\LoggerInterface;

/**
 * The games of our players at the federation, interclub and tournaments, of this season and all earlier ones.
 * A member is found by the number at the federation (member_number), never by name. What was read stays here,
 * also when the federation no longer gives it. Read in small steps by the background job, see step().
 */
class Figures {
	private const FIELDS = ['day', 'kind', 'opponent', 'name', 'ranking', 'club', 'label', 'home', 'won', 'sets_for', 'sets_against', 'sets'];
	private const NUMBERS = ['home', 'won', 'sets_for', 'sets_against'];

	public function __construct(private Store $store, private Vttl $vttl, private IDBConnection $db, private IAppConfig $config, private IConfig $system, private LoggerInterface $logger, private VttlPlan $plan) {
	}

	public function open(): bool {
		return $this->on();
	}

	private function on(): bool {
		return $this->vttl->club() !== '' && !empty($this->store->part('ic_team')['enabled']) && $this->store->part('ic_season') !== null;
	}

	// --- reading -------------------------------------------------------------------------------
	/** {club, seasons: {27: "2026-2027"}, now: 27, first: 8, at, done: [26, 25…]} */
	private function state(): array {
		$s = json_decode($this->config->getValueString(Application::ID, 'figures'), true) ?: [];
		return ($s['club'] ?? null) === $this->vttl->club() ? $s : ['club' => $this->vttl->club(), 'seasons' => [], 'now' => 0, 'first' => 0, 'at' => 0, 'done' => []];
	}

	private function keep(array $s): void {
		$this->config->setValueString(Application::ID, 'figures', json_encode($s));
	}

	public function tick(): void {
		if (!$this->on() || $this->plan->get()['games']['on'] === 'never' || time() - $this->config->getValueInt(Application::ID, 'figures_failed') < 3600) {
			return;
		}
		try {
			$until = time() + 25;
			do {
				$left = $this->step();
			} while ($left > 0 && time() < $until);
		} catch (\RuntimeException $e) {
			$this->config->setValueInt(Application::ID, 'figures_failed', time());
			$this->logger->warning('Figures: ' . $e->getMessage(), ['app' => Application::ID]);
		}
	}

	/** Our members with a number: number => record. */
	private function ours(): array {
		$out = [];
		foreach ($this->store->records('player') as $r) {
			if ($r['deleted_at'] === null && !empty($r['data']['active']) && self::number($r['data']) !== null) {
				$out[self::number($r['data'])] = $r;
			}
		}
		return $out;
	}

	private static function number(array $player): ?string {
		$n = trim((string)($player['member_number'] ?? ''));
		return preg_match('/^\d{3,12}$/', $n) ? $n : null;
	}

	/**
	 * One question to the federation. Returns how many are left; 0 = all is here.
	 * @throws \RuntimeException with a text for the user
	 */
	public function step(): int {
		if (!$this->on()) {
			return 0;
		}
		if (!$this->store->lock('ic_season', 180)) {
			throw new \RuntimeException('De cijfers worden al opgehaald. Kijk over enkele minuten opnieuw.');
		}
		try {
			function_exists('set_time_limit') && @set_time_limit(180);
			return $this->next();
		} finally {
			$this->store->unlock('ic_season');
		}
	}

	private function next(): int {
		$s = $this->state();
		$again = $s['at'] === 0 || $this->plan->due('games', $s['at']);
		if ($again) {
			$got = $this->vttl->ask('GetSeasons');
			$s['seasons'] = [];
			foreach (Vttl::many($got, 'SeasonEntries') as $x) {
				$s['seasons'][(int)Vttl::one($x, 'Season')] = Vttl::one($x, 'Name') ?? '';
				if (Vttl::one($x, 'IsCurrent') === 'true') {
					$s['now'] = (int)Vttl::one($x, 'Season');
				}
			}
			if (!isset($s['seasons'][$s['now']])) {
				throw new \RuntimeException('De federatie gaf geen seizoen.');
			}
			$s['done'] = array_values(array_diff($s['done'], [$s['now']])); // when a season ends it is read once more, as a whole
			$this->keep($s);
		}
		$ours = $this->ours();
		if ($ours === []) {
			return 0;
		}
		if ($again) {
			$this->season($s['now'], $ours);
			$s['at'] = time();
			$this->keep($s);
			return $this->left($s, $ours);
		}
		foreach ($this->earlier($s) as $nr) {
			if ($this->season($nr, $ours)) {
				$s['done'][] = $nr;
			} else {
				$s['first'] = $nr + 1; // nothing is known of that season, so nothing of earlier ones
			}
			$this->keep($s);
			return $this->left($s, $ours);
		}
		foreach ($this->missing($s, $ours) as [$nr, $number]) { // was at another club then, or is new here
			$got = Vttl::many($this->vttl->ask('GetMembers', ['UniqueIndex' => $number, 'Season' => $nr, 'WithResults' => 'true']), 'MemberEntries')[0] ?? null;
			$this->save($ours[$number]['uuid'], $nr, (string)$number, $got, []);
			break;
		}
		return $this->left($s, $ours);
	}

	/** @return list<int> earlier seasons to read for the whole club, the latest first */
	private function earlier(array $s): array {
		$out = array_filter(array_keys($s['seasons']), static fn (int $nr) => $nr < $s['now'] && $nr >= $s['first'] && !in_array($nr, $s['done'], true));
		rsort($out);
		return $out;
	}

	/** @return list<array{int, string}> */
	private function missing(array $s, array $ours): array {
		$here = [];
		foreach ($this->store->records('ic_season') as $r) {
			$here[$r['data']['player']][$r['data']['season']] = $r['data']['number'];
		}
		$out = [];
		for ($nr = $s['now']; $nr >= max(1, $s['first']); $nr--) {
			foreach ($ours as $number => $r) {
				if (isset($s['seasons'][$nr]) && ($here[$r['uuid']][$nr] ?? null) !== (string)$number) {
					$out[] = [$nr, (string)$number];
				}
			}
		}
		return $out;
	}

	private function left(array $s, array $ours): int {
		$open = count($this->earlier($s));
		return $open > 0 ? $open + 1 : count($this->missing($s, $ours));
	}

	/** All members of the club in one season. False when the federation knows nothing of it. */
	private function season(int $nr, array $ours): bool {
		$members = Vttl::many($this->vttl->ask('GetMembers', ['Club' => $this->vttl->club(), 'Season' => $nr, 'WithResults' => 'true']), 'MemberEntries');
		if ($members === []) {
			return false;
		}
		$found = [];
		foreach ($members as $m) {
			$number = Vttl::one($m, 'UniqueIndex') ?? '';
			if (isset($ours[$number])) {
				$found[$number] = $m;
			}
		}
		unset($members);
		$points = $found === [] ? [] : $this->points($nr, $found);
		foreach ($found as $number => $m) {
			$this->save($ours[$number]['uuid'], $nr, (string)$number, $m, $points);
		}
		return true;
	}

	/** The points of every set of our interclub games: "match|our player|opponent" => [at home, sets]. */
	private function points(int $nr, array $found): array {
		$out = [];
		foreach (Vttl::many($this->vttl->ask('GetMatches', ['Club' => $this->vttl->club(), 'Season' => $nr, 'WithDetails' => 'true']), 'TeamMatchesEntries') as $m) {
			$l = Vttl::lines($m['MatchDetails'][0] ?? null);
			foreach ($l['games'] ?? [] as $g) {
				if (count($g['h']) !== 1 || count($g['a']) !== 1) {
					continue;
				}
				$h = array_column($l['home'], 'id', 'at')[$g['h'][0]] ?? null;
				$a = array_column($l['away'], 'id', 'at')[$g['a'][0]] ?? null;
				$id = Vttl::one($m, 'MatchId');
				if ($h === null || $a === null) {
					continue;
				}
				if (isset($found[$h])) {
					$out["$id|$h|$a"] = [1, $g['sets']];
				}
				if (isset($found[$a])) {
					$out["$id|$a|$h"] = [0, array_map(static fn (string $x) => implode('-', array_reverse(explode('-', $x))), $g['sets'])];
				}
			}
		}
		return $out;
	}

	/** The games of one member in one season. A shorter answer than what is here takes nothing away, a correction does. */
	private function save(string $player, int $nr, string $number, ?array $m, array $points): void {
		$new = [];
		$times = [];
		foreach (Vttl::many($m, 'ResultEntries') as $r) {
			$kind = Vttl::one($r, 'CompetitionType') === 'T' ? 'T' : 'C';
			$day = Vttl::one($r, 'Date');
			$opponent = Vttl::one($r, 'UniqueIndex');
			if ($day === null || !preg_match('/^\d{4}-\d\d-\d\d$/', $day)) {
				continue;
			}
			$match = Vttl::one($r, 'MatchId');
			$label = $kind === 'T' ? implode(', ', array_filter([Vttl::one($r, 'TournamentName'), Vttl::one($r, 'TournamentSerieName')])) : $match;
			[$home, $sets] = $points["$match|$number|$opponent"] ?? [null, []];
			$is = "$day|$kind|$opponent|$label";
			$times[$is] = ($times[$is] ?? 0) + 1;
			$cut = static fn (?string $v, int $max): ?string => $v === null || $v === '' ? null : mb_substr($v, 0, $max);
			$count = static fn (string $n): ?int => Vttl::one($r, $n) === null ? null : (int)Vttl::one($r, $n);
			$new[md5("$is|{$times[$is]}")] = ['day' => $day, 'kind' => $kind, 'opponent' => $cut($opponent, 20), 'name' => $cut(trim(Vttl::name(Vttl::one($r, 'FirstName')) . ' ' . Vttl::name(Vttl::one($r, 'LastName'))), 120),
				'ranking' => $cut(Vttl::one($r, 'Ranking'), 8), 'club' => $cut(Vttl::one($r, 'Club'), 120), 'label' => $cut($label, 250), 'home' => $home, 'won' => Vttl::one($r, 'Result') === 'V' ? 1 : 0,
				'sets_for' => $count('SetFor'), 'sets_against' => $count('SetAgainst'), 'sets' => $cut(implode(',', $sets), 120)];
		}
		$id = Fields::keyId(['player', 'season'], ['player' => $player, 'season' => $nr]);
		$this->db->beginTransaction();
		try {
			$was = $this->store->record('ic_season', $id)['data'] ?? null;
			if ($was !== null && $was['number'] !== $number) { // the number was wrong: these are the games of someone else
				$this->drop($player, $nr);
			}
			$old = [];
			foreach ($this->rows($player, $nr) as $r) {
				$old[$r['hash']] = $r;
			}
			foreach ($new as $hash => $g) {
				if (isset($old[$hash]) && $g['sets'] === null && $old[$hash]['sets'] !== null && $g['sets_for'] === $old[$hash]['sets_for'] && $g['sets_against'] === $old[$hash]['sets_against']) {
					$g['sets'] = $old[$hash]['sets'];
					$g['home'] = $old[$hash]['home'];
				}
				$this->write($player, $nr, $hash, $g, $old[$hash] ?? null);
			}
			$gone = array_diff_key($old, $new);
			if ($gone !== [] && count($new) >= 0.8 * count($old)) {
				foreach ($gone as $r) {
					$this->drop($player, $nr, $r['hash']);
				}
			}
			$all = $this->rows($player, $nr);
			$sum = static fn (string $f): int => (int)array_sum(array_column($all, $f));
			$this->vttl->put('ic_season', $id, ['player' => $player, 'season' => $nr, 'number' => $number, 'played' => count($all), 'won' => $sum('won'), 'sets_won' => $sum('sets_for'), 'sets_lost' => $sum('sets_against')]
				+ ($m === null ? ['name' => $was !== null && $was['number'] === $number ? $was['name'] : null, 'ranking' => $was !== null && $was['number'] === $number ? $was['ranking'] : null]
					: ['name' => trim(Vttl::name(Vttl::one($m, 'FirstName')) . ' ' . Vttl::name(Vttl::one($m, 'LastName'))), 'ranking' => mb_substr(Vttl::one($m, 'Ranking') ?? '', 0, 8) ?: null]));
			$this->db->commit();
		} catch (\Throwable $e) {
			$this->db->rollBack();
			throw $e;
		}
	}

	// --- the table -----------------------------------------------------------------------------
	private function rows(string $player, ?int $season = null): array {
		$q = $this->db->getQueryBuilder();
		$q->select('*')->from('ttcclub_game')->where($q->expr()->eq('player', $q->createNamedParameter($player)));
		if ($season !== null) {
			$q->andWhere($q->expr()->eq('season', $q->createNamedParameter($season, IQueryBuilder::PARAM_INT)));
		}
		$got = $q->orderBy('day', 'DESC')->addOrderBy('id', 'DESC')->executeQuery();
		$out = [];
		while ($r = $got->fetch()) {
			foreach (['season', ...self::NUMBERS] as $n) {
				$r[$n] = $r[$n] === null ? null : (int)$r[$n];
			}
			$out[] = $r;
		}
		$got->closeCursor();
		return $out;
	}

	private function write(string $player, int $nr, string $hash, array $g, ?array $old): void {
		if ($old !== null && array_intersect_key($old, $g) == $g) {
			return;
		}
		$q = $this->db->getQueryBuilder();
		$v = static fn (string $n) => $q->createNamedParameter($g[$n], $g[$n] === null ? IQueryBuilder::PARAM_NULL : (is_int($g[$n]) ? IQueryBuilder::PARAM_INT : IQueryBuilder::PARAM_STR));
		if ($old === null) {
			$q->insert('ttcclub_game')->values(['player' => $q->createNamedParameter($player), 'season' => $q->createNamedParameter($nr, IQueryBuilder::PARAM_INT), 'hash' => $q->createNamedParameter($hash)] + array_combine(self::FIELDS, array_map($v, self::FIELDS)));
		} else {
			$q->update('ttcclub_game')->where($q->expr()->eq('id', $q->createNamedParameter((int)$old['id'], IQueryBuilder::PARAM_INT)));
			foreach (self::FIELDS as $n) {
				$q->set($n, $v($n));
			}
		}
		$q->executeStatement();
	}

	private function drop(string $player, int $nr, ?string $hash = null): void {
		$q = $this->db->getQueryBuilder();
		$q->delete('ttcclub_game')->where($q->expr()->eq('player', $q->createNamedParameter($player)))->andWhere($q->expr()->eq('season', $q->createNamedParameter($nr, IQueryBuilder::PARAM_INT)));
		if ($hash !== null) {
			$q->andWhere($q->expr()->eq('hash', $q->createNamedParameter($hash)));
		}
		$q->executeStatement();
	}

	// --- looking -------------------------------------------------------------------------------
	/** The seasons of one member with every game. Nothing when the number on the card changed and the games are not read again yet. */
	public function player(string $id): array {
		$p = $this->store->record('player', $id);
		if ($p === null || $p['deleted_at'] !== null) {
			throw new \InvalidArgumentException('Dit lid is er niet meer.');
		}
		$s = $this->state();
		$number = self::number($p['data']);
		$seasons = [];
		foreach ($this->store->records('ic_season') as $r) {
			$d = $r['data'];
			if ($d['player'] === $id && $d['number'] === $number && ($d['name'] !== null || $d['played'] > 0)) {
				$seasons[$d['season']] = ['nr' => $d['season'], 'name' => $s['seasons'][$d['season']] ?? sprintf('%d-%d', 1999 + $d['season'], 2000 + $d['season']), 'ranking' => $d['ranking']];
			}
		}
		krsort($seasons);
		$games = [];
		foreach ($number === null ? [] : $this->rows($id) as $r) {
			if (isset($seasons[$r['season']])) {
				$games[] = array_intersect_key($r, array_flip(['season', ...self::FIELDS]));
			}
		}
		$points = array_values(array_filter(array_column($this->store->records('ic_points'), 'data'), static fn (array $d) => $d['player'] === $id));
		usort($points, static fn (array $a, array $b) => $a['date'] <=> $b['date']);
		return ['first' => $p['data']['first_name'], 'name' => trim($p['data']['first_name'] . ' ' . $p['data']['last_name']), 'number' => $number, 'ranking' => $p['data']['ranking'] ?? null, 'now' => $s['now'], 'seasons' => array_values($seasons), 'games' => $games,
			'points' => array_map(static fn (array $d) => ['date' => $d['date'], 'points' => $d['points']], $points)];
	}

	/** The last season with games in short: how many, how many won, and the last five. */
	public function short(string $id): ?array {
		$p = $this->player($id);
		if ($p['games'] === []) {
			return null;
		}
		$nr = max(array_column($p['games'], 'season'));
		$games = array_values(array_filter($p['games'], static fn (array $g) => $g['season'] === $nr));
		return ['season' => array_column($p['seasons'], 'name', 'nr')[$nr], 'now' => $nr === $p['now'], 'ranking' => $nr === $p['now'] && $p['ranking'] !== null ? $p['ranking'] : (array_column($p['seasons'], 'ranking', 'nr')[$nr] ?? null), 'played' => count($games), 'won' => count(array_filter($games, static fn (array $g) => (bool)$g['won'])),
			'last' => array_map(static fn (array $g) => ['day' => $g['day'], 'name' => $g['name'], 'won' => (bool)$g['won'], 'sets' => $g['sets_for'] === null ? null : [$g['sets_for'], $g['sets_against']]], array_slice($games, 0, 5))];
	}

	/** The games of this season are asked again; earlier seasons are not, for they no longer change. */
	public function again(): void {
		$this->config->setValueInt(Application::ID, 'figures_failed', 0);
		$this->keep(['at' => 0] + $this->state());
	}

	/** What came from the federation, how much of it, when, and in which table of the database it stands. */
	public function kept(): array {
		$q = $this->db->getQueryBuilder();
		$games = (int)$q->select($q->func()->count('*'))->from('ttcclub_game')->executeQuery()->fetchOne();
		$s = $this->state();
		$v = $this->vttl->state();
		$prefix = $this->system->getSystemValueString('dbtableprefix', 'oc_');
		$rows = [];
		foreach (['ic_team' => 'Ploegen', 'ic_match' => 'Wedstrijden, met opstelling en uitslag', 'ic_table' => 'Rangschikkingen', 'ic_points' => 'Punten van onze spelers', 'ic_index' => 'Plaats op de sterktelijst', 'ic_season' => 'Klassement en totalen per seizoen'] as $part => $what) {
			$live = array_filter($this->store->records($part), static fn (array $r) => $r['deleted_at'] === null && ($part !== 'ic_season' || $r['data']['name'] !== null));
			$rows[] = ['what' => $what, 'count' => count($live), 'at' => $part === 'ic_season' ? ($s['at'] ?: null) : (in_array($part, ['ic_points', 'ic_index'], true) ? $v['points_at'] : $v['at']), 'table' => $prefix . 'ttcclub_record'];
		}
		$rows[] = ['what' => 'Elke partij van onze spelers', 'count' => $games, 'at' => $s['at'] ?: null, 'table' => $prefix . 'ttcclub_game'];
		$ours = $this->ours();
		$seasons = array_filter(array_map(static fn (int $nr) => $s['seasons'][$nr] ?? null, $s['done']));
		sort($seasons);
		return ['rows' => $rows, 'since' => $seasons[0] ?? null, 'left' => !$this->on() || $ours === [] ? 0 : ($s['at'] === 0 ? null : $this->left($s, $ours)), 'members' => count($ours)];
	}

	/** Everyone in one season, and what is wrong with the numbers. */
	public function all(int $nr): array {
		$s = $this->state();
		$nr = isset($s['seasons'][$nr]) ? $nr : $s['now'];
		$by = $points = $with = [];
		foreach ($this->store->records('ic_season') as $r) {
			$by[$r['data']['player']][$r['data']['season']] = $r['data'];
			if ($r['data']['played'] > 0) {
				$with[$r['data']['season']] = true;
			}
		}
		foreach ($this->store->records('ic_points') as $r) {
			$d = $r['data'];
			if (($points[$d['player']]['date'] ?? '') < $d['date']) {
				$points[$d['player']] = $d;
			}
		}
		$rows = $check = [];
		$used = [];
		foreach ($this->store->records('player') as $r) {
			if ($r['deleted_at'] === null && !empty($r['data']['active']) && self::number($r['data']) !== null) {
				$used[self::number($r['data'])] = ($used[self::number($r['data'])] ?? 0) + 1;
			}
		}
		foreach ($this->store->records('player') as $r) {
			$p = $r['data'];
			if ($r['deleted_at'] !== null || empty($p['active'])) {
				continue;
			}
			$number = self::number($p);
			$here = array_filter($by[$r['uuid']] ?? [], static fn (array $d) => $d['number'] === $number);
			$d = $here[$nr] ?? null;
			$rows[] = ['id' => $r['uuid'], 'ranking' => $nr === $s['now'] ? $p['ranking'] ?? $d['ranking'] ?? null : $d['ranking'] ?? null, 'points' => $nr === $s['now'] ? $points[$r['uuid']]['points'] ?? null : null] + array_combine(['played', 'won', 'sets_won', 'sets_lost'], array_map(static fn (string $n) => $d[$n] ?? 0, ['played', 'won', 'sets_won', 'sets_lost']));
			krsort($here);
			$known = array_values(array_filter(array_column($here, 'name')))[0] ?? null;
			if ($number === null) {
				$check[] = ['id' => $r['uuid'], 'what' => trim((string)($p['member_number'] ?? '')) === '' ? 'none' : 'odd', 'number' => $p['member_number'] ?? null, 'name' => null];
			} elseif ($used[$number] > 1) {
				$check[] = ['id' => $r['uuid'], 'what' => 'double', 'number' => $number, 'name' => $known];
			} elseif ($known !== null && !self::same($known, $p['first_name'] . ' ' . $p['last_name'])) {
				$check[] = ['id' => $r['uuid'], 'what' => 'other', 'number' => $number, 'name' => $known];
			} elseif ($known === null && isset($here[$s['now']]) && $this->earlier($s) === []) {
				$check[] = ['id' => $r['uuid'], 'what' => 'unknown', 'number' => $number, 'name' => null];
			}
		}
		krsort($with);
		$ours = $this->ours();
		return ['season' => $nr, 'seasons' => array_map(static fn (int $n) => [$n, $s['seasons'][$n] ?? (string)$n], array_keys($with + [$s['now'] => true])), 'at' => $s['at'] ?: null, 'left' => $this->on() && $ours !== [] ? ($s['at'] === 0 ? null : $this->left($s, $ours)) : 0, 'rows' => $rows, 'check' => $check];
	}

	/** Same person? A first name may be written in full on one side, and the order may differ: one word in common that is no particle is enough. */
	private static function same(string $a, string $b): bool {
		$words = static function (string $v): array {
			$v = mb_strtolower(\Normalizer::isNormalized($v) ? $v : (string)\Normalizer::normalize($v));
			$v = preg_replace('/\p{Mn}/u', '', (string)\Normalizer::normalize($v, \Normalizer::FORM_D));
			return array_filter(preg_split('/[^\p{L}]+/u', (string)$v) ?: [], static fn (string $w) => mb_strlen($w) > 2 && !in_array($w, ['van', 'den', 'der', 'ver', 'del'], true));
		};
		return array_intersect($words($a), $words($b)) !== [];
	}

	/** Before a match: what our players did against players of that club. */
	public function before(string $match): array {
		$m = $this->store->record('ic_match', $match);
		if ($m === null || $m['deleted_at'] !== null) {
			throw new \InvalidArgumentException('Deze wedstrijd is er niet meer.');
		}
		$d = $m['data'];
		$club = trim((string)preg_replace('/\s+\S{1,2}$/u', '', (string)($d['home'] ? $d['away_team'] : $d['home_team'])));
		$who = Lineup::published($d);
		foreach (['ic_member' => 'team', 'ic_pick' => 'match'] as $part => $field) {
			foreach ($this->store->records($part) as $r) {
				if ($r['deleted_at'] === null && $r['data'][$field] === ($field === 'team' ? $d['team'] : $match) && ($part === 'ic_member' || !empty($r['data']['picked']) || in_array($r['data']['reply'] ?? null, ['yes', 'maybe'], true))) {
					$who[] = $r['data']['player'];
				}
			}
		}
		$who = array_values(array_unique($who));
		$number = [];
		foreach ($this->store->some('player', $who) as $id => $r) {
			$number[$id] = self::number($r['data']);
		}
		$right = [];
		foreach ($this->store->records('ic_season') as $r) {
			if (isset($number[$r['data']['player']]) && $number[$r['data']['player']] === $r['data']['number']) {
				$right[$r['data']['player']][$r['data']['season']] = true;
			}
		}
		$out = [];
		foreach ($who === [] || $club === '' ? [] : array_chunk($who, 500) as $some) {
			$q = $this->db->getQueryBuilder();
			$got = $q->select('player', 'season', 'opponent', 'name', 'ranking', 'day', 'won')->from('ttcclub_game')->where($q->expr()->in('player', $q->createNamedParameter($some, IQueryBuilder::PARAM_STR_ARRAY)))
				->andWhere($q->expr()->eq('club', $q->createNamedParameter($club)))->andWhere($q->expr()->isNotNull('opponent'))->orderBy('day', 'DESC')->executeQuery();
			while ($r = $got->fetch()) {
				if (!isset($right[$r['player']][(int)$r['season']])) {
					continue;
				}
				$k = $r['player'] . '|' . $r['opponent'];
				$out[$k] ??= ['player' => $r['player'], 'opponent' => $r['opponent'], 'name' => $r['name'], 'ranking' => $r['ranking'], 'last' => $r['day'], 'played' => 0, 'won' => 0];
				$out[$k]['played']++;
				$out[$k]['won'] += (int)$r['won'];
			}
			$got->closeCursor();
		}
		return ['club' => $club, 'pairs' => array_values($out)];
	}
}
