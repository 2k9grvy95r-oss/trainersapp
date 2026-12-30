<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

/** What someone still has to pay for something they ordered or signed up for: a payment reference, and what happens when it is paid. */
class Dues {
	/** Where such a payment can be, with the field that says how much, and what it is called. */
	public const PARTS = ['order_in' => 'een bestelling', 'shop_order' => 'een bestelling in de shop', 'camp_in' => 'een inschrijving voor een stage'];

	public function __construct(private Kit $kit, private Store $store, private Ledger $ledger) {
	}

	/** A payment reference that nothing else has. */
	public function reference(): string {
		$used = [];
		foreach (['member_fee', ...array_keys(self::PARTS)] as $part) {
			foreach ($this->store->part($part) === null ? [] : $this->store->records($part) as $r) {
				$used[$r['data']['reference'] ?? ''] = true;
			}
		}
		do {
			$ref = Books::reference(random_int(1000000000, 9999999999));
		} while (isset($used[$ref]));
		return $ref;
	}

	/** Where to pay to. */
	public function iban(): ?string {
		foreach ($this->kit->live('fin_account') as $a) {
			if ($a['data']['journal'] === 'bank' && !empty($a['data']['iban'])) {
				return trim(chunk_split($a['data']['iban'], 4, ' '));
			}
		}
		return null;
	}

	/** Is this still to be paid? */
	public static function open(array $d): bool {
		return empty($d['paid_on']) && $d['total_cents'] > 0 && !in_array($d['status'], ['cancelled', 'wait', 'out', 'paid'], true);
	}

	/** Paid by a line of a bank statement, which makes the booking itself. */
	public function paid(string $part, string $id, string $day, ?string $entry, string $by): void {
		$this->kit->write($part, $id, static fn (?array $now) => $now !== null && self::open($now) ? ($part === 'order_in' ? ['status' => 'paid'] : []) + ['paid_on' => $day, 'entry' => $entry] : throw new \UnexpectedValueException(), $by);
	}

	/**
	 * Paid or not paid, said by the board. Not for order_in, which has its own way in Orders.
	 * @param array<string, string> $v account, category, day. $book: whether this person may write in the journal
	 */
	public function settle(string $part, string $id, bool $paid, array $v, bool $book, string $text, string $by): void {
		$this->store->atomic(fn () => $this->kit->write($part, $id, function (?array $now) use ($paid, $v, $book, $text, $by): array {
			$now ?? throw new \InvalidArgumentException('Dit bestaat niet meer.');
			if ($paid ? !self::open($now) : empty($now['paid_on'])) {
				throw new \InvalidArgumentException($paid ? 'Hier is niets (meer) te betalen.' : 'Dit staat al op niet betaald.');
			}
			if (!$paid) {
				if (!empty($now['entry']) && !$book) {
					throw new \InvalidArgumentException('Deze betaling staat in het dagboek. Alleen wie aan de boekhouding kan, zet dit terug.');
				}
				$this->ledger->undo($now['entry'] ?? null, $by);
				return ['paid_on' => null, 'entry' => null];
			}
			$day = Fields::clean([['name' => 'd', 'type' => 'date', 'label' => 'Datum']], ['d' => ($v['day'] ?? '') ?: Books::today()])['d'];
			if ($day > Books::today()) {
				throw new \InvalidArgumentException('De betaaldatum ligt in de toekomst.');
			}
			$entry = !$book || ($v['account'] ?? '') === '' ? null : $this->ledger->book(['account' => $v['account'], 'day' => $day, 'text' => $text . ' ' . $now['name'], 'kind' => 'income', 'cents' => $now['total_cents'], 'category' => ($v['category'] ?? '') ?: null], $by);
			return ['paid_on' => $day, 'entry' => $entry];
		}, $by));
	}
}
