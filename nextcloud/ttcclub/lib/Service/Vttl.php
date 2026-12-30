<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

use OCA\TtcClub\AppInfo\Application;
use OCP\Http\Client\IClientService;
use OCP\IAppConfig;
use OCP\IConfig;
use Psr\Log\LoggerInterface;

/**
 * Teams, matches, results, tables and points of the club, from the web service of the federation (TabT, see https://api.frenoy.net).
 * It only reads, needs no account, and asks nothing about other clubs than what is in our own matches and tables.
 */
class Vttl {
	private const URL = 'https://api.vttl.be/index.php?s=vttl';
	private const BY = 'Federatie';

	public function __construct(private Store $store, private IClientService $clients, private IAppConfig $config, private IConfig $system, private LoggerInterface $logger, private VttlPlan $plan) {
	}

	public function club(): string {
		return $this->config->getValueString(Application::ID, 'vttl_club');
	}

	public function state(): array {
		return ['club' => $this->club(), 'at' => $this->config->getValueInt(Application::ID, 'vttl_at') ?: null, 'points_at' => $this->config->getValueInt(Application::ID, 'vttl_points_at') ?: null, 'live_at' => $this->config->getValueInt(Application::ID, 'vttl_live_at') ?: null, 'error' => $this->config->getValueString(Application::ID, 'vttl_error') ?: null, 'plan' => $this->plan->get()];
	}

	/** @throws \InvalidArgumentException */
	public function set(string $club): void {
		$club = strtoupper(trim($club));
		if ($club !== '' && !preg_match('/^[A-Z0-9-]{3,12}$/', $club)) {
			throw new \InvalidArgumentException('Dit is geen geldig clubnummer. Het ziet eruit als LK092.');
		}
		if ($club !== $this->club()) {
			$this->config->setValueString(Application::ID, 'vttl_club', $club);
			$this->config->setValueInt(Application::ID, 'vttl_at', 0);
			$this->config->setValueInt(Application::ID, 'vttl_points_at', 0);
			$this->config->setValueString(Application::ID, 'vttl_error', '');
		}
	}

	private function on(): bool {
		return $this->club() !== '' && !empty($this->store->part('ic_team')['enabled']);
	}

	// --- the web service -----------------------------------------------------------------------
	/** @param array<string, string|int> $ask @return array<string, list<mixed>> the answer: every element by name, each with a list */
	public function ask(string $name, array $ask = []): array {
		return $this->call($name, $ask);
	}

	/** @param array<string, string|int> $ask @return array<string, list<mixed>> */
	private function call(string $name, array $ask = [], string $end = 'Request'): array {
		$body = '';
		foreach ($ask as $k => $v) {
			$body .= "<t:$k>" . htmlspecialchars((string)$v, ENT_XML1 | ENT_QUOTES) . "</t:$k>";
		}
		try {
			$res = $this->clients->newClient()->post($this->system->getSystemValueString('ttcclub_vttl_url', self::URL), [
				'headers' => ['Content-Type' => 'text/xml; charset=utf-8', 'SOAPAction' => $name], 'timeout' => 75, 'http_errors' => false,
				'body' => '<?xml version="1.0" encoding="UTF-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:t="http://api.frenoy.net/TabTAPI"><s:Body><t:' . "$name$end>$body</t:$name$end></s:Body></s:Envelope>",
			]);
			$text = (string)$res->getBody();
		} catch (\Throwable $e) {
			throw new \RuntimeException('De federatie is nu niet bereikbaar.', 0, $e);
		}
		$doc = new \DOMDocument();
		if ($text === '' || stripos($text, '<!DOCTYPE') !== false || !@$doc->loadXML($text, LIBXML_NONET | LIBXML_COMPACT | LIBXML_PARSEHUGE)) {
			throw new \RuntimeException('De federatie gaf geen leesbaar antwoord.');
		}
		$answer = self::read($doc->documentElement)['Body'][0] ?? [];
		if (isset($answer['Fault'])) {
			throw new \RuntimeException('De federatie antwoordt: ' . mb_substr((string)self::one($answer['Fault'][0], 'faultstring'), 0, 200));
		}
		return is_array($answer[$name . 'Response'][0] ?? null) ? $answer[$name . 'Response'][0] : [];
	}

	private static function read(\DOMElement $el): array|string {
		$out = [];
		foreach ($el->childNodes as $c) {
			if ($c instanceof \DOMElement) {
				$out[$c->localName][] = self::read($c);
			}
		}
		return $out === [] ? trim($el->textContent) : $out;
	}

	public static function one(mixed $a, string $name): ?string {
		$v = is_array($a) ? $a[$name][0] ?? null : null;
		return is_string($v) && $v !== '' ? $v : null;
	}

	public static function many(mixed $a, string $name): array {
		return array_values(array_filter(is_array($a) ? $a[$name] ?? [] : [], 'is_array'));
	}

	// --- reading -------------------------------------------------------------------------------
	/** From the background job: what is due, see VttlPlan. */
	public function tick(): void {
		if (!$this->on()) {
			return;
		}
		$get = fn (string $n): int => $this->config->getValueInt(Application::ID, $n);
		$due = $get('vttl_at') === 0 ? ['matches', 'points'] : array_values(array_filter(['matches', 'points'], fn (string $kind) => $this->plan->due($kind, $get($kind === 'matches' ? 'vttl_at' : 'vttl_points_at'))));
		try {
			if ($due !== [] && !($this->config->getValueString(Application::ID, 'vttl_error') !== '' && time() - $get('vttl_tried') < 3600)) { // it did not work: not every five minutes again
				$this->all($due);
			} else {
				foreach ($this->store->records('ic_match') as $r) {
					if ($r['deleted_at'] === null && $this->plan->live($r['data'], $get('vttl_live_at'))) {
						$this->config->setValueInt(Application::ID, 'vttl_live_at', time());
						$this->today($r['data']['date']);
						break;
					}
				}
			}
		} catch (\RuntimeException $e) {
			$this->logger->warning('Federation: ' . $e->getMessage(), ['app' => Application::ID]);
		}
	}

	/** @throws \RuntimeException with a text for the user */
	public function all(array $what = ['matches', 'points']): void {
		$this->config->setValueInt(Application::ID, 'vttl_tried', time());
		$this->config->setValueString(Application::ID, 'vttl_error', 'Het ophalen is halverwege gestopt. Probeer het opnieuw. Lukt het weer niet, dan stopt de hosting het te vroeg.'); // stays when the server is cut off
		function_exists('set_time_limit') && @set_time_limit(180);
		try {
			if (in_array('matches', $what, true)) {
				$season = self::one($this->call('GetSeasons'), 'CurrentSeasonName') ?? throw new \RuntimeException('De federatie gaf geen seizoen.');
				$teams = $this->teams($season);
				if ($teams !== []) {
					$this->matches($season, $teams, $this->call('GetMatches', ['Club' => $this->club(), 'WithDetails' => 'true']), true);
					$this->tables($teams);
				}
				$this->config->setValueInt(Application::ID, 'vttl_at', time());
			}
			if (in_array('points', $what, true)) {
				$this->points();
				$this->config->setValueInt(Application::ID, 'vttl_points_at', time());
			}
			$this->config->setValueString(Application::ID, 'vttl_error', '');
		} catch (\RuntimeException $e) {
			$this->config->setValueString(Application::ID, 'vttl_error', mb_substr($e->getMessage(), 0, 300));
			throw $e;
		}
	}

	private function today(string $day): void {
		$teams = [];
		foreach ($this->store->records('ic_team') as $t) {
			$teams[$t['data']['season']][$t['uuid']] = $t['data'];
		}
		if ($teams === []) {
			return;
		}
		krsort($teams);
		$season = (string)array_key_first($teams);
		$done = $this->matches($season, $teams[$season], $this->call('GetMatches', ['Club' => $this->club(), 'YearDateFrom' => $day, 'YearDateTo' => $day, 'WithDetails' => 'true']), false);
		$this->tables(array_intersect_key($teams[$season], $done));
	}

	/** Writes what the federation says, and leaves what the club added. True when something changed. */
	public function put(string $part, string $id, array $data): bool {
		for ($try = 0; $try < 5; $try++) {
			$r = $this->store->record($part, $id);
			$fields = array_fill_keys(array_column($this->store->part($part)['fields'], 'name'), null);
			$new = array_merge($fields, array_intersect_key($r['data'] ?? [], $fields), $data);
			if ($r !== null && $r['data'] == $new && $r['deleted_at'] === null) {
				return false;
			}
			$set = ['data' => $new, 'deleted_at' => null, 'changed_at' => Store::now(), 'changed_by' => self::BY];
			if ($r === null) {
				$this->store->addRecord(['part' => $part, 'uuid' => $id] + $set);
				return true;
			}
			if ($this->store->setRecord($r, $set)) {
				return true;
			}
		}
		return false;
	}

	/** @return array<string, array> the teams of this season by id */
	private function teams(string $season): array {
		$out = [];
		foreach (self::many($this->call('GetClubTeams', ['Club' => $this->club()]), 'TeamEntries') as $t) {
			$ref = self::one($t, 'TeamId');
			if ($ref === null) {
				continue;
			}
			$data = ['ref' => $ref, 'name' => self::one($t, 'Team') ?? '', 'division' => self::one($t, 'DivisionName'), 'division_id' => (int)self::one($t, 'DivisionId'), 'season' => $season];
			$id = Fields::keyId(['ref'], $data);
			$this->put('ic_team', $id, $data);
			$out[$id] = $data;
		}
		return $out;
	}

	/** @return array<string, true> the teams of which something changed */
	private function matches(string $season, array $teams, array $answer, bool $whole): array {
		$seen = $changed = [];
		foreach (self::many($answer, 'TeamMatchesEntries') as $m) {
			$home = self::one($m, 'HomeTeam') ?? '';
			$away = self::one($m, 'AwayTeam') ?? '';
			$date = self::one($m, 'Date');
			$nr = self::one($m, 'MatchId');
			if ($nr === null || $date === null || self::free($home) || self::free($away)) {
				continue;
			}
			$v = $m['VenueEntry'][0] ?? null;
			$venue = implode(', ', array_filter([self::one($v, 'Name'), self::one($v, 'Street'), self::one($v, 'Town')]));
			preg_match('/^(\d+)-(\d+)\s*(.*)$/', self::one($m, 'Score') ?? '', $score);
			$lines = self::lines($m['MatchDetails'][0] ?? null);
			foreach ([[true, self::one($m, 'HomeClub'), $home], [false, self::one($m, 'AwayClub'), $away]] as [$isHome, $club, $name]) {
				$team = $club === $this->club() ? self::team($teams, (int)self::one($m, 'DivisionId'), $name) : null;
				if ($team === null) {
					continue;
				}
				$data = ['team' => $team, 'ref' => "$season $nr", 'date' => $date, 'start_time' => substr(self::one($m, 'Time') ?? '', 0, 5) ?: null, 'home' => $isHome, 'home_team' => $home, 'away_team' => $away, 'venue' => $venue ?: null,
					'score_home' => isset($score[1]) ? (int)$score[1] : null, 'score_away' => isset($score[2]) ? (int)$score[2] : null, 'score_note' => ($score[3] ?? '') ?: null,
					'final' => self::one($m, 'IsLocked') === 'true' || self::one($m, 'IsValidated') === 'true', 'lines' => $lines === null ? null : json_encode($lines, JSON_UNESCAPED_UNICODE)];
				$id = Fields::keyId(['ref', 'team'], $data);
				$seen[$id] = true;
				if ($this->put('ic_match', $id, $data)) {
					$changed[$team] = true;
				}
			}
		}
		if ($whole && $seen !== []) { // taken off the calendar
			foreach ($this->store->records('ic_match') as $r) {
				if (isset($teams[$r['data']['team']]) && !isset($seen[$r['uuid']])) {
					$this->store->forget($r);
				}
			}
		}
		return $changed;
	}

	private static function free(string $team): bool {
		return $team === '' || preg_match('/^(vrij|bye)\b/i', $team) === 1;
	}

	/** Our team in that division: the last letter of "St.-Truiden B". */
	private static function team(array $teams, int $division, string $name): ?string {
		$there = array_filter($teams, static fn (array $t) => $t['division_id'] === $division);
		$letter = preg_match('/\s(\S+)$/u', $name, $x) ? $x[1] : '';
		foreach ($there as $id => $t) {
			if ($t['name'] === $letter) {
				return $id;
			}
		}
		return count($there) === 1 ? (string)array_key_first($there) : null;
	}

	/** Who played, and every game. In the sets the points of the home player come first. */
	public static function lines(mixed $d): ?array {
		$games = self::many($d, 'IndividualMatchResults');
		if ($games === []) {
			return null;
		}
		$side = static fn (string $name): array => array_map(static fn (array $p) => ['at' => (int)self::one($p, 'Position'), 'id' => self::one($p, 'UniqueIndex'), 'name' => trim(self::name(self::one($p, 'FirstName')) . ' ' . self::name(self::one($p, 'LastName'))), 'ranking' => self::one($p, 'Ranking'), 'won' => (int)self::one($p, 'VictoryCount')], self::many($d[$name][0] ?? null, 'Players'));
		$at = static fn (array $g, string $name): array => array_map('intval', array_filter($g[$name] ?? [], 'is_string'));
		return ['home' => $side('HomePlayers'), 'away' => $side('AwayPlayers'), 'games' => array_map(static fn (array $g) => ['nr' => (int)self::one($g, 'Position'), 'h' => $at($g, 'HomePlayerMatchIndex'), 'a' => $at($g, 'AwayPlayerMatchIndex'),
			'hs' => (int)self::one($g, 'HomeSetCount'), 'as' => (int)self::one($g, 'AwaySetCount'), 'sets' => self::sets(self::one($g, 'Scores') ?? '')], $games)];
	}

	public static function name(?string $n): string {
		return $n !== null && $n === mb_strtoupper($n) ? mb_convert_case($n, MB_CASE_TITLE) : (string)$n;
	}

	/** "1|9,2|-5" = 11-9, 5-11: only the points of who lost the set, with a minus when the visitor won it. @return list<string> */
	public static function sets(string $scores): array {
		$out = [];
		foreach (explode(',', $scores) as $s) {
			if (preg_match('/^\d+\|(-?)(\d+)$/', trim($s), $x)) {
				$low = (int)$x[2];
				$high = max(11, $low + 2);
				$out[] = $x[1] === '-' ? "$low-$high" : "$high-$low";
			}
		}
		return $out;
	}

	private function tables(array $teams): void {
		foreach (array_unique(array_column($teams, 'division_id')) as $division) {
			try {
				$got = $this->call('GetDivisionRanking', ['DivisionId' => $division]);
			} catch (\RuntimeException $e) {
				if (str_contains($e->getMessage(), 'antwoordt')) {
					continue; // a cup has no table
				}
				throw $e;
			}
			$rows = array_map(fn (array $r) => ['pos' => (int)self::one($r, 'Position'), 'team' => self::one($r, 'Team') ?? '', 'ours' => self::one($r, 'TeamClub') === $this->club(), 'played' => (int)self::one($r, 'GamesPlayed'), 'won' => (int)self::one($r, 'GamesWon'),
				'draw' => (int)self::one($r, 'GamesDraw'), 'lost' => (int)self::one($r, 'GamesLost'), 'points' => (int)self::one($r, 'Points')], self::many($got, 'RankingEntries'));
			if ($rows !== []) {
				$data = ['division_id' => $division, 'rows' => json_encode($rows, JSON_UNESCAPED_UNICODE)];
				$this->put('ic_table', Fields::keyId(['division_id'], $data), $data);
			}
		}
	}

	/** The points of our own members, when they changed. Without the app also their ranking. */
	private function points(): void {
		$ours = $last = $index = [];
		foreach ($this->store->records('player') as $r) {
			if ($r['deleted_at'] === null && !empty($r['data']['member_number'])) {
				$ours[(string)$r['data']['member_number']] = $r;
			}
		}
		foreach ($this->store->records('ic_points') as $r) {
			if (($last[$r['data']['player']]['date'] ?? '') < $r['data']['date']) {
				$last[$r['data']['player']] = $r['data'];
			}
		}
		foreach (self::many($this->call('GetMembers', ['Club' => $this->club(), 'RankingPointsInformation' => 'true']), 'MemberEntries') as $m) {
			$r = $ours[self::one($m, 'UniqueIndex') ?? ''] ?? null;
			if ($r === null) {
				continue;
			}
			$index[$r['uuid']]['men'] = (int)self::one($m, 'RankingIndex') ?: null;
			$ranking = mb_substr(self::one($m, 'Ranking') ?? '', 0, 5) ?: null;
			foreach (self::many($m, 'RankingPointsEntries') as $p) {
				$points = strtoupper(self::one($p, 'MethodName') ?? '') === 'ELO' ? (int)round((float)self::one($p, 'Value')) : 0;
				$was = $last[$r['uuid']] ?? null;
				if ($points > 0 && ($was === null || $was['points'] !== $points || $was['ranking'] !== $ranking)) {
					$data = ['player' => $r['uuid'], 'date' => Books::today(), 'points' => $points, 'ranking' => $ranking];
					$this->put('ic_points', Fields::keyId(['player', 'date'], $data), $data);
				}
			}
			if ($ranking !== null && $this->store->alone() && ($r['data']['ranking'] ?? null) !== $ranking
				&& $this->store->setRecord($r, ['data' => array_merge($r['data'], ['ranking' => $ranking]), 'changed_at' => Store::now(), 'changed_by' => self::BY])) {
				$this->store->log('cloud', self::BY, 'changed', 'player', $r['uuid'], $r['data']['first_name'] . ' ' . $r['data']['last_name'], ['ranking' => [$r['data']['ranking'] ?? null, $ranking]]);
			}
		}
		$this->index($ours, $index);
	}

	/** The place of our players on the strength lists: men above, the other lists asked one by one. The line-up is checked with it. */
	private function index(array $ours, array $index): void {
		$lists = [];
		try {
			foreach (self::many($this->call('GetPlayerCategories', [], ''), 'PlayerCategoryEntries') as $c) {
				$name = (self::one($c, 'Name') ?? '') . ' ' . (self::one($c, 'ShortName') ?? '');
				$women = preg_match('/dam|wom|fem|vrouw|lad/i', $name) === 1;
				$is = match (strtoupper(self::one($c, 'ShortName') ?? '')) {
					'SEN' => $women ? 'women' : null,
					'VET' => $women ? null : 'veterans',
					'YOU' => $women || preg_match('/meisjes|fille/i', $name) === 1 ? null : 'youth',
					default => null,
				};
				if ($is !== null && self::one($c, 'UniqueIndex') !== null) {
					$lists[$is] = self::one($c, 'UniqueIndex');
				}
			}
			foreach ($lists as $is => $category) {
				foreach (self::many($this->call('GetMembers', ['Club' => $this->club(), 'PlayerCategory' => $category]), 'MemberEntries') as $m) {
					$r = $ours[self::one($m, 'UniqueIndex') ?? ''] ?? null;
					if ($r !== null) {
						$index[$r['uuid']][$is] = (int)self::one($m, 'RankingIndex') ?: null;
					}
				}
			}
		} catch (\RuntimeException $e) {
			$lists = [];
			$this->logger->warning('Strength lists: ' . $e->getMessage(), ['app' => Application::ID]); // the list of men is enough to go on
		}
		foreach ($index as $player => $of) {
			$this->put('ic_index', Fields::keyId(['player'], ['player' => $player]), ['player' => $player] + $of + ($lists === [] ? [] : ['men' => null, 'women' => null, 'veterans' => null, 'youth' => null]));
		}
	}
}
