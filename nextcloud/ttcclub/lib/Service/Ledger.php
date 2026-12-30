<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

/** A booking for something that was paid: a ticket of a member, or an order. An ordinary booking, as if it was typed in the journal. */
class Ledger {
	public function __construct(private Store $store, private Kit $kit) {
	}

	/** @param array{account: string, day: string, text: string, kind: string, cents: int, category: ?string, event?: ?string} $b @return string its id */
	public function book(array $b, string $who): string {
		if ($b['day'] > Books::today()) {
			throw new \InvalidArgumentException('De betaaldatum ligt in de toekomst.');
		}
		$part = in_array($b['account'], ['bank', 'cash'], true) ? 'fin_entry' : 'fin_move';
		if ($part === 'fin_move') {
			$a = $this->kit->there('fin_account', $b['account'], 'Kies een rekening.')['data'];
			if (!empty($a['start_on']) && $b['day'] < $a['start_on']) {
				throw new \InvalidArgumentException($a['name'] . ' begint hier pas op ' . date('d/m/Y', strtotime($a['start_on'])) . '.');
			}
		}
		if ($b['category'] !== null && $b['category'] !== '' && $this->kit->there('fin_category', $b['category'], 'Deze categorie bestaat niet meer.')['data']['kind'] !== $b['kind']) {
			throw new \InvalidArgumentException('Kies een categorie voor ' . ($b['kind'] === 'income' ? 'inkomsten' : 'uitgaven') . '.');
		}
		$fields = $this->store->part($part)['fields'] ?? throw new \InvalidArgumentException('De boekhouding staat uit.');
		$data = Fields::clean($fields, ['account' => $b['account'], 'description' => mb_substr($b['text'], 0, 300), 'entry_date' => $b['day'], 'kind' => $b['kind'], 'amount_cents' => $b['cents'], 'category' => $b['category'], 'event' => $b['event'] ?? null]);
		$id = Kit::uuid();
		$this->kit->write($part, $id, static fn () => $data, $who, $part === 'fin_entry');
		return $id;
	}

	/** Takes such a booking away again; when someone did that already, nothing happens. */
	public function undo(?string $id, string $who): void {
		foreach ($id === null ? [] : ['fin_entry', 'fin_move'] as $part) {
			$r = $this->store->record($part, $id);
			if ($r === null || $r['deleted_at'] !== null) {
				continue;
			}
			if ($part === 'fin_move' || $this->store->alone() || $r['base'] === null && $r['version'] === null) {
				$this->store->forget($r);
			} elseif (!$this->store->setRecord($r, ['deleted_at' => Store::now(), 'dirty' => 1, 'blocked' => 0, 'changed_at' => Store::now(), 'changed_by' => $who])) {
				throw new \InvalidArgumentException('Iemand anders wijzigt de boeking nu ook. Probeer opnieuw.');
			}
		}
	}
}
