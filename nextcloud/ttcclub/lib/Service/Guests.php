<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

/** Helping at an event without being a member, for who has the link. See Mine::helper for members. */
class Guests {
	public function __construct(private Kit $kit, private Store $store) {
	}

	/** @return array{0: array, 1: array} what was opened, and the event */
	private function form(string $token): array {
		foreach (strlen($token) < 16 || !$this->store->alone() ? [] : $this->kit->live('guest_open') as $r) {
			if (hash_equals((string)$r['data']['token'], $token)) {
				$e = $this->store->record('volunteer_event', $r['data']['event']);
				if ($e !== null && $e['deleted_at'] === null && empty($e['data']['template']) && $this->kit->on('volunteer_event')) {
					return [$r, $e];
				}
			}
		}
		throw new \InvalidArgumentException('Dit formulier bestaat niet (meer).');
	}

	private static function open(array $o, array $e): bool {
		return !empty($o['data']['open']) && ($e['data']['ends_on'] ?? $e['data']['starts_on']) >= Books::today();
	}

	/** @return array<string, array> the tasks with how many are still needed; no names */
	private function rows(string $event): array {
		$slots = $this->kit->byId('volunteer_slot');
		$tasks = $this->kit->byId('volunteer_task');
		$count = [];
		foreach ($this->kit->live('volunteer_signup') as $s) {
			$at = $s['data']['slot'] . $s['data']['task'];
			$count[$at] = ($count[$at] ?? 0) + 1;
		}
		$out = [];
		foreach ($this->kit->live('volunteer_need') as $n) {
			$s = $slots[$n['data']['slot']]['data'] ?? null;
			$t = $tasks[$n['data']['task']]['data'] ?? null;
			if ($n['data']['event'] === $event && $s !== null && $t !== null && $n['data']['needed'] > 0 && $s['day'] >= Books::today()) {
				$out[$n['uuid']] = ['id' => $n['uuid'], 'day' => $s['day'], 'start' => $s['starts_at'], 'end' => $s['ends_at'], 'task' => $t['name'], 'left' => max(0, $n['data']['needed'] - ($count[$n['data']['slot'] . $n['data']['task']] ?? 0))];
			}
		}
		uasort($out, static fn (array $a, array $b) => [$a['day'], $a['start'], $a['task']] <=> [$b['day'], $b['start'], $b['task']]);
		return $out;
	}

	public function look(string $token): array {
		[$o, $e] = $this->form($token);
		$open = self::open($o, $e);
		return ['open' => $open, 'title' => $e['data']['title'], 'day' => $e['data']['starts_on'], 'until' => $e['data']['ends_on'] ?? null, 'info' => $o['data']['info'] ?? null, 'rows' => $open ? array_values(array_filter($this->rows($e['uuid']), static fn (array $r) => $r['left'] > 0)) : []];
	}

	/** @param array<string, mixed> $v key, name, phone, email, needs (list of tasks) */
	public function take(string $token, array $v): array {
		[$o, $e] = $this->form($token);
		if (!self::open($o, $e)) {
			throw new \InvalidArgumentException('Inschrijven kan niet meer. Neem contact op met de club.');
		}
		$get = static fn (string $k): string => is_string($v[$k] ?? null) ? trim($v[$k]) : '';
		$needs = array_values(array_unique(array_filter(is_array($v['needs'] ?? null) ? $v['needs'] : [], 'is_string')));
		if ($get('website') !== '') {
			return ['list' => []];
		}
		if ($needs === [] || count($needs) > 20) {
			throw new \InvalidArgumentException('Kies minstens één taak.');
		}
		$data = Fields::clean([['name' => 'name', 'type' => 'text', 'label' => 'je naam', 'max' => 120, 'required' => true], ['name' => 'phone', 'type' => 'text', 'label' => 'je telefoonnummer', 'max' => 40, 'format' => 'tel', 'required' => true], ['name' => 'email', 'type' => 'text', 'label' => 'Je e-mailadres', 'max' => 200, 'format' => 'email']],
			['name' => $get('name'), 'phone' => $get('phone'), 'email' => $get('email')]);
		if (count(array_filter($this->kit->live('guest_help'), static fn (array $r) => $r['data']['event'] === $e['uuid'])) > 500) {
			throw new \InvalidArgumentException('Er zijn te veel inschrijvingen. Neem contact op met de club.');
		}
		$done = [];
		// All tasks or none: one turn for the whole event.
		$this->kit->turn('volunteer_event', $e['uuid'], 'Dit evenement is er niet meer.', function () use ($needs, $e, $data, &$done): void {
			$done = [];
			$rows = $this->rows($e['uuid']);
			$known = $this->kit->byId('volunteer_need');
			foreach ($needs as $n) {
				$r = $rows[$n] ?? throw new \InvalidArgumentException('Deze taak is er niet meer. Laad de pagina opnieuw.');
				if ($r['left'] < 1) {
					throw new \InvalidArgumentException("“{$r['task']}” is intussen volzet. Kies een andere taak.");
				}
				foreach ($done as $d) {
					if ($d['day'] === $r['day'] && $d['start'] < $r['end'] && $r['start'] < $d['end']) {
						throw new \InvalidArgumentException("“{$d['task']}” en “{$r['task']}” vallen op hetzelfde moment. Kies er één.");
					}
				}
				$id = Kit::uuid();
				$at = $known[$n]['data'];
				if (!$this->store->setRecord($known[$n], ['changed_at' => $known[$n]['changed_at']])) { // a member takes the same place now
					throw new \InvalidArgumentException('Iemand anders schrijft zich nu ook in. Probeer opnieuw.');
				}
				$this->kit->write('volunteer_signup', $id, static fn () => ['event' => $e['uuid'], 'slot' => $at['slot'], 'task' => $at['task'], 'name' => $data['name'], 'guest' => true, 'player' => null], $data['name']);
				$this->kit->write('guest_help', Fields::keyId(['signup'], ['signup' => $id]), static fn () => ['event' => $e['uuid'], 'signup' => $id] + $data, $data['name']);
				$done[] = ['id' => $id] + $r;
			}
		});
		$this->kit->ring(array_keys($this->kit->staff('volunteer_event')), 'Nieuwe helper: ' . $data['name'], $e['data']['title'] . ': ' . implode(', ', array_column($done, 'task')), 'volunteer_event/' . $e['uuid'], 'guest-' . substr($done[0]['id'], 0, 8));
		return ['list' => array_map(static fn (array $d) => array_diff_key($d, ['left' => 1]), $done)];
	}

	/** Who signed up takes it back; only their own phone knows the id. */
	public function off(string $token, string $id): void {
		[$o, $e] = $this->form($token);
		$r = preg_match('/^[0-9a-f-]{36}$/D', $id) ? $this->store->record('guest_help', Fields::keyId(['signup'], ['signup' => $id])) : null;
		$s = $r === null || $r['data']['event'] !== $e['uuid'] ? null : $this->store->record('volunteer_signup', $id);
		$r !== null && $s !== null && $this->store->forget($r);
		$s !== null && $this->store->forget($s);
	}

	/** Three months after the event nobody has to be reached any more, and what belongs to a helper who was taken off goes at once. */
	public function purge(): void {
		$old = (new \DateTimeImmutable(Books::today()))->modify('-3 months')->format('Y-m-d');
		foreach ($this->store->part('guest_help') === null ? [] : $this->store->records('guest_help') as $r) {
			$e = $this->store->record('volunteer_event', $r['data']['event'])['data'] ?? null;
			if ($e === null || ($e['ends_on'] ?? $e['starts_on']) < $old || $this->store->record('volunteer_signup', $r['data']['signup']) === null) {
				$this->store->forget($r);
			}
		}
	}
}
