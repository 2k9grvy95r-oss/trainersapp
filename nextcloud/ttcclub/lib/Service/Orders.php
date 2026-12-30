<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

use OCP\Security\ISecureRandom;

/** Ordering meals for an event, by members and by anyone with the link. Paid by bank transfer or at the till; there is no online payment. */
class Orders {
	public function __construct(private Kit $kit, private Store $store, private Ledger $ledger, private ISecureRandom $random) {
	}

	/** A link of its own for every event, that nobody can guess. */
	public function token(): string {
		return $this->random->generate(20, ISecureRandom::CHAR_HUMAN_READABLE);
	}

	private function form(string $token): ?array {
		foreach (strlen($token) < 16 ? [] : $this->kit->live('order_open') as $r) {
			if (hash_equals((string)$r['data']['token'], $token)) {
				return $r;
			}
		}
		return null;
	}

	/** What can be ordered. No names of others, and nothing of the board. */
	private function menu(array $o): ?array {
		$e = $this->store->record('volunteer_event', $o['data']['event']);
		if ($e === null || $e['deleted_at'] !== null || !empty($e['data']['template']) || !$this->kit->on('volunteer_event')) {
			return null;
		}
		$d = $e['data'];
		$of = fn (string $part): array => array_values(array_filter($this->kit->live($part), static fn (array $r) => $r['data']['event'] === $e['uuid']));
		$sort = static function (array $list): array {
			usort($list, static fn (array $a, array $b) => [$a['data']['sort'] ?? 0, $a['data']['name'] ?? $a['data']['label']] <=> [$b['data']['sort'] ?? 0, $b['data']['name'] ?? $b['data']['label']]);
			return $list;
		};
		$items = array_values(array_filter($of('event_menu_item'), static fn (array $r) => ($r['data']['active'] ?? true) !== false));
		$until = $o['data']['until'] ?? $d['starts_on'];
		return ['event' => $e['uuid'], 'title' => $d['title'], 'day' => $d['starts_on'], 'end' => $d['ends_on'] ?? null, 'info' => $o['data']['info'] ?? null, 'until' => $until, 'open' => !empty($o['data']['open']) && $until >= Books::today() && $items !== [],
			'items' => array_map(static fn (array $r) => ['id' => $r['uuid'], 'name' => $r['data']['name'], 'cents' => (int)$r['data']['price_cents']], $sort($items)), 'shifts' => array_map(static fn (array $r) => ['id' => $r['uuid'], 'name' => $r['data']['label']], $sort($of('event_order_shift')))];
	}

	public function look(string $token): array {
		$o = $this->form($token);
		return ($o === null ? null : $this->menu($o)) ?? throw new \InvalidArgumentException('Dit bestelformulier bestaat niet (meer).');
	}

	/** Where to pay to. */
	private function iban(): ?string {
		foreach ($this->kit->live('fin_account') as $a) {
			if ($a['data']['journal'] === 'bank' && !empty($a['data']['iban'])) {
				return trim(chunk_split($a['data']['iban'], 4, ' '));
			}
		}
		return null;
	}

	/**
	 * @param array<string, mixed> $v key (made by the page, so that sending twice orders once), name, email, phone, shift, note, count (dish => how many)
	 * @param string $who the member, as in Door; empty for a visitor. $board: typed by the board, also when ordering is closed
	 */
	public function place(string $token, array $v, string $who = '', ?string $board = null): array {
		$o = $this->form($token);
		$m = $o === null ? null : $this->menu($o);
		if ($m === null || (!$m['open'] && $board === null)) {
			throw new \InvalidArgumentException('Bestellen kan niet meer.');
		}
		$get = static fn (string $k): string => is_string($v[$k] ?? null) ? $v[$k] : '';
		$id = $get('key');
		if (!preg_match('/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/D', $id)) {
			throw new \InvalidArgumentException('Ongeldige vraag.');
		}
		$known = $this->store->record('order_in', $id);
		if ($known !== null) {
			return $known['data']['event'] === $m['event'] && $known['data']['who'] === ($who ?: null) ? $this->shown($known) : throw new \InvalidArgumentException('Ongeldige vraag.');
		}
		$count = is_array($v['count'] ?? null) ? $v['count'] : [];
		$lines = [];
		$total = 0;
		foreach ($m['items'] as $i) {
			$n = $count[$i['id']] ?? 0;
			if (!is_int($n) || $n < 0 || $n > 50) {
				throw new \InvalidArgumentException("Kies voor {$i['name']} een aantal tot 50.");
			}
			if ($n > 0) {
				$lines[] = ['id' => $i['id'], 'name' => $i['name'], 'cents' => $i['cents'], 'n' => $n];
				$total += $n * $i['cents'];
			}
		}
		if ($lines === []) {
			throw new \InvalidArgumentException('Kies minstens één gerecht.');
		}
		$shift = $get('shift') ?: null;
		if ($m['shifts'] !== [] && !in_array($shift, array_column($m['shifts'], 'id'), true)) {
			throw new \InvalidArgumentException('Kies wanneer je komt eten.');
		}
		$mail = Door::mail($get('email'));
		if ($mail !== '' && (!filter_var($mail, FILTER_VALIDATE_EMAIL) || strlen($mail) > 200)) {
			throw new \InvalidArgumentException('Dit e-mailadres klopt niet.');
		}
		$phone = Kit::text($get('phone'), 40, 'het telefoonnummer');
		if ($phone !== null && !preg_match('~^[0-9+(][0-9 ()./+-]{4,}$~D', $phone)) {
			throw new \InvalidArgumentException('Dit telefoonnummer klopt niet.');
		}
		$name = Kit::text($get('name'), 120, 'je naam', true);
		$all = array_column($this->store->records('order_in'), 'data');
		if ($board === null && count(array_filter($all, static fn (array $d) => $d['event'] === $m['event'])) >= 2000) {
			throw new \InvalidArgumentException('Er zijn te veel bestellingen. Vraag het aan het bestuur.');
		}
		$used = array_flip(array_filter([...array_column($all, 'reference'), ...array_column(array_column($this->store->records('member_fee'), 'data'), 'reference')]));
		do {
			$ref = Books::reference(random_int(1000000000, 9999999999));
		} while (isset($used[$ref]));
		$data = ['event' => $m['event'], 'name' => $name, 'email' => $mail ?: null, 'phone' => $phone, 'shift' => $m['shifts'] === [] ? null : $shift, 'note' => Kit::text($get('note'), 300, 'de opmerking'), 'lines' => json_encode($lines, JSON_UNESCAPED_UNICODE), 'total_cents' => $total, 'reference' => $ref, 'status' => $total === 0 ? 'paid' : 'open', 'who' => $who ?: null];
		$this->kit->write('order_in', $id, static fn (?array $now) => $now === null ? $data : null, $board ?? $name);
		return $this->shown($this->store->record('order_in', $id));
	}

	private function shown(array $r): array {
		$d = $r['data'];
		return ['id' => $r['uuid'], 'event' => $d['event'], 'name' => $d['name'], 'lines' => array_map(static fn (array $l) => ['name' => $l['name'], 'n' => $l['n'], 'cents' => $l['cents']], json_decode((string)$d['lines'], true) ?: []), 'shift' => empty($d['shift']) ? null : $this->store->record('event_order_shift', $d['shift'])['data']['label'] ?? null,
			'cents' => $d['total_cents'], 'status' => $d['status'], 'reference' => $d['reference'], 'iban' => $this->iban(), 'note' => $d['note'] ?? null];
	}

	/** For one member: what can be ordered now, and what they ordered already. */
	public function mine(string $who): array {
		$orders = array_filter($this->kit->live('order_in'), static fn (array $r) => ($r['data']['who'] ?? null) === $who && $r['data']['status'] !== 'cancelled');
		$out = [];
		foreach ($this->kit->live('order_open') as $o) {
			$m = $this->menu($o);
			$mine = $m === null ? [] : array_values(array_filter($orders, static fn (array $r) => $r['data']['event'] === $m['event']));
			if ($m !== null && ($m['open'] || $mine !== []) && ($m['end'] ?? $m['day']) >= Books::today()) {
				$out[] = $m + ['token' => $o['data']['token'], 'mine' => array_map($this->shown(...), $mine)];
			}
		}
		usort($out, static fn (array $a, array $b) => $a['day'] <=> $b['day']);
		return $out;
	}

	// --- for the board -------------------------------------------------------------------------
	/** @param array<string, mixed> $v account, category, day; book = whether it goes in the journal from here */
	public function settle(string $id, string $status, array $v, bool $book, string $by): void {
		$this->kit->there('order_in', $id, 'Deze bestelling bestaat niet meer.');
		if (!in_array($status, ['open', 'paid', 'cancelled'], true)) {
			throw new \InvalidArgumentException('Kies wat er met de bestelling gebeurt.');
		}
		$this->store->atomic(fn () => $this->kit->write('order_in', $id, function (?array $now) use ($status, $v, $book, $by): array {
			$now ?? throw new \InvalidArgumentException('Deze bestelling bestaat niet meer.');
			if ($now['status'] === $status) {
				throw new \InvalidArgumentException('Iemand anders deed dit al.');
			}
			if (!empty($now['entry']) && !$book) {
				throw new \InvalidArgumentException('Deze betaling staat in het dagboek. Alleen wie aan de boekhouding kan, zet dit terug.');
			}
			$this->ledger->undo($now['entry'] ?? null, $by);
			$day = is_string($v['day'] ?? null) && $v['day'] !== '' ? $v['day'] : Books::today();
			$day = Fields::clean([['name' => 'd', 'type' => 'date', 'label' => 'Datum']], ['d' => $day])['d'];
			$entry = $status !== 'paid' || !$book || !is_string($v['account'] ?? null) || $v['account'] === '' ? null : $this->ledger->book(['account' => $v['account'], 'day' => $day, 'text' => 'Bestelling ' . $now['name'], 'kind' => 'income', 'cents' => $now['total_cents'], 'category' => ($v['category'] ?? null) ?: null, 'event' => $now['event']], $by);
			return ['status' => $status, 'paid_on' => $status === 'paid' ? $day : null, 'entry' => $entry];
		}, $by));
	}

	/** Paid by a line of a bank statement, which makes the booking itself. */
	public function paid(string $id, string $day, ?string $entry, string $by): void {
		$this->kit->write('order_in', $id, static fn (?array $now) => ($now['status'] ?? '') === 'open' ? ['status' => 'paid', 'paid_on' => $day, 'entry' => $entry] : throw new \UnexpectedValueException(), $by);
	}

	/** Names and phone numbers are not kept longer than needed: a year after the event the orders go. */
	public function purge(): void {
		if ($this->store->part('order_in') === null) {
			return;
		}
		$old = (new \DateTimeImmutable(Books::today()))->modify('-1 year')->format('Y-m-d');
		$over = [];
		foreach ($this->store->records('order_in') as $r) {
			$over[$r['data']['event']] ??= ($this->store->record('volunteer_event', $r['data']['event'])['data']['starts_on'] ?? '0') < $old;
			if ($over[$r['data']['event']]) {
				$this->store->forget($r);
			}
		}
	}
}
