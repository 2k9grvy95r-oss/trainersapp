<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

use OCP\IGroupManager;
use OCP\IUserSession;

/** Who sees or changes which part. Administrators of this Nextcloud: everything but the strict parts. */
class Access {
	/** @var array<string, bool> */
	private array $board = [];

	public function __construct(private IGroupManager $groups, private IUserSession $session, private Store $store) {
	}

	/** Who is on the board: whoever may see its meetings through a group. */
	private function board(): bool {
		$uid = $this->uid();
		if (!isset($this->board[$uid])) {
			$p = $this->store->part('board_meeting');
			$this->board[$uid] = !empty($p['enabled']) && array_filter(array_keys($p['access'] ?? []), fn (int|string $g) => $this->groups->isInGroup($uid, (string)$g)) !== [];
		}
		return $this->board[$uid];
	}

	public function uid(): string {
		return $this->session->getUser()?->getUID() ?? '';
	}

	public function name(): string {
		return mb_substr($this->session->getUser()?->getDisplayName() ?? '', 0, 80);
	}

	public function admin(): bool {
		return $this->uid() !== '' && $this->groups->isAdmin($this->uid());
	}

	/** none | read | write */
	public function level(array $part): string {
		if (!$part['enabled'] || $this->uid() === '') {
			return 'none';
		}
		// Injuries and what trainers write about a player: also an administrator only through a group.
		if ($this->admin() && empty($part['rules']['strict'])) {
			return 'write';
		}
		// Every member of the board may put players in a line-up (Nico, 1 January 2027).
		if (in_array('ic_team', [$part['part'], $part['parent'] ?? null], true) && $this->board()) {
			return 'write';
		}
		$level = 'none';
		foreach ($part['access'] ?? [] as $group => $l) {
			if ($this->groups->isInGroup($this->uid(), (string)$group)) {
				if ($l === 'write') {
					return 'write';
				}
				$level = 'read';
			}
		}
		return $level;
	}
}
