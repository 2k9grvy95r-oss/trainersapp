<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

use OCA\TtcClub\AppInfo\Application;
use OCP\Config\IUserConfig;
use OCP\IAppConfig;

/**
 * The widgets, one for each thing a board wants to see at a glance. The same ones stand on the dashboard of Nextcloud, on the start page of
 * this app and on the overview of each group of parts. What is a favourite is what stands on the dashboard of Nextcloud, so taking it away
 * there takes it away here too. Injuries, assessments and extracts of criminal records have none on purpose: a dashboard is often open.
 */
class Tiles {
	/** id => [group, title, the part someone must be allowed to see, where it leads] */
	public const ALL = [
		'members' => ['leden', 'Leden', 'player', 'player'],
		'fees' => ['leden', 'Lidgelden', 'member_fee', 'player/lidgelden'],
		'birthdays' => ['leden', 'Verjaardagen', 'player', 'player'],
		'applicants' => ['leden', 'Nieuwe aanmeldingen', 'applicant', 'applicant'],
		'trainings' => ['sport', 'Trainingen', 'training', 'training_group'],
		'presence' => ['sport', 'Aanwezigheden', 'training_presence', 'training_group'],
		'matches' => ['sport', 'Volgende wedstrijden', 'ic_match', 'ic_team'],
		'lineup' => ['sport', 'Ploegopstelling', 'ic_pick', 'ic_team'],
		'results' => ['sport', 'Laatste uitslagen', 'ic_match', 'ic_team'],
		'standings' => ['sport', 'Stand van de ploegen', 'ic_table', 'ic_team'],
		'events' => ['activiteiten', 'Evenementen', 'volunteer_event', 'volunteer_event'],
		'orders' => ['activiteiten', 'Bestellingen voor evenementen', 'order_in', 'volunteer_event'],
		'activities' => ['activiteiten', 'Activiteiten', 'club_activity', 'club_activity'],
		'camps' => ['activiteiten', 'Kampen', 'camp', 'camp'],
		'accounts' => ['geld', 'Rekeningen', 'fin_entry', 'fin_category'],
		'result' => ['geld', 'Resultaat van het boekjaar', 'fin_entry', 'fin_category'],
		'tobook' => ['geld', 'Te boeken en te betalen', 'fin_entry', 'fin_category'],
		'shop' => ['geld', 'Shop', 'shop_order', 'shop_item'],
		'sponsors' => ['geld', 'Sponsors', 'sponsor_deal', 'sponsor'],
		'meetings' => ['bestuur', 'Vergaderingen', 'board_meeting', 'board_meeting'],
		'actions' => ['bestuur', 'Actiepunten', 'board_action', 'board_action'],
		'calendar' => ['bestuur', 'Jaarkalender', 'board_calendar_item', 'board_calendar_item'],
		'surveys' => ['bestuur', 'Enquêtes', 'survey', 'survey'],
	];
	private const LINES = 5;

	private string $now;

	public function __construct(private Overview $see, private Access $access, private IUserConfig $users, private IAppConfig $config, private Away $away) {
		$this->now = Books::today();
	}

	public function may(string $id): bool {
		return isset(self::ALL[$id]) && isset($this->see->see()[self::ALL[$id][2]]);
	}

	/** @return list<array> those this user may see, with those on the dashboard marked, and their place there */
	public function list(): array {
		$on = $this->layout();
		$out = [];
		foreach (self::ALL as $id => [$group, $title, , $to]) {
			if ($this->may($id)) {
				$out[] = ['id' => $id, 'group' => $group, 'title' => $title, 'to' => $to, 'on' => in_array(self::name($id), $on, true), 'at' => (int)array_search(self::name($id), $on, true)];
			}
		}
		return $out;
	}

	public static function name(string $id): string {
		return Application::ID . '-' . $id;
	}

	/** @return list<string> what stands on the dashboard of this user */
	private function layout(): array {
		$start = $this->config->getValueString('dashboard', 'layout', 'recommendations,spreed,mail,calendar');
		return array_values(array_filter(explode(',', $this->users->getValueString($this->access->uid(), 'dashboard', 'layout', $start)), static fn (string $x) => $x !== ''));
	}

	/** Puts one on the dashboard, after the others of the club, or takes it away. */
	public function favourite(string $id, bool $on): void {
		if (!$this->may($id)) {
			throw new \InvalidArgumentException('Je hebt geen toegang tot dit onderdeel.');
		}
		$all = array_values(array_diff($this->layout(), [self::name($id)]));
		if ($on) {
			$club = array_keys(array_filter($all, static fn (string $x) => $x === Application::ID || str_starts_with($x, Application::ID . '-')));
			array_splice($all, $club === [] ? 0 : max($club) + 1, 0, [self::name($id)]);
		}
		$this->users->setValueString($this->access->uid(), 'dashboard', 'layout', implode(',', $all));
	}

	/** Puts these in this order, on the places they have together; what else stands on the dashboard stays where it is. */
	public function order(array $ids): void {
		$all = $this->layout();
		$new = array_values(array_intersect(array_unique(array_map(self::name(...), array_filter($ids, 'is_string'))), $all));
		$at = array_keys(array_intersect($all, $new));
		foreach ($at as $n => $place) {
			$all[$place] = $new[$n];
		}
		$this->users->setValueString($this->access->uid(), 'dashboard', 'layout', implode(',', $all));
	}

	/**
	 * What a widget shows, all in one shape: facts (big figures), rows (with or without a day in front), bars (share 0 to 100), teams (a match
	 * with who plays on each place), and what it
	 * says when there is nothing. "own" marks a text that someone typed, which is never translated.
	 */
	public function get(string $id): ?array {
		if (!$this->may($id)) {
			return null;
		}
		return $this->$id() + ['group' => self::ALL[$id][0], 'facts' => [], 'rows' => [], 'bars' => [], 'teams' => [], 'more' => 0, 'empty' => 'Er is nu niets te tonen.'];
	}

	private static function fact(string $label, string|int $big, string $small = ''): array {
		return ['label' => $label, 'big' => (string)$big, 'small' => $small];
	}

	/** @param list<array> $all */
	private function rows(array $all, int $lines = self::LINES): array {
		return ['rows' => array_map(fn (array $r) => $r + (isset($r['date']) ? $this->see->leaf($r['date']) : []), array_slice($all, 0, $lines)), 'more' => max(0, count($all) - $lines)];
	}

	private function shift(int $days): string {
		return (new \DateTimeImmutable($this->now))->modify("$days days")->format('Y-m-d');
	}

	private static function count(array $list, callable $f): int {
		return count(array_filter($list, $f));
	}

	/** The season, or the book year, that runs now. */
	private function year(int $month = 7): int {
		return (int)substr($this->now, 0, 4) - ((int)substr($this->now, 5, 2) < $month ? 1 : 0);
	}

	/** @return list<array> */
	private function active(): array {
		return array_values(array_filter($this->see->data('player'), static fn (array $r) => !empty($r['active'])));
	}

	private static function who(array $p): string {
		return $p['first_name'] . ' ' . $p['last_name'];
	}

	private function names(string $part, string $field = 'name'): array {
		return array_column($this->see->data($part), $field, 'id');
	}

	// --- members ---
	private function members(): array {
		$all = $this->active();
		$groups = ['Jonger dan 12' => 0, '12 tot 17' => 0, '18 tot 39' => 0, '40 tot 59' => 0, '60 en ouder' => 0];
		$young = 0;
		foreach ($all as $p) {
			if (!empty($p['birth_date'])) {
				$age = (new \DateTimeImmutable($p['birth_date']))->diff(new \DateTimeImmutable($this->now))->y;
				$young += $age < 18 ? 1 : 0;
				$groups[match (true) { $age < 12 => 'Jonger dan 12', $age < 18 => '12 tot 17', $age < 40 => '18 tot 39', $age < 60 => '40 tot 59', default => '60 en ouder' }]++;
			}
		}
		$since = $this->year() . '-07-01';
		$facts = [self::fact('Actieve leden', count($all), "$young jonger dan 18")];
		if (isset($this->see->see()['member_card'])) {
			$ids = array_flip(array_column($all, 'id'));
			$facts[] = self::fact('Nieuw dit seizoen', self::count($this->see->data('member_card'), static fn (array $c) => isset($ids[$c['player']]) && ($c['member_since'] ?? '') >= $since));
		}
		$top = max([1, ...array_values($groups)]);
		return ['facts' => $facts, 'bars' => $all === [] ? [] : array_map(static fn (string $k, int $n) => ['text' => $k, 'value' => (string)$n, 'share' => (int)round(100 * $n / $top)], array_keys($groups), $groups)];
	}

	private function fees(): array {
		$season = $this->year() . '-' . ($this->year() + 1);
		$plans = array_flip(array_column(array_filter($this->see->data('fee_plan'), static fn (array $p) => $p['season'] === $season), 'id'));
		$people = array_column($this->active(), null, 'id');
		$fees = array_filter($this->see->data('member_fee'), static fn (array $f) => isset($plans[$f['plan'] ?? ''], $people[$f['player']]));
		$open = array_filter($fees, static fn (array $f) => $f['state'] === 'open');
		$left = static fn (array $f) => max(0, (int)$f['amount_cents'] - (int)($f['paid_cents'] ?? 0));
		$paid = count($fees) - count($open);
		return ['facts' => [self::fact('Nog te betalen', Overview::euro(array_sum(array_map($left, $open))), $open === [] ? 'alles is betaald' : Overview::many(count($open), 'lid', 'leden'))],
			'bars' => $fees === [] ? [] : [['text' => 'Betaald', 'value' => "$paid van " . count($fees) . ' leden', 'share' => (int)round(100 * $paid / count($fees))]], 'empty' => 'Er zijn nog geen lidgelden voor dit seizoen.'];
	}

	private function birthdays(): array {
		$out = [];
		foreach ($this->active() as $p) {
			if (empty($p['birth_date'])) {
				continue;
			}
			foreach ([0, 1] as $n) { // also over New Year; who was born on 29 February has it on 1 March in other years
				$y = (int)substr($this->now, 0, 4) + $n;
				$d = (new \DateTimeImmutable($y . substr($p['birth_date'], 4)))->format('Y-m-d');
				if ($d >= $this->now && $d <= $this->shift(30)) {
					$out[] = ['date' => $d, 'text' => self::who($p), 'own' => true, 'small' => 'wordt ' . ($y - (int)substr($p['birth_date'], 0, 4)), 'to' => 'player'];
				}
			}
		}
		usort($out, static fn (array $a, array $b) => $a['date'] <=> $b['date']);
		return $this->rows(array_map(static fn (array $r) => $r + ['year' => ''], $out)) + ['empty' => 'De komende 30 dagen verjaart er niemand.'];
	}

	private function applicants(): array {
		$all = $this->see->data('applicant');
		$n = static fn (string $s) => self::count($all, static fn (array $a) => $a['status'] === $s);
		$new = array_values(array_filter($all, static fn (array $a) => $a['status'] === 'new'));
		usort($new, static fn (array $a, array $b) => ($b['since'] ?? '') <=> ($a['since'] ?? ''));
		return ['facts' => [self::fact('Nieuw', $n('new')), self::fact('Proefles', $n('trial')), self::fact('Wachtlijst', $n('wait'))]]
			+ $this->rows(array_map(fn (array $a) => ['text' => self::who($a), 'own' => true, 'small' => empty($a['since']) ? '' : $this->see->day($a['since']), 'to' => 'applicant'], $new), 3);
	}

	// --- sport ---
	private function trainings(): array {
		$groups = $this->names('training_group');
		$all = array_values(array_filter($this->see->data('training'), fn (array $t) => $t['date'] >= $this->now && $t['date'] <= $this->shift(14)));
		usort($all, static fn (array $a, array $b) => [$a['date'], $a['start_time']] <=> [$b['date'], $b['start_time']]);
		return $this->rows(array_map(static fn (array $t) => ['date' => $t['date'], 'text' => $groups[$t['group']] ?? 'Training', 'own' => isset($groups[$t['group']]), 'to' => 'training_group/t-' . $t['id'],
			'small' => Overview::join(', ', [Overview::join('–', [$t['start_time'], $t['end_time'] ?? null]), $t['location'] ?? null]), 'late' => empty($t['cancelled']) ? '' : 'Gaat niet door'], $all)) + ['empty' => 'De komende twee weken is er geen training gepland.'];
	}

	private function presence(): array {
		$at = array_column(array_filter($this->see->data('training'), fn (array $t) => $t['date'] >= $this->shift(-28) && $t['date'] <= $this->now && empty($t['cancelled'])), 'group', 'id');
		$sum = [];
		foreach ($this->see->data('training_presence') as $p) {
			if (isset($at[$p['training']]) && !empty($p['status'])) {
				$sum[$at[$p['training']]][] = in_array($p['status'], ['present', 'late'], true) ? 1 : 0;
			}
		}
		$out = [];
		foreach ($this->names('training_group') as $id => $name) {
			if (isset($sum[$id])) {
				$share = (int)round(100 * array_sum($sum[$id]) / count($sum[$id]));
				$out[] = ['text' => $name, 'own' => true, 'value' => "$share%", 'share' => $share];
			}
		}
		usort($out, static fn (array $a, array $b) => strnatcasecmp($a['text'], $b['text']));
		return ['bars' => array_slice($out, 0, 6), 'more' => max(0, count($out) - 6), 'note' => 'De laatste vier weken', 'empty' => 'De laatste vier weken is er niets ingevuld.'];
	}

	/** The matches of the teams of this season. @return array{list<array>, array<string, array>} */
	private function season(): array {
		$teams = $this->see->data('ic_team');
		$now = $teams === [] ? null : max(array_column($teams, 'season'));
		$teams = array_column(array_filter($teams, static fn (array $t) => $t['season'] === $now), null, 'id');
		$all = array_values(array_filter($this->see->data('ic_match'), static fn (array $m) => isset($teams[$m['team']])));
		usort($all, static fn (array $a, array $b) => [$a['date'], $a['start_time']] <=> [$b['date'], $b['start_time']]);
		return [$all, $teams];
	}

	private function matches(): array {
		[$all] = $this->season();
		return $this->rows(array_map(static fn (array $m) => ['date' => $m['date'], 'text' => $m['home_team'] . ' – ' . $m['away_team'], 'own' => true, 'small' => Overview::join(', ', [$m['start_time'] ?? null, $m['home'] ? 'thuis' : 'uit']), 'to' => 'ic_team/m-' . $m['id']],
			array_values(array_filter($all, fn (array $m) => $m['date'] >= $this->now && $m['score_home'] === null)))) + ['empty' => 'Er zijn geen wedstrijden meer gepland.'];
	}

	/** How many play for a team. The same rule as in js/lineup.js. */
	private static function size(array $team): int {
		$d = mb_strtolower((string)($team['division'] ?? ''));
		$few = preg_match('/\b(beker|coupe|cup|pokal)\b|vrije\s?tijd|loisir|freizeit|recrea|(veteran|v[ée]t[ée]ran|senioren|jeugd|jeune|jugend|-\s?19|junior|cadet|kadet|miniem|minime|benjamin|dames|damen|femmes)[^-]*$/u', $d);
		return (int)($team['size'] ?? 0) ?: ($few ? 3 : 4);
	}

	/** What someone said to a match: yes, maybe, no, or null. Their word to the line-up counts first, then to the match, then being away. */
	private function said(string $player, array $pick, string $day): ?string {
		return $pick['answer'] ?? $pick['reply'] ?? ($this->away->on($player, $day, 'match') !== null ? 'no' : null);
	}

	/** @return array<string, list<string>> the names of the players of the team, and of who else answered, by what they said */
	private function can(array $team, array $asked, array $names, string $day): array {
		$out = ['yes' => [], 'maybe' => [], 'no' => [], 'none' => []];
		foreach (array_unique([...$team, ...array_keys($asked)]) as $p) {
			$said = $this->said($p, $asked[$p] ?? [], $day);
			if (isset($names[$p]) && ($said !== null || in_array($p, $team, true) || !empty($asked[$p]['picked']))) {
				$out[$said ?? 'none'][] = $names[$p];
			}
		}
		foreach ($out as &$l) {
			sort($l, SORT_NATURAL | SORT_FLAG_CASE);
		}
		return $out;
	}

	/** The next match of each team, with who stands on each place, and who said they can play, who cannot and who said nothing yet. */
	private function lineup(): array {
		[$all, $teams] = $this->season();
		$picks = $asked = [];
		foreach ($this->see->data('ic_pick') as $p) {
			$asked[$p['match']][$p['player']] = $p;
			if (!empty($p['picked'])) {
				$picks[$p['match']][] = $p;
			}
		}
		$members = [];
		foreach ($this->see->data('ic_member') as $r) {
			$members[$r['team']][] = $r['player'];
		}
		$names = array_map(static fn (array $p) => self::who($p), array_column($this->see->data('player'), null, 'id'));
		$next = [];
		foreach ($all as $m) {
			if ($m['date'] >= $this->now && $m['date'] <= $this->shift(14) && $m['score_home'] === null) {
				$next[$m['team']] ??= $m;
			}
		}
		$out = [];
		foreach ($next as $id => $m) {
			$list = $picks[$m['id']] ?? [];
			usort($list, static fn (array $a, array $b) => ($a['position'] ?? 99) <=> ($b['position'] ?? 99));
			$places = array_fill(0, self::size($teams[$id]), null);
			$rest = [];
			foreach ($list as $p) {
				$n = (int)($p['position'] ?? 0);
				if ($n >= 1 && $n <= 12 && !isset($places[$n - 1])) {
					$places = array_pad($places, $n, null);
					$places[$n - 1] = $p;
				} else {
					$rest[] = $p;
				}
			}
			foreach ($rest as $p) {
				$n = array_search(null, $places, true);
				$places[$n === false ? count($places) : $n] = $p;
			}
			$told = Lineup::published($m);
			$now = array_column(array_filter($places), 'player');
			$out[] = ['name' => $teams[$id]['name'], 'against' => $m[$m['home'] ? 'away_team' : 'home_team'], 'small' => Overview::join(', ', [$this->see->day($m['date']), $m['start_time'] ?? null, $m['home'] ? 'thuis' : 'uit']), 'to' => 'ic_team/m-' . $m['id'],
				'state' => $now === [] ? 'none' : ($now === $told ? 'told' : 'draft'),
				'places' => array_map(function (?array $p) use ($names, $m): ?array {
					if ($p === null) {
						return null;
					}
					$said = $this->said($p['player'], $p, $m['date']);
					return ['name' => $names[$p['player']] ?? null, 'said' => $said === 'no' || ($p['answer'] ?? null) === 'yes' ? $said : null];
				}, $places), 'can' => $this->can($members[$id] ?? [], $asked[$m['id']] ?? [], $names, $m['date'])];
		}
		usort($out, static fn (array $a, array $b) => strnatcasecmp($a['name'], $b['name']));
		return ['teams' => array_slice($out, 0, 8), 'more' => max(0, count($out) - 8), 'empty' => 'De komende twee weken is er geen wedstrijd.'];
	}

	private function results(): array {
		[$all] = $this->season();
		$done = array_reverse(array_values(array_filter($all, static fn (array $m) => $m['score_home'] !== null)));
		return $this->rows(array_map(static function (array $m): array {
			$won = ($m['home'] ? 1 : -1) * ($m['score_home'] <=> $m['score_away']);
			return ['date' => $m['date'], 'text' => $m['home_team'] . ' – ' . $m['away_team'], 'own' => true, 'small' => ['Verloren', 'Gelijk', 'Gewonnen'][$won + 1], 'value' => $m['score_home'] . '-' . $m['score_away'], 'to' => 'ic_team/m-' . $m['id']];
		}, $done)) + ['empty' => 'Er zijn nog geen uitslagen.'];
	}

	private function standings(): array {
		[, $teams] = $this->season();
		$tables = array_column($this->see->data('ic_table'), 'rows', 'division_id');
		$out = [];
		foreach ($teams as $t) {
			$rows = json_decode((string)($tables[$t['division_id'] ?? ''] ?? ''), true) ?: [];
			$ours = array_values(array_filter($rows, static fn (array $r) => !empty($r['ours'])));
			$mine = count($ours) === 1 ? $ours : array_values(array_filter($ours, static fn (array $r) => str_ends_with(trim((string)$r['team']), ' ' . $t['name'])));
			if (count($mine) === 1) {
				$out[] = ['text' => 'Ploeg ' . $t['name'], 'small' => (string)$t['division'], 'value' => $mine[0]['pos'] . ' / ' . count($rows), 'to' => 'ic_team'];
			}
		}
		usort($out, static fn (array $a, array $b) => strnatcasecmp($a['text'], $b['text']));
		return $this->rows($out, 8) + ['empty' => 'Er is nog geen stand.'];
	}

	// --- activities ---
	private function planned(string $part, string $empty): array {
		return $this->rows(array_map(static fn (array $r) => $r + ['own' => true], $this->see->planned($part))) + ['empty' => $empty];
	}

	private function events(): array {
		return $this->planned('volunteer_event', 'Er is geen evenement gepland.');
	}

	private function activities(): array {
		return $this->planned('club_activity', 'Er is geen activiteit gepland.');
	}

	private function orders(): array {
		$sum = [];
		foreach ([...$this->see->data('event_order'), ...$this->see->data('order_in')] as $o) {
			if ($o['status'] !== 'cancelled') {
				$sum[$o['event']][0] = ($sum[$o['event']][0] ?? 0) + 1;
				$sum[$o['event']][1] = ($sum[$o['event']][1] ?? 0) + (int)$o['total_cents'];
			}
		}
		$out = [];
		foreach ($this->see->data('volunteer_event') as $e) {
			if (isset($sum[$e['id']]) && ($e['ends_on'] ?? $e['starts_on']) >= $this->shift(-30)) {
				$out[] = ['date' => $e['starts_on'], 'text' => $e['title'], 'own' => true, 'small' => Overview::many($sum[$e['id']][0], 'bestelling', 'bestellingen'), 'value' => Overview::euro($sum[$e['id']][1]), 'to' => 'volunteer_event/' . $e['id']];
			}
		}
		usort($out, static fn (array $a, array $b) => $a['date'] <=> $b['date']);
		return $this->rows($out) + ['empty' => 'Er zijn nog geen bestellingen.'];
	}

	private function camps(): array {
		$in = array_count_values(array_column(array_filter($this->see->data('camp_in'), static fn (array $c) => $c['status'] === 'in'), 'camp'));
		$all = array_values(array_filter($this->see->data('camp'), fn (array $c) => ($c['until_on'] ?? $c['from_on']) >= $this->now));
		usort($all, static fn (array $a, array $b) => $a['from_on'] <=> $b['from_on']);
		return $this->rows(array_map(static fn (array $c) => ['date' => $c['from_on'], 'text' => $c['name'], 'own' => true, 'to' => 'camp',
			'small' => empty($c['most']) ? ($in[$c['id']] ?? 0) . ' ingeschreven' : ($in[$c['id']] ?? 0) . ' van ' . $c['most'] . ' plaatsen'], $all)) + ['empty' => 'Er is geen kamp gepland.'];
	}

	// --- money ---
	private function accounts(): array {
		$all = $this->see->accounts();
		return ['facts' => [self::fact(count($all) > 1 ? 'Op alle rekeningen' : 'Op de bank', Overview::euro(array_sum(array_column($all, 1))))]]
			+ $this->rows(count($all) < 2 ? [] : array_map(static fn (array $a) => ['text' => $a[0], 'own' => !in_array($a[0], ['Bank', 'Kas'], true), 'value' => Overview::euro($a[1]), 'to' => 'fin_category'], $all), 6);
	}

	/** The same as the annual report of the book year: all that came in and went out, also between accounts. */
	private function result(): array {
		$month = (int)($this->see->data('fin_setting')[0]['year_start_month'] ?? 7);
		$year = $this->year($month);
		$from = sprintf('%d-%02d-01', $year, $month);
		$until = sprintf('%d-%02d-01', $year + 1, $month);
		$sum = ['income' => 0, 'expense' => 0];
		$by = [];
		foreach ([...$this->see->data('fin_entry'), ...$this->see->data('fin_move')] as $e) {
			if ($e['entry_date'] >= $from && $e['entry_date'] < $until) {
				$sum[$e['kind']] += (int)$e['amount_cents'];
				if ($e['kind'] === 'expense') {
					$by[$e['category'] ?? ''] = ($by[$e['category'] ?? ''] ?? 0) + (int)$e['amount_cents'];
				}
			}
		}
		$names = $this->names('fin_category');
		$by = array_filter($by, static fn (string|int $id) => isset($names[$id]) && !preg_match('/transfer|overboeking/i', $names[$id]), ARRAY_FILTER_USE_KEY);
		arsort($by);
		$top = max([1, ...array_values($by)]);
		return ['facts' => [self::fact('Inkomsten', Overview::euro($sum['income'])), self::fact('Uitgaven', Overview::euro($sum['expense'])), self::fact('Resultaat', Overview::euro($sum['income'] - $sum['expense']))],
			'bars' => array_map(static fn (string|int $id, int $c) => ['text' => $names[$id], 'own' => true, 'value' => Overview::euro($c), 'share' => (int)round(100 * $c / $top)], array_keys(array_slice($by, 0, 4, true)), array_slice($by, 0, 4)),
			'note' => 'Grootste uitgaven in ' . ($month === 1 ? $year : $year . '-' . ($year + 1))];
	}

	private function tobook(): array {
		$lines = self::count($this->see->data('bank_line'), static fn (array $l) => $l['status'] === 'open');
		$claims = array_values(array_filter([...$this->see->data('expense_claim'), ...$this->see->data('expense_note')], static fn (array $c) => in_array($c['status'], ['submitted', 'approved'], true)));
		return ['facts' => [self::fact('Bankverrichtingen te boeken', $lines), self::fact('Onkostennota’s te betalen', count($claims), $claims === [] ? '' : Overview::euro(array_sum(array_column($claims, 'amount_cents'))))]]
			+ $this->rows(array_map(static fn (array $c) => ['text' => $c['name'], 'own' => true, 'small' => $c['description'] ?? '', 'value' => Overview::euro((int)$c['amount_cents']), 'to' => 'fin_category'], $claims), 3);
	}

	private function shop(): array {
		$orders = $this->see->data('shop_order');
		$n = static fn (string $s) => self::count($orders, static fn (array $o) => $o['status'] === $s);
		$items = array_column(array_filter($this->see->data('shop_item'), static fn (array $i) => !empty($i['active'])), null, 'id');
		$low = [];
		foreach ($this->see->data('shop_stock') as $s) {
			$i = $items[$s['item']] ?? null;
			if ($i !== null && ($s['active'] ?? true) && ($i['low'] ?? null) !== null && (int)$s['stock'] <= (int)$i['low']) {
				$low[] = ['text' => $i['name'], 'own' => true, 'small' => Overview::join(', ', [$s['size'] ?? null, $s['thickness'] ?? null, $s['color'] ?? null, $s['other'] ?? null]), 'value' => 'nog ' . (int)$s['stock'] . ' in stock', 'to' => 'shop_item'];
			}
		}
		return ['facts' => [self::fact('Te leveren', $n('open')), self::fact('Klaar om af te halen', $n('ready')), self::fact('Bijna op', count($low))]] + $this->rows($low, 4);
	}

	private function sponsors(): array {
		$season = $this->year() . '-' . ($this->year() + 1);
		$deals = array_filter($this->see->data('sponsor_deal'), static fn (array $d) => $d['season'] === $season && !in_array($d['status'], ['cancelled', 'proposed'], true));
		$names = $this->names('sponsor');
		$open = array_values(array_filter($deals, static fn (array $d) => $d['status'] !== 'paid'));
		$sum = static fn (array $l) => Overview::euro(array_sum(array_map(static fn (array $d) => (int)($d['amount_cents'] ?? 0), $l)));
		return ['facts' => [self::fact('Afgesproken', $sum($deals), Overview::many(count($deals), 'sponsor', 'sponsors')), self::fact('Nog te ontvangen', $sum($open))]]
			+ $this->rows(array_map(static fn (array $d) => ['text' => $names[$d['sponsor']] ?? 'Sponsor', 'own' => isset($names[$d['sponsor']]), 'value' => Overview::euro((int)($d['amount_cents'] ?? 0)), 'to' => 'sponsor'], $open), 4);
	}

	// --- board ---
	private function meetings(): array {
		return $this->planned('board_meeting', 'Er is geen vergadering gepland.');
	}

	private function actions(): array {
		$all = array_values(array_filter($this->see->data('board_action'), static fn (array $a) => $a['status'] !== 'done'));
		usort($all, static fn (array $a, array $b) => [$a['due_date'] ?? '9999', $a['title']] <=> [$b['due_date'] ?? '9999', $b['title']]);
		return $this->rows(array_map(fn (array $a) => ['text' => $a['title'], 'own' => true, 'small' => Overview::join(', ', [$a['owner'] ?? null, empty($a['due_date']) ? null : $this->see->day($a['due_date'])]), 'late' => !empty($a['due_date']) && $a['due_date'] < $this->now ? 'Te laat' : '', 'to' => 'board_action'], $all))
			+ ['empty' => 'Alle actiepunten zijn afgewerkt.'];
	}

	private function calendar(): array {
		return $this->rows(array_map(static fn (array $r) => $r + ['own' => true], $this->see->duty())) + ['empty' => 'Deze en volgende maand staat er niets op de jaarkalender.'];
	}

	private function surveys(): array {
		$n = array_count_values(array_column($this->see->data('survey_answer'), 'survey'));
		$all = array_values(array_filter($this->see->data('survey'), fn (array $s) => !empty($s['open']) && ($s['until'] ?? '9999') >= $this->now));
		return $this->rows(array_map(fn (array $s) => ['text' => $s['title'], 'own' => true, 'small' => empty($s['until']) ? '' : 'open tot ' . $this->see->day($s['until']), 'value' => Overview::many($n[$s['id']] ?? 0, 'antwoord', 'antwoorden'), 'to' => 'survey'], $all)) + ['empty' => 'Er loopt geen enquête.'];
	}
}
