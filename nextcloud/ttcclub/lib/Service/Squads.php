<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

use OCP\IDBConnection;

/**
 * Who belongs to a team. Nobody has to fill that in: who played for a team this season, by the results of the federation, belongs to the team
 * with most of their matches. Whom a trainer put in a team by hand (ic_member) belongs there, and only there.
 * Anyone with a number at the federation may say for any match that they can play.
 */
class Squads {
	private ?array $all = null;
	/** @var array<string, bool> */
	private array $known = [];

	public function __construct(private Store $store, private IDBConnection $db) {
	}

	private function live(string $part): array {
		return array_filter($this->store->records($part), static fn (array $r) => $r['deleted_at'] === null);
	}

	private static function number(array $player): ?string {
		$n = trim((string)($player['member_number'] ?? ''));
		return !empty($player['active']) && preg_match('/^\d{3,12}$/', $n) ? $n : null;
	}

	/** @return array<string, array<string, int>> team => player => matches played for it this season */
	public function all(): array {
		return $this->all ??= $this->read();
	}

	private function read(): array {
		$teams = [];
		foreach ($this->live('ic_team') as $r) {
			$teams[$r['uuid']] = (string)$r['data']['season'];
		}
		$season = $teams === [] ? '' : max($teams);
		$teams = array_filter($teams, static fn (string $s) => $s === $season);
		$ours = [];
		foreach ($teams === [] ? [] : $this->live('player') as $r) {
			$n = self::number($r['data']);
			$n === null || $ours[$n] = $r['uuid'];
		}
		$played = $at = [];
		foreach ($ours === [] ? [] : $this->live('ic_match') as $r) {
			$d = $r['data'];
			if (!isset($teams[$d['team']]) || $d['score_home'] === null) {
				continue;
			}
			$nr = explode(' ', (string)$d['ref'], 2)[1] ?? '';
			$at[$nr][] = $d['team'];
			$lines = json_decode((string)($d['lines'] ?? 'null'), true);
			foreach ($lines[$d['home'] ? 'home' : 'away'] ?? [] as $p) {
				if (isset($ours[$p['id'] ?? ''])) {
					$played[$ours[$p['id']]][$d['team']][$nr] = true;
				}
			}
		}
		// A match without its games may still be known from the figures of the players. With two of our teams in it, that does not tell which.
		if ($at !== [] && preg_match('/^\d{4}/', $season, $y)) {
			$active = array_flip($ours);
			$q = $this->db->getQueryBuilder();
			$got = $q->selectDistinct(['player', 'label'])->from('ttcclub_game')->where($q->expr()->eq('kind', $q->createNamedParameter('C')))->andWhere($q->expr()->gte('day', $q->createNamedParameter($y[0] . '-07-01')))->executeQuery();
			while ($g = $got->fetch()) {
				if (isset($active[$g['player']]) && count($at[$g['label']] ?? []) === 1) {
					$played[$g['player']][$at[$g['label']][0]][$g['label']] = true;
				}
			}
			$got->closeCursor();
		}
		$hand = [];
		foreach ($this->live('ic_member') as $r) {
			if (isset($teams[$r['data']['team']])) {
				$hand[$r['data']['player']][] = $r['data']['team'];
			}
		}
		$out = [];
		foreach ($hand as $player => $list) {
			foreach ($list as $team) {
				$out[$team][$player] = count($played[$player][$team] ?? []);
			}
		}
		foreach (array_diff_key($played, $hand) as $player => $list) {
			$list = array_map('count', $list);
			foreach (array_keys($list, max($list), true) as $team) {
				$out[$team][$player] = $list[$team];
			}
		}
		return $out;
	}

	/** @return list<string> */
	public function of(string $team): array {
		return array_map('strval', array_keys($this->all()[$team] ?? []));
	}

	public function in(string $team, string $player): bool {
		return isset($this->all()[$team][$player]);
	}

	/** Whether this member may say that they can play for this team. */
	public function may(string $team, string $player): bool {
		if (!isset($this->known[$player])) {
			$r = $this->store->record('player', $player);
			$this->known[$player] = $r !== null && $r['deleted_at'] === null && self::number($r['data']) !== null;
		}
		return $this->known[$player] || $this->in($team, $player);
	}
}
