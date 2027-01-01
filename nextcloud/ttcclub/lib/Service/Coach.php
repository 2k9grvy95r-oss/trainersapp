<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

/**
 * Trainers without an account of Nextcloud: someone from outside, or a member who trains. The board says who it is and which groups are
 * theirs. They see the names of the players in those groups and who was there, and nothing else of the club: every question here
 * starts from the groups of this one trainer.
 */
class Coach {
	private const BACK = 21;
	private const AHEAD = 28;

	public function __construct(private Kit $kit, private Store $store, private Door $door, private Sport $sport, private Join $join, private Away $away, private Drills $drills, private Rating $rating, private Advice $advice) {
	}

	/** @return array<string, array> the active groups of this trainer, by id */
	private function groups(string $account): array {
		$mine = [];
		foreach ($this->kit->live('account_group') as $r) {
			if ($r['data']['account'] === $account) {
				$mine[$r['data']['group']] = true;
			}
		}
		return array_filter(array_intersect_key($this->kit->byId('training_group'), $mine), static fn (array $g) => !empty($g['data']['active']));
	}

	/** @return array<string, list<string>> group => its players, active members only */
	private function players(array $groups): array {
		$active = array_filter($this->kit->byId('player'), static fn (array $r) => !empty($r['data']['active']));
		$out = array_fill_keys(array_keys($groups), []);
		foreach ($this->kit->live('training_member') as $r) {
			if (isset($out[$r['data']['group']], $active[$r['data']['player']])) {
				$out[$r['data']['group']][] = $r['data']['player'];
			}
		}
		return $out;
	}

	private static function shift(int $days): string {
		return (new \DateTimeImmutable(Books::today()))->modify(sprintf('%+d days', $days))->format('Y-m-d');
	}

	/** One training of an own group, not longer ago than what is shown. */
	private function training(string $account, string $id): array {
		$t = $this->kit->there('training', $id, 'Deze training bestaat niet meer.');
		if (!isset($this->groups($account)[$t['data']['group']]) || $t['data']['date'] < self::shift(-self::BACK) || $t['data']['date'] > self::shift(self::AHEAD)) {
			throw new \InvalidArgumentException('Deze training is niet van jouw groepen.');
		}
		return $t;
	}

	/** Who can be ticked off at a training: the players of the group, or with free play whoever said to come. */
	private function there(array $training, array $group, array $players, array $rows): array {
		return empty($group['data']['free']) ? $players : array_values(array_filter(array_keys($rows), static fn (string $p) => ($rows[$p]['reply'] ?? null) === 'yes' || isset($rows[$p]['status'])));
	}

	/** @return array<string, array<string, array>> training => player => what is known */
	private function rows(): array {
		$out = [];
		foreach ($this->kit->live('training_presence') as $r) {
			$out[$r['data']['training']][$r['data']['player']] = $r['data'];
		}
		return $out;
	}

	public function get(array $trainer): array {
		$groups = $this->groups($trainer['uuid']);
		$players = $this->players($groups);
		$rows = $this->rows();
		$trials = $this->join->trainers();
		$names = [];
		$list = [];
		foreach ($this->kit->live('training') as $r) {
			$t = $r['data'];
			if (!isset($groups[$t['group']]) || $t['date'] < self::shift(-self::BACK) || $t['date'] > self::shift(self::AHEAD)) {
				continue;
			}
			$known = $rows[$r['uuid']] ?? [];
			$who = [];
			foreach ($this->there($r, $groups[$t['group']], $players[$t['group']], $known) as $p) {
				$names[$p] ??= $this->kit->name($p);
				$d = $known[$p] ?? [];
				$gone = isset($d['reply']) || !empty($groups[$t['group']]['data']['free']) ? null : $this->away->on($p, $t['date'], 'training');
				$who[] = ['id' => $p, 'reply' => $d['reply'] ?? ($gone === null ? null : 'no'), 'reason' => $d['reason'] ?? $gone['note'] ?? null, 'status' => $d['status'] ?? null];
			}
			$list[] = ['id' => $r['uuid'], 'group' => $t['group'], 'day' => $t['date'], 'start' => $t['start_time'], 'end' => $t['end_time'] ?? null, 'location' => $t['location'] ?? null, 'cancelled' => !empty($t['cancelled']),
				'plan' => $t['plan'] ?? null, 'report' => $t['report'] ?? null, 'prepared' => (int)($t['prepared'] ?? 0), 'players' => $who, 'trials' => array_map(static fn (array $x) => ['id' => $x['id'], 'name' => $x['name'], 'came' => $x['came']], $trials[$r['uuid']] ?? [])];
		}
		usort($list, static fn (array $a, array $b) => [$a['day'], $a['start']] <=> [$b['day'], $b['start']]);
		foreach (array_merge([], ...array_values($players)) as $p) {
			$names[$p] ??= $this->kit->name($p);
		}
		return ['id' => $trainer['uuid'], 'name' => $trainer['data']['name'], 'today' => Books::today(), 'rates' => $this->rating->on(), 'names' => (object)$names, 'phones' => (object)(empty($trainer['data']['contact']) ? [] : $this->phones($players)), 'trainings' => $list,
			'groups' => array_map(static fn (string $id, array $g) => ['id' => $id, 'name' => $g['data']['name'], 'free' => !empty($g['data']['free']), 'players' => $players[$id]], array_keys($groups), array_values($groups))];
	}

	/** For when something happens at a training. Of a minor only the parents. @return array<string, list<array{string, string}>> */
	private function phones(array $players): array {
		$want = array_flip(array_merge([], ...array_values($players)));
		$parents = [];
		foreach ($this->kit->live('guardian') as $g) {
			$tel = $g['data']['mobile'] ?? $g['data']['phone'] ?? null;
			if ($tel !== null && isset($want[$g['data']['player']])) {
				$parents[$g['data']['player']][] = [trim(($g['data']['first_name'] ?? '') . ' ' . ($g['data']['last_name'] ?? '')) ?: 'Ouder', $tel];
			}
		}
		$out = [];
		foreach ($this->door->members() as $m) {
			$id = $m['r']['uuid'];
			$own = $m['card']['data']['mobile'] ?? $m['card']['data']['phone'] ?? null;
			if (isset($want[$id])) {
				$out[$id] = Mine::minor($m) ? $parents[$id] ?? [] : ($own === null ? [] : [['Eigen nummer', $own]]);
			}
		}
		return array_filter($out);
	}

	/** The preparation of a training of an own group, to give it. */
	public function program(array $trainer, string $training): array {
		$this->training($trainer['uuid'], $training);
		return ['blocks' => $this->drills->told($training)];
	}

	/** All there is to give the trainings of these weeks without internet: see js/keep.js. */
	public function pack(array $trainer): array {
		$groups = $this->groups($trainer['uuid']);
		$rates = $this->rating->on();
		$out = ['programs' => [], 'rates' => []];
		foreach ($this->kit->live('training') as $r) {
			$t = $r['data'];
			if (isset($groups[$t['group']]) && empty($t['cancelled']) && $t['date'] >= self::shift(-7) && $t['date'] <= self::shift(14) && count($out['programs']) < 40) {
				$out['programs'][$r['uuid']] = $this->drills->told($r['uuid']);
				$rates && $out['rates'][$r['uuid']] = $this->rating->get($r);
			}
		}
		return array_map(static fn (array $x) => (object)$x, $out);
	}

	/** Written by a trainer: a proposal they take over. */
	public function prepare(array $trainer, string $training, array $blocks, string $rev): array {
		$this->training($trainer['uuid'], $training);
		return $this->drills->save($training, $blocks, $rev, self::who($trainer)) + $this->program($trainer, $training);
	}

	public function rate(array $trainer, string $training, ?array $values): array {
		$t = $this->training($trainer['uuid'], $training);
		return $values === null ? $this->rating->get($t) : $this->rating->set($t, $values, self::who($trainer));
	}

	/** A training for these players. A trainer from outside does not see the assessments, so they are not used either. */
	public function propose(array $trainer, string $training, int $seed): array {
		return $this->advice->training($this->training($trainer['uuid'], $training), 'coach', true, $seed);
	}

	/** What a player of an own group can work on. */
	public function player(array $trainer, string $player): array {
		if (!in_array($player, array_merge([], ...array_values($this->players($this->groups($trainer['uuid'])))), true)) {
			throw new \InvalidArgumentException('Deze speler zit niet in jouw groepen.');
		}
		return $this->advice->player($player, 'coach');
	}

	/** @param array<string, ?string> $status player => present, late, excused, absent or nothing */
	public function presence(array $trainer, string $training, array $status): void {
		$t = $this->training($trainer['uuid'], $training);
		if ($t['data']['date'] > Books::today() || !empty($t['data']['cancelled'])) {
			throw new \InvalidArgumentException('Aanwezigheden vul je in vanaf de dag van de training.');
		}
		$group = $this->groups($trainer['uuid'])[$t['data']['group']];
		$may = array_flip($this->there($t, $group, $this->players([$t['data']['group'] => $group])[$t['data']['group']], $this->rows()[$training] ?? []));
		$this->sport->presence($training, array_intersect_key($status, $may), self::who($trainer));
	}

	/** What the players read beforehand, what the trainers read afterwards, and whether it goes on. */
	public function write(array $trainer, string $training, ?string $plan, ?string $report, ?bool $cancelled): void {
		$old = $this->training($trainer['uuid'], $training)['data'];
		$set = ($plan === null ? [] : ['plan' => Kit::text($plan, 4000, 'de tekst')]) + ($report === null ? [] : ['report' => Kit::text($report, 4000, 'het verslag')]);
		if ($cancelled !== null && $cancelled !== !empty($old['cancelled'])) {
			if ($old['date'] < Books::today()) {
				throw new \InvalidArgumentException('Deze training is al voorbij.');
			}
			$set['cancelled'] = $cancelled;
		}
		if ($set !== []) {
			$this->kit->write('training', $training, static fn (?array $now) => $now === null ? null : $set, self::who($trainer));
			$this->sport->after('training', $old, $set + $old);
			$this->store->log('cloud', self::who($trainer), 'changed', 'training', $training, $this->store->title($this->store->part('training'), $old), Fields::changes($this->store->part('training')['fields'], $old, $set + $old));
		}
	}

	public function came(array $trainer, string $training, string $id, ?bool $came): void {
		$this->training($trainer['uuid'], $training);
		if (!in_array($id, array_column($this->join->trainers()[$training] ?? [], 'id'), true)) {
			throw new \InvalidArgumentException('Deze persoon komt niet naar deze training.');
		}
		$this->join->came($id, $came, self::who($trainer));
	}

	private static function who(array $trainer): string {
		return mb_substr($trainer['data']['name'], 0, 70) . ' (trainer)';
	}

	// --- for the board ---------------------------------------------------------------------------
	/** The groups to choose from, and who is in. */
	public function choices(): array {
		$groups = array_filter($this->kit->live('training_group'), static fn (array $g) => !empty($g['data']['active']));
		$in = $this->door->inside();
		$members = array_column(array_column($this->door->members(), 'r'), null, 'uuid');
		$linked = [];
		foreach ($this->kit->live('account') as $a) {
			$m = $a['data']['member'] ?? null;
			$m !== null && isset($members[$m]) && $linked[$a['uuid']] = ['id' => $m, 'in' => isset($in[$m])];
		}
		return ['members' => (object)$linked, 'open' => $this->door->open(), 'groups' => array_values(array_map(static fn (array $g) => ['id' => $g['uuid'], 'name' => $g['data']['name']], $groups)), 'on' => $this->door->coaches(), 'door' => (object)$this->door->trainers()];
	}

	/** A member who also trains: a card with what the club knows, or the one that is there already. Gives its id. */
	public function add(string $member, string $who): string {
		$m = array_values(array_filter($this->door->members(), static fn (array $m) => $m['r']['uuid'] === $member))[0] ?? throw new \InvalidArgumentException('Dit lid bestaat niet meer.');
		$name = trim($m['r']['data']['first_name'] . ' ' . $m['r']['data']['last_name']);
		$id = null;
		foreach ($this->kit->live('account') as $a) {
			$has = $a['data']['member'] ?? null;
			if ($has === $member) {
				return $a['uuid'];
			}
			if ($has === null && mb_strtolower($a['data']['name']) === mb_strtolower($name) && in_array(Door::mail($a['data']['email'] ?? null) ?: '', ['', ...$m['own']], true)) {
				$id = $a['uuid'];
			}
		}
		$tel = $m['card']['data']['mobile'] ?? $m['card']['data']['phone'] ?? null;
		$this->kit->write('account', $id ??= Kit::uuid(), static fn (?array $now) => ['member' => $member] + ($now === null ? ['name' => mb_substr($name, 0, 120), 'email' => $m['own'][0] ?? null, 'phone' => $tel === null ? null : mb_substr($tel, 0, 40)] : []), $who);
		return $id;
	}

	/** The page of the member no longer shows the trainings. */
	public function unlink(string $id, string $who): void {
		$this->kit->write('account', $id, static fn (?array $now) => empty($now['member']) ? null : ['member' => null], $who);
	}

	/** Exactly these groups. @param list<string> $groups */
	public function set(string $id, array $groups, string $who): void {
		$this->kit->there('account', $id, 'Deze trainer bestaat niet meer.');
		foreach ($groups as $g) {
			$this->kit->there('training_group', is_string($g) ? $g : '', 'Deze groep bestaat niet meer.');
		}
		foreach ($this->kit->live('account_group') as $r) {
			if ($r['data']['account'] === $id && !in_array($r['data']['group'], $groups, true)) {
				$this->store->forget($r);
			}
		}
		foreach ($groups as $g) {
			$key = ['account' => $id, 'group' => $g];
			$this->kit->write('account_group', Fields::keyId(['account', 'group'], $key), static fn (?array $now) => $now === null ? $key : null, $who);
		}
	}
}
