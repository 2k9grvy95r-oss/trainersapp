<?php
declare(strict_types=1);
namespace OCA\TtcClub\Dashboard;

use OCA\TtcClub\AppInfo\Application;
use OCA\TtcClub\Service\Words;
use OCP\AppFramework\Services\IInitialState;
use OCP\Util;

/** What the widgets on the dashboard need, once for all of them. */
class Scripts {
	/** @var list<string> */
	private array $ids = [];

	public function __construct(private Words $words, private IInitialState $state) {
	}

	/** Only those that this user has: one name too many, and Nextcloud stops showing the widgets after it. */
	public function load(string $id): void {
		if ($this->ids === []) {
			foreach ([...$this->words->board(), 'tiles', 'widget'] as $file) {
				Util::addScript(Application::ID, $file);
			}
			Util::addStyle(Application::ID, 'widget');
		}
		$this->ids[] = $id;
		$this->state->provideInitialState('widgets', $this->ids);
	}
}
