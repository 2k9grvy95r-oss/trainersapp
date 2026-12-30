<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

use OCP\IGroupManager;
use OCP\IUserSession;

/** Who sees or changes which part. Administrators of this Nextcloud: everything but the strict parts. */
class Access {
	public function __construct(private IGroupManager $groups, private IUserSession $session) {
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
