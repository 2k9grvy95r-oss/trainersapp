<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

/**
 * The shop of the club: clothes in sizes, rubbers in thickness and colour, and other equipment with a choice of its own. Every combination
 * has its own stock. Ordering takes it from the stock at once, cancelling puts it back; every change is kept with the reason.
 */
class Shop {
	private const AXES = ['size', 'thickness', 'color', 'other'];
	private const FOR = ['wear' => ['size', 'color'], 'rubber' => ['thickness', 'color'], 'gear' => ['other']];

	public function __construct(private Kit $kit, private Store $store, private Dues $dues, private Files $files) {
	}

	/** "M, blauw" */
	public static function label(array $s): string {
		$mm = static fn (string $v): string => preg_match('/^\d+([.,]\d+)?$/D', $v) ? $v . ' mm' : $v;
		return implode(', ', array_filter(array_map(static fn (string $k) => $k === 'thickness' ? $mm((string)($s[$k] ?? '')) : (string)($s[$k] ?? ''), self::AXES), static fn (string $v) => $v !== ''));
	}

	/** @return array<string, list<array>> the combinations of every item, in their order */
	private function stock(): array {
		$out = [];
		foreach ($this->kit->live('shop_stock') as $r) {
			$out[$r['data']['item']][] = $r;
		}
		foreach ($out as &$list) {
			usort($list, static fn (array $a, array $b) => [$a['data']['sort'], $a['uuid']] <=> [$b['data']['sort'], $b['uuid']]);
		}
		return $out;
	}

	private static function lines(array $d): array {
		return json_decode((string)$d['lines'], true) ?: [];
	}

	// --- setting it up -------------------------------------------------------------------------
	/** Makes every combination of these that is not there yet. @param array<string, mixed> $lists size, thickness, color, other: each a list of words. @return int how many are new */
	public function combine(string $item, array $lists, string $by): int {
		$i = $this->kit->there('shop_item', $item, 'Dit artikel bestaat niet meer.')['data'];
		$all = [[]];
		foreach (self::FOR[$i['kind']] as $axis) {
			$words = [];
			foreach (is_array($lists[$axis] ?? null) ? $lists[$axis] : [] as $w) {
				$w = is_string($w) ? Kit::text($w, $axis === 'other' ? 60 : 40, 'een keuze') : null;
				if ($w !== null) {
					$words[mb_strtolower($w)] ??= $w;
				}
			}
			$next = [];
			foreach ($words === [] ? [] : $all as $a) {
				foreach ($words as $w) {
					$next[] = $a + [$axis => $w];
				}
			}
			$all = $next ?: $all;
			if (count($all) > 300) {
				throw new \InvalidArgumentException('Dat zijn te veel combinaties. Geef er minder tegelijk in.');
			}
		}
		$now = $this->stock()[$item] ?? [];
		$have = array_flip(array_map(static fn (array $r) => mb_strtolower(self::label($r['data'])), $now));
		$new = array_values(array_filter($all, static fn (array $a) => !isset($have[mb_strtolower(self::label($a))])));
		$this->store->atomic(function () use ($item, $new, $now, $by): void {
			// An item that had no choice until now: without anything in stock, "no choice" makes room for the choices.
			foreach ($new === [] || self::label($new[0]) === '' ? [] : $now as $r) {
				if (self::label($r['data']) === '' && (int)$r['data']['stock'] === 0 && !$this->ordered(static fn (array $l) => $l['v'] === $r['uuid'])) {
					$this->store->forget($r);
				}
			}
			$sort = max([0, ...array_map(static fn (array $r) => (int)$r['data']['sort'], $now)]);
			foreach ($new as $n => $a) {
				$this->kit->write('shop_stock', Kit::uuid(), static fn () => ['item' => $item, 'stock' => 0, 'sort' => $sort + $n + 1] + $a, $by);
			}
		});
		return count($new);
	}

	/** $change: how many come in (or go out, below zero); $count: how many are really there. */
	public function count(string $stock, ?int $change, ?int $count, string $why, string $by): void {
		$this->kit->there('shop_stock', $stock, 'Deze keuze bestaat niet meer.');
		if (($change === null) === ($count === null) || abs($change ?? $count) > 100000 || ($count ?? 0) < 0) {
			throw new \InvalidArgumentException('Vul een geldig aantal in.');
		}
		$why = Kit::text($why, 200, 'de reden') ?? ($count === null ? ($change > 0 ? 'Geleverd' : 'Verkocht of weg') : 'Geteld');
		$this->store->atomic(fn () => $this->move($stock, static fn (int $now) => $count === null ? $change : $count - $now, $why, $by));
	}

	/** @param callable $by_how gets what is in stock now, and gives the change */
	private function move(string $stock, callable $by_how, string $why, string $who): void {
		$did = $left = 0;
		$item = '';
		$this->kit->write('shop_stock', $stock, static function (?array $now) use ($by_how, &$did, &$left, &$item): ?array {
			$now ?? throw new \InvalidArgumentException('Deze keuze bestaat niet meer.');
			$did = $by_how((int)$now['stock']);
			$left = (int)$now['stock'] + $did;
			$item = $now['item'];
			return $did === 0 ? null : ['stock' => $left];
		}, $who);
		if ($did !== 0) {
			$this->kit->write('shop_move', Kit::uuid(), static fn () => ['item' => $item, 'stock' => $stock, 'day' => Books::today(), 'change' => $did, 'left' => $left, 'why' => $why], $who);
		}
	}

	public function photo(string $item, ?string $base64, string $by): void {
		$old = $this->kit->there('shop_item', $item, 'Dit artikel bestaat niet meer.')['data']['photo'] ?? null;
		$new = $base64 === null ? null : $this->files->put('shop', $item . '-' . bin2hex(random_bytes(4)), $base64, 3000000, ['jpg', 'png']);
		$this->kit->write('shop_item', $item, static fn () => ['photo' => $new], $by);
		if ($old !== null) {
			$this->files->drop('shop', $old);
		}
	}

	/** $any: also of what is not for sale now, for who runs the shop. */
	public function picture(string $item, bool $any = false): array {
		$i = $this->kit->there('shop_item', $item, 'Dit artikel bestaat niet meer.')['data'];
		return empty($i['photo']) || (!$any && !$i['active']) ? throw new \InvalidArgumentException('Er is geen foto.') : $this->files->get('shop', $i['photo']);
	}

	// --- for members ---------------------------------------------------------------------------
	/** What is for sale. Of what is in stock they see no more than "enough" or how few there are. */
	private function sale(): array {
		$stock = $this->stock();
		$items = array_filter($this->kit->live('shop_item'), static fn (array $r) => !empty($r['data']['active']) && isset($stock[$r['uuid']]));
		usort($items, static fn (array $a, array $b) => [$a['data']['sort'], $a['data']['name']] <=> [$b['data']['sort'], $b['data']['name']]);
		$out = [];
		foreach ($items as $r) {
			$d = $r['data'];
			$kinds = array_values(array_map(static fn (array $s) => ['id' => $s['uuid'], 'cents' => $s['data']['price_cents'] ?? $d['price_cents'], 'left' => max(0, min(10, (int)$s['data']['stock']))] + array_intersect_key($s['data'], array_flip(self::AXES)),
				array_filter($stock[$r['uuid']], static fn (array $s) => ($s['data']['active'] ?? true) !== false)));
			if ($kinds !== []) {
				$out[] = ['id' => $r['uuid'], 'name' => $d['name'], 'kind' => $d['kind'], 'details' => $d['details'] ?? null, 'option' => $d['option_label'] ?? null, 'ask' => $d['ask'] ?? null, 'photo' => $d['photo'] ?? null, 'more' => !empty($d['backorder']), 'choices' => $kinds];
			}
		}
		return $out;
	}

	public function mine(string $who): ?array {
		if (!$this->kit->on('shop_item')) {
			return null;
		}
		$orders = array_values(array_filter($this->kit->live('shop_order'), static fn (array $r) => ($r['data']['who'] ?? null) === $who));
		usort($orders, static fn (array $a, array $b) => $b['changed_at'] <=> $a['changed_at']);
		$items = $this->sale();
		return $items === [] && $orders === [] ? null : ['items' => $items, 'orders' => array_map($this->shown(...), array_slice($orders, 0, 20))];
	}

	private function shown(array $r): array {
		$d = $r['data'];
		return ['id' => $r['uuid'], 'name' => $d['name'], 'day' => $d['day'], 'status' => $d['status'], 'cents' => $d['total_cents'], 'due' => Dues::open($d), 'paid_on' => $d['paid_on'] ?? null, 'reference' => $d['reference'], 'iban' => $this->dues->iban(), 'note' => $d['note'] ?? null,
			'lines' => array_map(static fn (array $l) => ['name' => $l['name'] . ($l['label'] === '' ? '' : ", {$l['label']}") . (empty($l['answer']) ? '' : " ({$l['answer']})"), 'n' => $l['n'], 'cents' => $l['cents']], self::lines($d))];
	}

	/**
	 * @param array<string, mixed> $v key (made by the page, so that sending twice orders once), note, lines: list of {v: the combination, n, answer}
	 * @param string $who as in Door, empty when the board types it
	 */
	public function place(array $v, string $name, string $who, string $by): array {
		$id = is_string($v['key'] ?? null) ? $v['key'] : '';
		if (!preg_match('/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/D', $id) || !is_array($v['lines'] ?? null) || count($v['lines']) > 40) {
			throw new \InvalidArgumentException('Ongeldige vraag.');
		}
		$again = function () use ($id, $who): ?array {
			$r = $this->store->record('shop_order', $id);
			return $r === null ? null : (($r['data']['who'] ?? '') === $who || ($r['data']['who'] ?? null) === null && $who === '' ? $this->shown($r) : throw new \InvalidArgumentException('Ongeldige vraag.'));
		};
		if ($done = $again()) {
			return $done;
		}
		$name = Kit::text($name, 200, 'de naam', true);
		$items = $this->kit->byId('shop_item');
		$stock = $this->kit->byId('shop_stock');
		$lines = [];
		$total = 0;
		foreach ($v['lines'] as $l) {
			$n = is_array($l) ? $l['n'] ?? 0 : 0;
			$s = is_array($l) && is_string($l['v'] ?? null) ? $stock[$l['v']] ?? null : null;
			$i = $s === null ? null : $items[$s['data']['item']] ?? null;
			if ($i === null || ($who !== '' && (!$i['data']['active'] || ($s['data']['active'] ?? true) === false))) {
				throw new \InvalidArgumentException('Iets uit je mandje is niet meer te koop. Haal het eruit en probeer opnieuw.');
			}
			if (!is_int($n) || $n < 1 || $n > 50) {
				throw new \InvalidArgumentException("Kies voor {$i['data']['name']} een aantal van 1 tot 50.");
			}
			$answer = empty($i['data']['ask']) || !is_string($l['answer'] ?? null) ? null : Kit::text($l['answer'], 120, 'je antwoord');
			$cents = (int)($s['data']['price_cents'] ?? $i['data']['price_cents']);
			$lines[] = ['v' => $s['uuid'], 'item' => $i['uuid'], 'name' => $i['data']['name'], 'label' => self::label($s['data']), 'n' => $n, 'cents' => $cents, 'answer' => $answer];
			$total += $n * $cents;
		}
		if ($lines === []) {
			throw new \InvalidArgumentException('Je mandje is leeg.');
		}
		$data = ['name' => $name, 'lines' => json_encode($lines, JSON_UNESCAPED_UNICODE), 'note' => Kit::text(is_string($v['note'] ?? null) ? $v['note'] : '', 300, 'de opmerking'), 'day' => Books::today(), 'status' => 'open', 'total_cents' => $total, 'reference' => $this->dues->reference(), 'who' => $who ?: null];
		usort($lines, static fn (array $a, array $b) => $a['v'] <=> $b['v']); // always in the same order, so that two orders never wait for each other
		try {
			$this->store->atomic(function () use ($id, $data, $lines, $items, $name, $who, $by): void {
				$this->kit->write('shop_order', $id, static fn (?array $now) => $now === null ? $data : throw new \InvalidArgumentException('Ongeldige vraag.'), $by);
				foreach ($lines as $l) {
					$this->move($l['v'], static function (int $now) use ($l, $items, $who): int {
						if ($now < $l['n'] && empty($items[$l['item']]['data']['backorder']) && $who !== '') {
							$what = $l['name'] . ($l['label'] === '' ? '' : " ({$l['label']})");
							throw new \InvalidArgumentException($now > 0 ? "Van $what zijn er nog maar $now." : "$what is uitverkocht.");
						}
						return -$l['n'];
					}, "Bestelling $name", $by);
				}
			});
		} catch (\OCP\DB\Exception $e) { // sent twice at the same moment
			return $again() ?? throw $e;
		}
		if ($who !== '') {
			$this->kit->ring(array_map('strval', array_keys($this->kit->staff('shop_item'))), 'Nieuwe bestelling in de shop', $name . ': ' . implode(', ', array_map(static fn (array $l) => "{$l['n']} × {$l['name']}" . ($l['label'] === '' ? '' : " ({$l['label']})"), $lines)), 'shop_item', substr("shop-$id", 0, 40));
		}
		return $this->shown($this->store->record('shop_order', $id));
	}

	/** Not needed any more: everything goes back in stock. $who: the member themselves, only as long as nobody worked on it. */
	public function cancel(string $id, ?string $who, string $by): void {
		$r = $this->kit->there('shop_order', $id, 'Deze bestelling bestaat niet meer.');
		if ($who !== null && ($r['data']['who'] ?? null) !== $who) {
			throw new \InvalidArgumentException('Deze bestelling bestaat niet meer.');
		}
		$this->store->atomic(function () use ($id, $who, $by): void {
			$lines = [];
			$name = '';
			$this->kit->write('shop_order', $id, static function (?array $now) use ($who, &$lines, &$name): array {
				if ($now === null || $now['status'] === 'cancelled') {
					throw new \InvalidArgumentException('Deze bestelling is al geannuleerd.');
				}
				if (!empty($now['paid_on']) && $now['total_cents'] > 0) {
					throw new \InvalidArgumentException($who === null ? 'Dit is al betaald. Zet het eerst terug op niet betaald.' : 'Deze bestelling is al betaald. Spreek het bestuur aan.');
				}
				if ($who !== null && $now['status'] !== 'open') {
					throw new \InvalidArgumentException('Je bestelling ligt al klaar. Spreek het bestuur aan.');
				}
				$lines = self::lines($now);
				$name = $now['name'];
				return ['status' => 'cancelled'];
			}, $by);
			usort($lines, static fn (array $a, array $b) => $a['v'] <=> $b['v']);
			foreach ($lines as $l) {
				if ($this->store->record('shop_stock', $l['v']) !== null) { // a choice that is gone needs no stock
					$this->move($l['v'], static fn () => $l['n'], "Geannuleerd: $name", $by);
				}
			}
		});
	}

	/** open, ready (lies in the club) or done (fetched). */
	public function status(string $id, string $status, string $by): void {
		if (!in_array($status, ['open', 'ready', 'done'], true)) {
			throw new \InvalidArgumentException('Kies wat er met de bestelling gebeurt.');
		}
		$who = null;
		$this->kit->there('shop_order', $id, 'Deze bestelling bestaat niet meer.');
		$this->kit->write('shop_order', $id, static function (?array $now) use ($status, &$who): ?array {
			if ($now === null || $now['status'] === 'cancelled') {
				throw new \InvalidArgumentException('Deze bestelling is geannuleerd.');
			}
			$who = $now['status'] !== $status && $status === 'ready' ? $now['who'] ?? null : null;
			return $now['status'] === $status ? null : ['status' => $status];
		}, $by);
		if ($who !== null) {
			$this->kit->told($who, 'Je bestelling ligt klaar', 'Je kunt ze afhalen in de club.', 'page=club', 'shop');
		}
	}

	public function pay(string $id, bool $paid, array $v, bool $book, string $by): void {
		$this->dues->settle('shop_order', $id, $paid, $v, $book, 'Shop', $by);
	}

	// --- rules ---------------------------------------------------------------------------------
	/** Is there an order that is not fetched yet with a line like this? */
	private function ordered(callable $f): bool {
		foreach ($this->kit->live('shop_order') as $r) {
			if (in_array($r['data']['status'], ['open', 'ready'], true) && array_filter(self::lines($r['data']), $f) !== []) {
				return true;
			}
		}
		return false;
	}

	/** Before a record changes or goes, see RecordController. */
	public function check(string $part, string $id, ?array $old, ?array $new): void {
		if ($new === null && in_array($part, ['shop_item', 'shop_stock'], true) && $this->ordered(static fn (array $l) => $l[$part === 'shop_item' ? 'item' : 'v'] === $id)) {
			throw new \InvalidArgumentException('Hier is nog een bestelling van. Handel die eerst af, of zet “Te koop” uit.');
		}
		if ($part === 'shop_order' && $new === null && in_array($old['status'], ['open', 'ready'], true)) {
			throw new \InvalidArgumentException('Annuleer deze bestelling eerst. Dan komt alles terug in de voorraad.');
		}
		if ($part === 'shop_stock' && $new !== null) {
			foreach ($this->stock()[$new['item']] ?? [] as $r) {
				if ($r['uuid'] !== $id && mb_strtolower(self::label($r['data'])) === mb_strtolower(self::label($new))) {
					throw new \InvalidArgumentException('Deze keuze staat er al.');
				}
			}
		}
	}

	/** Two years after it was fetched or cancelled an order goes, and pictures that belong to nothing. */
	public function purge(): void {
		if ($this->store->part('shop_order') === null) {
			return;
		}
		$old = (Store::now() - 730 * 86400000);
		foreach ($this->store->records('shop_order') as $r) {
			if (in_array($r['data']['status'], ['done', 'cancelled'], true) && !Dues::open($r['data']) && $r['changed_at'] < $old) {
				$this->store->forget($r);
			}
		}
		$this->files->clean('shop', array_filter(array_map(static fn (array $r) => $r['data']['photo'] ?? null, $this->store->records('shop_item'))));
	}
}
