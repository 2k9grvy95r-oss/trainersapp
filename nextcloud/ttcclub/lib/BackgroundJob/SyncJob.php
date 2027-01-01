<?php
declare(strict_types=1);
namespace OCA\TtcClub\BackgroundJob;

use OCA\TtcClub\Service\Away;
use OCA\TtcClub\Service\Chat;
use OCA\TtcClub\Service\Claims;
use OCA\TtcClub\Service\ClubRules;
use OCA\TtcClub\Service\Door;
use OCA\TtcClub\Service\Figures;
use OCA\TtcClub\Service\Notes;
use OCA\TtcClub\Service\Orders;
use OCA\TtcClub\Service\Sport;
use OCA\TtcClub\Service\Store;
use OCA\TtcClub\Service\Sync;
use OCA\TtcClub\Service\Vttl;
use OCP\AppFramework\Utility\ITimeFactory;
use OCP\BackgroundJob\TimedJob;

class SyncJob extends TimedJob {
	public function __construct(ITimeFactory $time, private Sync $sync, private Store $store, private Door $door, private Sport $sport, private Vttl $vttl, private Chat $chat, private Notes $notes, private Claims $claims, private Orders $orders, private ClubRules $rules, private Figures $figures, private Away $away) {
		parent::__construct($time);
		$this->setInterval(240); // every run of cron.php (5 minutes)
		$this->setAllowParallelRuns(false);
	}

	protected function run($argument): void {
		foreach ([$this->sync->all(...), $this->store->purge(...), $this->door->purge(...), $this->sport->purge(...), $this->vttl->tick(...), $this->chat->purge(...), $this->claims->purge(...), $this->orders->purge(...),
			$this->rules->purge(...), $this->away->purge(...), $this->notes->purge(...), $this->notes->send(...), $this->figures->tick(...)] as $step) { // the last one may take a while
			$this->store->fresh(); // someone may have changed something meanwhile
			$step();
		}
	}
}
