<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

/**
 * What the Tafeltennis App did by itself, for a club that works without it: the booking of a paid fee, a till count,
 * a paid note and a line of the bank, the reference of a new fee, and the checks on what goes in.
 * A booking made here names what it comes from in "source". Bookings from the time of the app have none: those are
 * found by date, amount and account.
 */
class Books {
	private const COINS = [5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];

	public function __construct(private Store $store) {
	}

	public static function today(): string {
		return (new \DateTimeImmutable('now', new \DateTimeZone('Europe/Brussels')))->format('Y-m-d');
	}

	/**
	 * One record goes from $old to $new (null = not there). Makes, changes or removes the bookings that go with it.
	 * Call it inside a transaction, together with writing the record.
	 * @return ?array what to write: $new with what is filled in by itself
	 * @throws \InvalidArgumentException with a text for the user
	 */
	public function apply(string $part, string $id, ?array $old, ?array $new, string $who): ?array {
		return match ($part) {
			'member_fee' => $this->fee($id, $old, $new, $who),
			'till_count' => $this->till($id, $old, $new, $who),
			'expense_claim' => $this->claim($id, $old, $new, $who),
			'bank_line' => $this->line($id, $old, $new, $who),
			'fin_entry' => $this->entry($old, $new, $who),
			'fin_category' => $this->category($id, $new),
			'player' => $this->player($id, $new),
			'guardian' => $new === null ? null : array_merge($new, ['email' => mb_strtolower((string)$new['email'])]),
			'board_action' => $this->action($old, $new),
			'volunteer_event' => $this->event($id, $new),
			default => $new,
		};
	}

	private static function same(?array $a, ?array $b, string $k): bool {
		return ($a[$k] ?? null) === ($b[$k] ?? null);
	}

	private static function past(?string $day, string $what): void {
		if ($day !== null && $day > self::today()) {
			throw new \InvalidArgumentException($what . ' ligt in de toekomst.');
		}
	}

	// --- bookings ------------------------------------------------------------------------------
	/** @param array $data date, description, kind, amount_cents, account and what else is known */
	private function book(string $source, array $data, string $who): string {
		$b = random_bytes(16);
		$b[6] = chr(ord($b[6]) & 0x0f | 0x40);
		$b[8] = chr(ord($b[8]) & 0x3f | 0x80);
		$id = vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($b), 4));
		$fields = $this->store->part('fin_entry')['fields'] ?? null;
		if ($fields === null) {
			return $id;
		}
		$kind = isset($data['category']) ? $this->store->record('fin_category', $data['category'])['data']['kind'] ?? null : null;
		$data = array_merge($data, ['auto' => true, 'category' => $kind === $data['kind'] ? $data['category'] : null, 'description' => mb_substr($data['description'], 0, 300)]);
		$now = Store::now();
		$this->store->addRecord(['part' => 'fin_entry', 'uuid' => $id, 'data' => Fields::pick($fields, $data) + ['source' => $source], 'changed_at' => $now, 'changed_by' => $who]);
		return $id;
	}

	/** The id of the booking that was made for something. */
	public function of(string $source): ?string {
		return $this->booking($source, ['source' => null])['uuid'] ?? null;
	}

	/** The booking of something, by its source or, from the time of the app, by what it must look like. */
	private function booking(string $source, array $like): ?array {
		$found = null;
		foreach ($this->store->records('fin_entry') as $e) {
			$d = $e['data'];
			if ($e['deleted_at'] !== null || empty($d['auto'])) {
				continue;
			}
			if (($d['source'] ?? null) === $source) {
				return $e;
			}
			if ($found === null && !isset($d['source']) && array_intersect_key($d, $like) == $like) {
				$found = $e;
			}
		}
		return $found;
	}

	private function unbook(string $source, array $like): void {
		$e = $this->booking($source, $like);
		if ($e === null) {
			throw new \InvalidArgumentException('De boeking hiervan staat niet meer in het dagboek. Kijk dat eerst na.');
		}
		$this->store->forget($e);
	}

	/** The category and the text of a booking follow what it comes from. */
	private function follow(string $source, array $like, array $values, string $who): void {
		$e = $this->booking($source, $like);
		if ($e !== null && array_intersect_key($e['data'], $values) !== $values) {
			if (isset($values['category']) && ($this->store->record('fin_category', $values['category'])['data']['kind'] ?? null) !== $e['data']['kind']) {
				throw new \InvalidArgumentException('Kies een categorie van dezelfde soort.');
			}
			$this->store->setRecord($e, ['data' => array_merge($e['data'], $values, ['source' => $source]), 'changed_at' => Store::now(), 'changed_by' => $who]);
		}
	}

	// --- fees ----------------------------------------------------------------------------------
	private static function feeLike(array $d): array {
		return ['kind' => 'income', 'account' => 'bank', 'entry_date' => $d['paid_on'], 'amount_cents' => (int)$d['amount_cents'], 'description' => 'Lidgeld'];
	}

	private function fee(string $id, ?array $old, ?array $new, string $who): ?array {
		$was = $old['state'] ?? 'open';
		if ($new === null) {
			if ($was !== 'open') {
				throw new \InvalidArgumentException('Dit lidgeld is al betaald. Zet het eerst terug op te betalen.');
			}
			return null;
		}
		$others = array_filter($this->store->records('member_fee'), static fn (array $r) => $r['uuid'] !== $id && $r['deleted_at'] === null);
		if ($old === null) {
			foreach ($others as $r) {
				if (self::same($r['data'], $new, 'player') && self::same($r['data'], $new, 'plan')) {
					throw new \InvalidArgumentException('Dit lid heeft dit lidgeld al.');
				}
			}
			$used = array_column(array_column($others, 'data'), 'reference');
			do {
				$new['reference'] = self::reference(random_int(1000000000, 9999999999));
			} while (in_array($new['reference'], $used, true));
			$new['paid_cents'] = 0;
		}
		$is = $new['state'];
		if ($was !== 'open' && ($is !== $was && $is !== 'open' || !self::same($old, $new, 'amount_cents') && $is !== 'open' || !self::same($old, $new, 'paid_on') && $is !== 'open')) {
			throw new \InvalidArgumentException('Dit lidgeld is al betaald. Zet het eerst terug op te betalen.');
		}
		if ($is === 'open') {
			if ($was === 'paid' && $old['amount_cents'] > 0) {
				$this->unbook('member_fee:' . $id, self::feeLike($old));
			}
			return array_merge($new, ['paid_on' => null], $was === 'open' ? [] : ['paid_cents' => 0]);
		}
		if ($was !== 'open') {
			return $new;
		}
		$new['paid_on'] ??= self::today();
		self::past($new['paid_on'], 'De betaaldatum');
		$rest = $new['amount_cents'] - (int)($new['paid_cents'] ?? 0);
		if ($is === 'paid' && $rest > 0) {
			$cats = array_filter($this->store->records('fin_category'), static fn (array $c) => $c['deleted_at'] === null && $c['data']['kind'] === 'income' && str_starts_with(mb_strtolower($c['data']['name']), 'lidgeld'));
			usort($cats, static fn (array $a, array $b) => $a['data']['sort'] <=> $b['data']['sort']);
			$this->book('member_fee:' . $id, ['entry_date' => $new['paid_on'], 'description' => 'Lidgeld', 'kind' => 'income', 'amount_cents' => $rest, 'account' => 'bank', 'category' => $cats[0]['uuid'] ?? null], $who);
		}
		$new['paid_cents'] = $new['amount_cents'];
		return $new;
	}

	/** A structured message of the bank: ten digits and their remainder by 97. */
	public static function reference(int $n): string {
		$d = sprintf('%010d%02d', $n, $n % 97 ?: 97);
		return '+++' . substr($d, 0, 3) . '/' . substr($d, 3, 4) . '/' . substr($d, 7) . '+++';
	}

	// --- the till ------------------------------------------------------------------------------
	/** "1000x3 50x4" = three notes of 10 euro and four coins of 50 cent. */
	private static function counted(string $counts): int {
		if (!preg_match('/^\d+x\d{1,5}( \d+x\d{1,5})*$/', $counts)) {
			throw new \InvalidArgumentException('Vul in hoeveel munten en briefjes je telt.');
		}
		$sum = 0;
		foreach (explode(' ', $counts) as $x) {
			[$coin, $n] = array_map('intval', explode('x', $x));
			if (!in_array($coin, self::COINS, true)) {
				throw new \InvalidArgumentException('Deze munt of dit briefje bestaat niet.');
			}
			$sum += $coin * $n;
		}
		return $sum;
	}

	private function till(string $id, ?array $old, ?array $new, string $who): ?array {
		if ($old !== null && $new !== null) {
			return $new; // everything in it stays as it was made
		}
		$d = $new ?? $old;
		$sum = self::counted((string)$d['counts']);
		$takings = $sum - (int)$d['opening_cents'];
		$text = implode(': ', array_filter(['Kassatelling', $d['note'] ?? null]));
		$like = ['kind' => $takings < 0 ? 'expense' : 'income', 'account' => 'cash', 'entry_date' => $d['count_date'], 'amount_cents' => abs($takings), 'description' => $text];
		if ($new === null) {
			$takings === 0 || $this->unbook('till_count:' . $id, $like);
			return null;
		}
		self::past($new['count_date'], 'De datum');
		$takings === 0 || $this->book('till_count:' . $id, $like + ['category' => $new['category'] ?? null, 'event' => $new['event'] ?? null], $who);
		return array_merge($new, ['counted_cents' => $sum, 'left_cents' => min($new['left_cents'] ?? $new['opening_cents'], $sum)]);
	}

	// --- expense notes -------------------------------------------------------------------------
	private function claim(string $id, ?array $old, ?array $new, string $who): ?array {
		$was = $old['status'] ?? 'submitted';
		if ($new === null) {
			if ($was === 'paid') {
				throw new \InvalidArgumentException('Deze nota is betaald en geboekt. Die blijft bewaard.');
			}
			return null;
		}
		self::past($new['claim_date'] ?? null, 'De datum');
		if ($was === 'paid') {
			foreach (['status', 'amount_cents'] as $k) {
				if (!self::same($old, $new, $k)) {
					throw new \InvalidArgumentException('Deze nota is al betaald en geboekt.');
				}
			}
			if (!self::same($old, $new, 'category')) {
				$this->follow('expense_claim:' . $id, ['kind' => 'expense', 'account' => 'bank', 'amount_cents' => $new['amount_cents'], 'category' => $old['category'] ?? null, 'document_url' => $new['document_url'] ?? null], ['category' => $new['category'] ?? null], $who);
			}
			return $new;
		}
		if ($new['status'] === 'paid') {
			$this->book('expense_claim:' . $id, ['entry_date' => self::today(), 'description' => 'Onkostennota ' . ($new['name'] ?? '') . ': ' . ($new['description'] ?? ''), 'kind' => 'expense', 'amount_cents' => $new['amount_cents'], 'account' => 'bank',
				'category' => $new['category'] ?? null, 'document_url' => $new['document_url'] ?? null], $who);
		}
		if (in_array($new['status'], ['paid', 'rejected'], true)) {
			$new['iban'] = null; // no longer needed
		}
		return $new;
	}

	// --- lines of the bank ---------------------------------------------------------------------
	private function line(string $id, ?array $old, ?array $new, string $who): ?array {
		if ($old === null || $new === null) {
			return $new;
		}
		$source = 'bank_line:' . $id;
		$cents = (int)$old['amount_cents'];
		$like = ['kind' => $cents > 0 ? 'income' : 'expense', 'account' => 'bank', 'entry_date' => $old['booked_on'], 'amount_cents' => abs($cents)];
		if (!self::same($old, $new, 'status')) {
			if ($old['status'] === 'matched' || $new['status'] === 'matched') {
				throw new \InvalidArgumentException('Dit is een betaald lidgeld. Zet dat bij Leden terug op te betalen.');
			}
			if ($old['status'] === 'booked') {
				$this->unbook($source, $like + ['description' => $old['description'] ?? null]);
			}
			if ($new['status'] === 'booked') {
				$new['description'] = ($new['description'] ?? '') ?: implode(' - ', array_filter([$old['counterparty'] ?? null, $old['message'] ?? null])) ?: 'Bank';
				$this->book($source, $like + ['description' => $new['description'], 'category' => $new['category'] ?? null], $who);
			} else {
				$new['category'] = $new['description'] = null;
			}
		} elseif ($new['status'] === 'booked') {
			$new['description'] = ($new['description'] ?? '') ?: $old['description'];
			$this->follow($source, $like + ['description' => $old['description'] ?? null], ['category' => $new['category'] ?? null, 'description' => $new['description']], $who);
		}
		return $new;
	}

	/** Another category on a booking: also on the note, the count or the line it comes from. */
	private function entry(?array $old, ?array $new, string $who): ?array {
		if ($new === null || $old === null || empty($old['auto'])) {
			return $new;
		}
		if (isset($new['category']) && ($this->store->record('fin_category', $new['category'])['data']['kind'] ?? null) !== $new['kind']) {
			throw new \InvalidArgumentException('Kies een categorie van dezelfde soort.');
		}
		[$part, $id] = explode(':', ($old['source'] ?? '') . ':');
		$from = $part === '' ? null : $this->store->record($part, $id);
		if ($from !== null) {
			$set = array_intersect_key(['category' => $new['category'], 'event' => $new['event'] ?? null], $from['data']);
			$this->store->setRecord($from, ['data' => array_merge($from['data'], $set), 'changed_at' => Store::now(), 'changed_by' => $who]);
		}
		return $new;
	}

	// --- checks --------------------------------------------------------------------------------
	private function category(string $id, ?array $new): ?array {
		foreach ($new === null ? [] : $this->store->records('fin_category') as $c) {
			if ($c['uuid'] !== $id && $c['deleted_at'] === null && $c['data']['kind'] === $new['kind'] && mb_strtolower($c['data']['name']) === mb_strtolower($new['name'])) {
				throw new \InvalidArgumentException('Deze categorie bestaat al.');
			}
		}
		return $new;
	}

	private function player(string $id, ?array $new): ?array {
		if ($new === null) {
			foreach ($this->store->records('volunteer_signup') as $r) { // the name stands on it
				if (($r['data']['player'] ?? null) === $id) {
					$this->store->forget($r);
				}
			}
			return null;
		}
		$number = $new['member_number'] ?? null;
		foreach ($number === null ? [] : $this->store->records('player') as $r) {
			if ($r['uuid'] !== $id && $r['deleted_at'] === null && $r['data']['member_number'] === $number) {
				throw new \InvalidArgumentException('Een ander lid heeft dit federatienummer al.');
			}
		}
		if (($new['birth_date'] ?? '2000') < '1900' || ($new['birth_date'] ?? '') > self::today()) {
			throw new \InvalidArgumentException('De geboortedatum klopt niet.');
		}
		return self::member($new);
	}

	/** What follows from the rest of a member. */
	public static function member(array $d): array {
		return array_merge($d, ['ranking' => isset($d['ranking']) ? mb_strtoupper($d['ranking']) : null, 'login_email' => isset($d['login_email']) ? mb_strtolower($d['login_email']) : null,
			'membership' => $d['member_status'] ?? $d['membership'] ?? null]);
	}

	/** Who does it is chosen from the board; the name stands next to it. */
	private function action(?array $old, ?array $new): ?array {
		if ($new !== null && !empty($new['person']) && !self::same($old, $new, 'person')) {
			foreach ($this->store->part('board_action')['fields'] as $f) {
				if ($f['name'] === 'person') {
					$new['owner'] = array_column($f['options'] ?? [], 1, 0)[$new['person']] ?? $new['owner'];
				}
			}
		}
		return $new;
	}

	private function event(string $id, ?array $new): ?array {
		foreach ($new !== null ? [] : ['fin_entry', 'fin_move', 'till_count'] as $part) {
			foreach ($this->store->records($part) as $r) {
				if ($r['deleted_at'] === null && ($r['data']['event'] ?? null) === $id) {
					throw new \InvalidArgumentException('Bij dit evenement horen boekingen. Haal het evenement daar eerst weg.');
				}
			}
		}
		return $new;
	}
}
