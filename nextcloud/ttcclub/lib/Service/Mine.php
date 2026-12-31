<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

/**
 * What members and parents see of the club, and what they may change. Everything that goes out is named here one by one:
 * a new field of a part stays inside until it is added.
 */
class Mine {
	/** What they may change on their own card. An e-mail address is what gives access, so that stays with the board. */
	private const CARD = ['mobile', 'phone', 'address', 'postcode', 'city'];
	/** As on the card. The general one stays with the board. */
	private const CONSENTS = ['consent_email' => 'E-mails van de club', 'consent_sms' => 'Sms’en van de club', 'consent_photo' => 'Foto’s op de website en sociale media',
		'consent_birth' => 'Geboortedatum tonen in de club', 'consent_list' => 'Op de ledenlijst staan'];

	public function __construct(private Store $store, private Door $door, private Sport $sport, private Lineup $lineup, private Figures $figures) {
	}

	private function on(string $part): ?array {
		$p = $this->store->part($part);
		return empty($p['enabled']) ? null : $p;
	}

	private function live(string $part): array {
		return $this->on($part) === null ? [] : array_values(array_filter($this->store->records($part), static fn (array $r) => $r['deleted_at'] === null));
	}

	public static function minor(array $m): bool {
		return ($m['r']['data']['birth_date'] ?? '') > (new \DateTimeImmutable(Books::today()))->modify('-18 years')->format('Y-m-d');
	}

	/** Of a child only a parent decides; an address of a child can be used by the child. */
	public static function decides(array $m): bool {
		return $m['is'] === 'parent' ? self::minor($m) : !self::minor($m);
	}

	public static function name(array $m): string {
		return $m['r']['data']['first_name'] . ' ' . $m['r']['data']['last_name'];
	}

	// --- to look at ----------------------------------------------------------------------------
	/** @param list<array> $people see Door::people() */
	public function get(array $people, string $who, int $days = 28): array {
		$all = ['hello' => $this->hello($people, $who), 'people' => array_map($this->person(...), $people), 'pay' => $this->pay(), 'agenda' => $this->agenda($people), 'help' => $this->help($people), 'canHelp' => $this->store->alone()]
			+ $this->sport->mine($people, static fn (array $m) => $m['is'] === 'self' || self::minor($m), $days);
		// A few figures for the first page, for the same people as their follow-up.
		foreach ($this->figures->open() ? $all['follow'] : [] as $id => $f) {
			if ($f['figures']) {
				$all['follow'][$id]['short'] = $this->figures->short((string)$id);
			}
		}
		return $all;
	}

	/** The first name of who looks, when it is known. */
	private function hello(array $people, string $who): ?string {
		foreach ($people as $m) {
			if ($m['is'] === 'self') {
				return $m['r']['data']['first_name'];
			}
		}
		foreach ($this->live('guardian') as $g) {
			if (Door::mail($g['data']['email'] ?? null) === $who && preg_match('/^[\p{L}\'’-]+$/u', $g['data']['first_name'])) {
				return $g['data']['first_name'];
			}
		}
		return null;
	}

	private function person(array $m): array {
		$d = $m['r']['data'];
		$card = $m['card']['data'] ?? [];
		$label = static fn (?array $part, string $field, mixed $v): ?string => array_column(array_column($part['fields'] ?? [], 'options', 'name')[$field] ?? [], 1, 0)[$v] ?? null;
		$plans = array_column($this->live('fee_plan'), 'data', 'uuid');
		$fees = [];
		foreach ($this->live('member_fee') as $f) {
			if ($f['data']['player'] === $m['r']['uuid']) {
				$plan = $plans[$f['data']['plan']] ?? [];
				$open = $f['data']['state'] === 'open';
				$fees[] = ['id' => $f['uuid'], 'season' => $plan['season'] ?? '', 'name' => $plan['name'] ?? 'Lidgeld', 'amount' => $f['data']['amount_cents'], 'open' => $open, 'left' => $open ? max(0, $f['data']['amount_cents'] - (int)($f['data']['paid_cents'] ?? 0)) : 0,
					'due' => $plan['due_date'] ?? null, 'paid_on' => $f['data']['paid_on'] ?? null, 'reference' => $open ? $f['data']['reference'] ?? null : null];
			}
		}
		usort($fees, static fn (array $a, array $b) => $b['season'] <=> $a['season']);
		$consents = [];
		foreach (self::CONSENTS as $k => $text) {
			$consents[] = ['name' => $k, 'text' => $text, 'value' => $card[$k] ?? null];
		}
		return ['id' => $m['r']['uuid'], 'name' => self::name($m), 'first' => $d['first_name'], 'is' => $m['is'], 'minor' => self::minor($m), 'birth_date' => $d['birth_date'] ?? null, 'ranking' => $d['ranking'] ?? null,
			'number' => $d['member_number'] ?? null, 'membership' => $label($this->on('player'), 'membership', $d['membership'] ?? $d['member_status'] ?? null), 'card' => array_combine(self::CARD, array_map(static fn (string $k) => $card[$k] ?? null, self::CARD)),
			'email' => $m['own'], 'fees' => $fees, 'consents' => $consents, 'decides' => self::decides($m)];
	}

	/** Where a fee is paid to. */
	private function pay(): ?array {
		foreach ($this->live('fin_account') as $a) {
			if ($a['data']['journal'] === 'bank' && !empty($a['data']['iban'])) {
				return ['iban' => trim(chunk_split($a['data']['iban'], 4, ' '))];
			}
		}
		return null;
	}

	/** The next day of an activity, or null when it is over. */
	private static function next(array $a): ?string {
		$now = Books::today();
		$d = $a['starts_on'];
		$end = $a['ends_on'] ?? null;
		$step = (int)($a['every_weeks'] ?? 0) * 7;
		if ($step > 0) {
			if ($d < $now) {
				$from = new \DateTimeImmutable($d);
				$d = $from->modify('+' . (int)ceil($from->diff(new \DateTimeImmutable($now))->days / $step) * $step . ' days')->format('Y-m-d');
			}
			return $end === null || $d <= $end ? $d : null;
		}
		return $d >= $now || ($end !== null && $end >= $now) ? $d : null;
	}

	private function agenda(array $people): array {
		$open = array_column(array_column($this->live('activity_open'), 'data'), null, 'activity');
		$in = [];
		foreach ($this->live('activity_signup') as $s) {
			$in[$s['data']['activity']][$s['data']['player']] = $s['data'];
		}
		$out = [];
		foreach ($this->live('club_activity') as $r) {
			$a = $r['data'];
			$day = self::next($a);
			if ($day === null) {
				continue;
			}
			$one = ['id' => $r['uuid'], 'title' => $a['title'], 'day' => $day, 'until' => empty($a['every_weeks']) ? $a['ends_on'] ?? null : null, 'weeks' => $a['every_weeks'] ?? null, 'last' => $a['ends_on'] ?? null, 'start' => $a['start_time'] ?? null, 'end' => $a['end_time'] ?? null,
				'location' => $a['location'] ?? null, 'details' => $a['details'] ?? null, 'signup' => null];
			$o = $open[$r['uuid']] ?? null;
			if ($o !== null && empty($a['every_weeks'])) {
				$there = $in[$r['uuid']] ?? [];
				$taken = array_sum(array_column($there, 'people'));
				$mine = [];
				foreach ($people as $m) {
					$s = $there[$m['r']['uuid']] ?? null;
					$mine[] = ['player' => $m['r']['uuid'], 'first' => $m['r']['data']['first_name'], 'people' => $s['people'] ?? 0, 'answer' => $s['answer'] ?? null];
				}
				$one['signup'] = ['open' => self::takes($o, $a), 'until' => $o['until'] ?? null, 'left' => isset($o['places']) ? max(0, $o['places'] - $taken) : null, 'count' => $taken, 'most' => $o['most'] ?? 1, 'question' => $o['question'] ?? null, 'mine' => $mine];
			}
			$out[] = $one;
		}
		usort($out, static fn (array $a, array $b) => [$a['day'], $a['start'], $a['title']] <=> [$b['day'], $b['start'], $b['title']]);
		return $out;
	}

	private static function takes(array $o, array $a): bool {
		return !empty($o['open']) && ($o['until'] ?? $a['ends_on'] ?? $a['starts_on']) >= Books::today();
	}

	/** The events that look for helpers. Of the others only how many there are. */
	private function help(array $people): array {
		$ids = array_map(static fn (array $m) => $m['r']['uuid'], $people);
		$slots = array_column(array_map(static fn (array $r) => ['u' => $r['uuid'], 'd' => $r['data']], $this->live('volunteer_slot')), 'd', 'u');
		$tasks = array_column(array_map(static fn (array $r) => ['u' => $r['uuid'], 'd' => $r['data']], $this->live('volunteer_task')), 'd', 'u');
		$signups = $this->live('volunteer_signup');
		$called = array_column(array_column($this->live('help_call'), 'data'), 'event', 'event');
		$out = [];
		foreach ($this->live('volunteer_event') as $e) {
			$d = $e['data'];
			if (!empty($d['template']) || empty($d['registration_open']) && !isset($called[$e['uuid']]) || ($d['ends_on'] ?? $d['starts_on']) < Books::today()) {
				continue;
			}
			$rows = [];
			foreach (empty($d['registration_open']) ? [] : $this->live('volunteer_need') as $n) {
				$s = $slots[$n['data']['slot']] ?? null;
				$t = $tasks[$n['data']['task']] ?? null;
				if ($n['data']['event'] !== $e['uuid'] || $s === null || $t === null || $n['data']['needed'] < 1) {
					continue;
				}
				$there = array_filter($signups, static fn (array $x) => $x['data']['slot'] === $n['data']['slot'] && $x['data']['task'] === $n['data']['task']);
				$mine = array_values(array_filter(array_map(static fn (array $x) => $x['data']['player'] ?? null, $there), static fn (?string $p) => in_array($p, $ids, true)));
				$left = max(0, $n['data']['needed'] - count($there));
				$rows[] = ['id' => $n['uuid'], 'day' => $s['day'], 'start' => $s['starts_at'], 'end' => $s['ends_at'], 'task' => $t['name'], 'left' => $left, 'open' => $left > 0 || !empty($d['allow_when_full']), 'mine' => $mine];
			}
			usort($rows, static fn (array $a, array $b) => [$a['day'], $a['start'], $a['task']] <=> [$b['day'], $b['start'], $b['task']]);
			$out[] = ['id' => $e['uuid'], 'title' => $d['title'], 'day' => $d['starts_on'], 'until' => $d['ends_on'] ?? null, 'details' => $d['details'] ?? null, 'rows' => $rows];
		}
		usort($out, static fn (array $a, array $b) => $a['day'] <=> $b['day']);
		return $out;
	}

	// --- to change -----------------------------------------------------------------------------
	/** @throws \InvalidArgumentException with a text for the user */
	public function one(array $people, string $player): array {
		foreach ($people as $m) {
			if ($m['r']['uuid'] === $player) {
				return $m;
			}
		}
		throw new \InvalidArgumentException('Dit lid hoort niet bij jouw toegang.');
	}

	public function actor(array $m): string {
		return mb_substr($m['is'] === 'parent' ? 'Ouder van ' . self::name($m) : self::name($m), 0, 80);
	}

	private function change(array $people, string $player, array $values): void {
		$m = $this->one($people, $player);
		$p = $this->on('member_card') ?? throw new \InvalidArgumentException('Dit kan nu niet.');
		$values = Fields::clean($p['fields'], $values);
		$who = $this->actor($m);
		for ($try = 0; $try < 5; $try++) {
			$id = Fields::keyId(['player'], ['player' => $player]);
			$r = $this->store->record('member_card', $id);
			$old = $r['data'] ?? null;
			$data = Fields::pick($p['fields'], array_merge($old ?? ['player' => $player], $values));
			$changes = Fields::changes($p['fields'], $old, $data);
			if ($changes === []) {
				return;
			}
			$now = Store::now();
			if ($r === null) {
				$this->store->addRecord(['part' => 'member_card', 'uuid' => $id, 'data' => $data, 'changed_at' => $now, 'changed_by' => $who]);
			} elseif (!$this->store->setRecord($r, ['data' => $data, 'deleted_at' => null, 'changed_at' => $now, 'changed_by' => $who])) {
				continue;
			}
			$this->store->log('cloud', $who, 'changed', 'member_card', $id, self::name($m), array_diff_key($changes, ['player' => 1]));
			return;
		}
		throw new \InvalidArgumentException('Iemand anders wijzigt dit nu ook. Probeer opnieuw.');
	}

	public function card(array $people, string $player, array $values): void {
		$this->change($people, $player, array_filter(array_intersect_key($values, array_flip(self::CARD)), 'is_string'));
	}

	public function consent(array $people, string $player, string $name, string $value): void {
		if (!self::decides($this->one($people, $player))) {
			throw new \InvalidArgumentException('Voor een minderjarig lid kiest een ouder of voogd.');
		}
		if (!isset(self::CONSENTS[$name]) || !in_array($value, ['yes', 'no'], true)) {
			throw new \InvalidArgumentException('Kies ja of nee.');
		}
		$this->change($people, $player, [$name => $value]);
	}

	/** Signs a member up for an activity with so many people, or off with 0. */
	public function activity(array $people, string $activity, string $player, int $number, string $answer): void {
		$m = $this->one($people, $player);
		$who = $this->actor($m);
		$this->alone('activity_open', Fields::keyId(['activity'], ['activity' => $activity]), function (?array $o) use ($activity, $player, $number, $answer, $m, $who): void {
			$a = $this->on('club_activity') === null ? null : $this->store->record('club_activity', $activity);
			$p = $this->store->part('activity_signup');
			if ($o === null || $a === null || $a['deleted_at'] !== null || $p === null || !empty($a['data']['every_weeks']) || !self::takes($o['data'], $a['data'])) {
				throw new \InvalidArgumentException('Inschrijven kan niet meer.');
			}
			$id = Fields::keyId(['activity', 'player'], ['activity' => $activity, 'player' => $player]);
			$r = $this->store->record('activity_signup', $id);
			if ($number < 1) {
				if ($r !== null) {
					$this->store->forget($r);
				}
				return;
			}
			if ($number > ($o['data']['most'] ?? 1)) {
				throw new \InvalidArgumentException('Je kunt hoogstens ' . ($o['data']['most'] ?? 1) . ' inschrijven.');
			}
			$taken = 0;
			foreach ($this->live('activity_signup') as $s) {
				$taken += $s['data']['activity'] === $activity && $s['uuid'] !== $id ? $s['data']['people'] : 0;
			}
			if (isset($o['data']['places']) && $taken + $number > $o['data']['places']) {
				$left = max(0, $o['data']['places'] - $taken);
				throw new \InvalidArgumentException($left === 0 ? 'Er zijn geen plaatsen meer.' : 'Er ' . ($left === 1 ? 'is nog 1 plaats' : 'zijn nog ' . $left . ' plaatsen') . '.');
			}
			$data = Fields::pick($p['fields'], Fields::clean($p['fields'], ['activity' => $activity, 'player' => $player, 'name' => self::name($m), 'people' => $number, 'answer' => $answer]));
			$set = ['data' => $data, 'changed_at' => Store::now(), 'changed_by' => $who];
			$r === null ? $this->store->addRecord(['part' => 'activity_signup', 'uuid' => $id] + $set) : $this->store->setRecord($r, $set);
		});
	}

	public function training(array $people, string $training, string $player, bool $coming, string $reason): void {
		$this->sport->reply($training, $player, $coming, $reason, $this->actor($this->one($people, $player)));
	}

	public function available(array $people, string $match, string $player, string $reply, string $note): void {
		$this->sport->available($match, $player, $reply, $note, $this->actor($this->one($people, $player)));
	}

	/** One match with its games. Who plays and what they answered only for the players of that team. */
	public function match(array $people, string $id): array {
		$m = $this->sport->on('ic_team') ? $this->sport->match($id) : throw new \InvalidArgumentException('Dit kan nu niet.');
		$ids = self::ids($people);
		$all = $this->sport->lineup($m);
		$inside = array_filter($all, static fn (array $p) => in_array($p['id'], $ids, true)) !== [];
		$who = array_map(static fn (array $p) => ['name' => $p['name'], 'ranking' => $p['ranking'], 'picked' => $p['picked'], 'reply' => $p['reply'], 'answer' => $p['answer']], $inside ? $all : []);
		return ['rides' => $inside && empty($m['data']['home']) && $m['data']['date'] >= Books::today() && $m['data']['score_home'] === null ? $this->lineup->rides($id) : null, 'lines' => json_decode((string)($m['data']['lines'] ?? 'null'), true), 'who' => $who];
	}

	public function today(array $people): array {
		$ids = self::ids($people);
		return ['matches' => $this->sport->on('ic_team') ? $this->sport->today(fn (array $m) => $this->sport->counts($m, $ids)) : []];
	}

	public function count(array $people, string $match, int $number, ?string $was, ?string $points, string $ours, string $theirs, int $best): void {
		if (!$this->sport->on('ic_team') || !$this->sport->counts($this->sport->match($match), self::ids($people))) {
			throw new \InvalidArgumentException('Alleen wie meespeelt, kan deze wedstrijd tellen.');
		}
		$this->sport->count($match, $number, $was, $points, $ours, $theirs, $best, $this->actor($people[0]));
	}

	public static function ids(array $people): array {
		return array_map(static fn (array $m) => $m['r']['uuid'], $people);
	}

	/** Signs a member up as a helper, or off again. */
	public function helper(array $people, string $need, string $player, bool $on): void {
		$m = $this->one($people, $player);
		if (!$this->store->alone()) {
			throw new \InvalidArgumentException('Helpers schrijven zich nu nog in via de Tafeltennis App.');
		}
		$who = $this->actor($m);
		$this->alone('volunteer_need', $need, function (?array $n) use ($player, $on, $m, $who): void {
			$e = $n === null || $n['deleted_at'] !== null || $this->on('volunteer_event') === null ? null : $this->store->record('volunteer_event', $n['data']['event']);
			$slot = $e === null ? null : $this->store->record('volunteer_slot', $n['data']['slot']);
			if ($e === null || $slot === null || $e['deleted_at'] !== null || !empty($e['data']['template']) || empty($e['data']['registration_open']) || $slot['data']['day'] < Books::today()) {
				throw new \InvalidArgumentException('Inschrijven als helper kan niet meer. Vraag het aan het bestuur.');
			}
			$there = array_filter($this->live('volunteer_signup'), static fn (array $s) => $s['data']['slot'] === $n['data']['slot'] && $s['data']['task'] === $n['data']['task']);
			$mine = array_values(array_filter($there, static fn (array $s) => ($s['data']['player'] ?? null) === $player))[0] ?? null;
			if (!$on) {
				if ($mine !== null) {
					$this->store->forget($mine);
				}
				return;
			}
			if ($mine !== null) {
				return;
			}
			if (count($there) >= $n['data']['needed'] && empty($e['data']['allow_when_full'])) {
				throw new \InvalidArgumentException('Deze taak is intussen volzet.');
			}
			foreach ($this->live('volunteer_signup') as $s) {
				$other = ($s['data']['player'] ?? null) === $player ? $this->store->record('volunteer_slot', $s['data']['slot']) : null;
				if ($other !== null && $other['data']['day'] === $slot['data']['day'] && $other['data']['starts_at'] < $slot['data']['ends_at'] && $slot['data']['starts_at'] < $other['data']['ends_at']) {
					throw new \InvalidArgumentException($m['r']['data']['first_name'] . ' helpt op dat moment al ergens anders.');
				}
			}
			$p = $this->store->part('volunteer_signup');
			$data = Fields::pick($p['fields'], ['event' => $n['data']['event'], 'slot' => $n['data']['slot'], 'task' => $n['data']['task'], 'name' => self::name($m), 'guest' => false, 'player' => $player]);
			$b = random_bytes(16);
			$b[6] = chr(ord($b[6]) & 0x0f | 0x40);
			$b[8] = chr(ord($b[8]) & 0x3f | 0x80);
			$this->store->addRecord(['part' => 'volunteer_signup', 'uuid' => vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($b), 4)), 'data' => $data, 'changed_at' => Store::now(), 'changed_by' => $who]);
		});
	}

	/** One at a time for the same record, so that the last place is given once. */
	private function alone(string $part, string $id, callable $f): void {
		for ($try = 0; $try < 8; $try++) {
			$ok = $this->store->atomic(function () use ($part, $id, $f): bool {
				$r = $this->store->record($part, $id);
				if ($r !== null && !$this->store->setRecord($r, ['changed_at' => $r['changed_at']])) {
					return false;
				}
				$f($r);
				return true;
			});
			if ($ok) {
				return;
			}
			usleep(50000);
		}
		throw new \InvalidArgumentException('Het is nu druk. Probeer opnieuw.');
	}
}
