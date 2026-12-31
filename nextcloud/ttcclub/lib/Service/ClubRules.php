<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

/** What has to be right before a record of ClubParts changes or goes, and what follows from it. */
class ClubRules {
	public function __construct(private Shop $shop, private Tour $tour, private Camps $camps, private Surveys $surveys, private Dues $dues, private Join $join, private Guests $guests) {
	}

	/** @throws \InvalidArgumentException when it cannot be. $new null: the record goes */
	public function check(string $part, string $id, ?array $old, ?array $new): void {
		if ($new === null && isset(Dues::PARTS[$part]) && !empty($old['paid_on']) && $old['total_cents'] > 0) {
			throw new \InvalidArgumentException('Dit is al betaald. Zet het eerst terug.');
		}
		match (true) {
			str_starts_with($part, 'shop_') => $this->shop->check($part, $id, $old, $new),
			$part === 'club_tour' || $part === 'tour_entry' => $this->tour->check($part, $old, $new),
			$part === 'camp' || $part === 'camp_in' => $this->camps->check($part, $id, $old, $new),
			$part === 'survey' => $this->surveys->check($part, $id, $old, $new),
			$part === 'fit_result' && $new !== null && !preg_match('/^\d{1,6}([.,]\d{1,3})?$/D', $new['value']) => throw new \InvalidArgumentException('Een uitslag is een getal, bijvoorbeeld 12,4.'),
			$part === 'clearance' && $new !== null && $new['issued_on'] > Books::today() => throw new \InvalidArgumentException('De datum van het uittreksel ligt in de toekomst.'),
			default => null,
		};
	}

	public function after(string $part, string $id, ?array $old, array $new, string $who): void {
		if ($part === 'camp' && $old !== null && ($old['most'] ?? null) !== ($new['most'] ?? null)) {
			$this->camps->after($id, $who);
		}
	}

	/** A line of a bank statement that pays for something: "shop:<id>". @return ?array{string, array} the part and the record, when it is still to be paid */
	public function due(string $fee, callable $alive): ?array {
		[$kind, $id] = explode(':', $fee, 2) + ['', ''];
		$part = ['order' => 'order_in', 'shop' => 'shop_order', 'camp' => 'camp_in'][$kind] ?? null;
		$r = $part === null ? null : $alive($part, $id);
		return $r !== null && Dues::open($r['data']) ? [$part, $r] : null;
	}

	public function paid(string $part, string $id, string $day, ?string $entry, string $who): void {
		$this->dues->paid($part, $id, $day, $entry, $who);
	}

	public function purge(): void {
		$this->shop->purge();
		$this->camps->purge();
		$this->join->purge();
		$this->guests->purge();
	}
}
