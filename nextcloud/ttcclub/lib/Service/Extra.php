<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

/** What members and parents can do beside their own card, in one answer for their page. */
class Extra {
	public function __construct(private Kit $kit, private Claims $claims, private Orders $orders, private Calls $calls, private Attest $attest, private Shop $shop, private Ladder $ladder, private Tour $tour, private Camps $camps, private Surveys $surveys, private Away $away, private Squads $squads) {
	}

	/** @param list<array> $people see Door::people() */
	public function mine(array $people, string $who): array {
		$ids = Mine::ids($people);
		$notes = $this->claims->mine($who);
		$wishes = [];
		if ($this->kit->on('ic_team')) {
			foreach ($this->squads->all() as $list) {
				foreach (array_intersect($ids, array_map('strval', array_keys($list))) as $player) {
					$wishes[$player] ??= ['never' => [], 'note' => null];
				}
			}
			foreach ($ids as $player) {
				if ($this->squads->plays($player)) {
					$wishes[$player] ??= ['never' => [], 'note' => null];
				}
			}
			foreach ($wishes === [] ? [] : $this->kit->live('ic_wish') as $r) {
				if (isset($wishes[$r['data']['player']])) {
					$wishes[$r['data']['player']] = ['never' => array_map('intval', array_filter(explode(',', (string)$r['data']['never']))), 'note' => $r['data']['note'] ?? null];
				}
			}
		}
		// Only who trains in a group or plays in a team has something to be away from.
		$away = $wishes === [] ? [] : array_fill_keys(array_keys($wishes), true);
		foreach ($this->kit->live('training_member') as $r) {
			if (in_array($r['data']['player'], $ids, true)) {
				$away[$r['data']['player']] = true;
			}
		}
		return ['away' => ['who' => array_keys($away), 'list' => $away === [] ? [] : $this->away->of(array_keys($away))], 'claims' => $this->claims->open() || $notes !== [] ? ['open' => $this->claims->open(), 'list' => $notes] : null, 'orders' => $this->orders->mine($who), 'calls' => (object)$this->calls->mine($ids), 'attest' => $this->attest->ready(), 'wishes' => (object)$wishes,
			'shop' => $this->shop->mine($who), 'ladders' => $this->ladder->mine($ids), 'tours' => $this->tour->mine($ids), 'camps' => $this->camps->mine($ids), 'surveys' => $this->surveys->mine($who)];
	}
}
