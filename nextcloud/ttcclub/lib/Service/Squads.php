<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

/**
 * Who has to do with a team. There are no fixed teams: a player signs up for a match, for whatever team.
 * Only whom a trainer put in a team by hand (ic_member) belongs to it, and is missed when there is no answer.
 */
class Squads {
	/** @var array<string, array<string, true>>|null */
	private ?array $all = null;
	/** @var array<string, bool> */
	private array $known = [];

	public function __construct(private Store $store) {
	}

	/** @return array<string, array<string, true>> team => player => true */
	public function all(): array {
		if ($this->all === null) {
			$this->all = [];
			foreach ($this->store->records('ic_member') as $r) {
				if ($r['deleted_at'] === null) {
					$this->all[$r['data']['team']][$r['data']['player']] = true;
				}
			}
		}
		return $this->all;
	}

	/** @return list<string> */
	public function of(string $team): array {
		return array_map('strval', array_keys($this->all()[$team] ?? []));
	}

	public function in(string $team, string $player): bool {
		return isset($this->all()[$team][$player]);
	}

	/** Whether this is an active member with a number at the federation: they may play for any team. */
	public function plays(string $player): bool {
		if (!isset($this->known[$player])) {
			$r = $this->store->record('player', $player);
			$this->known[$player] = $r !== null && $r['deleted_at'] === null && !empty($r['data']['active']) && preg_match('/^\d{3,12}$/', trim((string)($r['data']['member_number'] ?? ''))) === 1;
		}
		return $this->known[$player];
	}

	/** Whether this member may say that they can play for this team. */
	public function may(string $team, string $player): bool {
		return $this->plays($player) || $this->in($team, $player);
	}
}
