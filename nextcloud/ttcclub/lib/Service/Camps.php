<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

/** Camps: signing up with a price, a number of places and a waiting list. When a place comes free, the first in line gets it at once. */
class Camps {
	public function __construct(private Kit $kit, private Store $store, private Dues $dues) {
	}

	/** @return list<array> who is in (or in line), first come first */
	private function people(string $camp): array {
		$list = array_values(array_filter($this->kit->live('camp_in'), static fn (array $r) => $r['data']['camp'] === $camp && $r['data']['status'] !== 'out'));
		usort($list, static fn (array $a, array $b) => [$a['data']['since'], $a['uuid']] <=> [$b['data']['since'], $b['uuid']]);
		return $list;
	}

	private static function open(array $d): bool {
		return !empty($d['open']) && ($d['deadline'] ?? $d['from_on']) >= Books::today();
	}

	/** @param list<string> $ids */
	public function mine(array $ids): array {
		$out = [];
		foreach ($this->kit->live('camp') as $r) {
			$d = $r['data'];
			$people = $this->people($r['uuid']);
			$mine = array_values(array_filter($people, static fn (array $x) => in_array($x['data']['player'] ?? null, $ids, true)));
			if ($d['until_on'] < Books::today() && array_filter($mine, static fn (array $x) => Dues::open($x['data'])) === [] || (!self::open($d) && $mine === [])) {
				continue;
			}
			$in = count(array_filter($people, static fn (array $x) => $x['data']['status'] === 'in'));
			$wait = array_values(array_filter($people, static fn (array $x) => $x['data']['status'] === 'wait'));
			$out[] = ['id' => $r['uuid'], 'open' => self::open($d), 'left' => empty($d['most']) ? null : ($wait === [] ? max(0, $d['most'] - $in) : 0), 'iban' => $this->dues->iban()]
				+ array_intersect_key($d, array_flip(['name', 'from_on', 'until_on', 'start_time', 'end_time', 'location', 'info', 'price_cents', 'deadline', 'ask']))
				+ ['mine' => array_map(static fn (array $x) => ['player' => $x['data']['player'], 'status' => $x['data']['status'], 'turn' => (int)array_search($x, $wait, true) + 1, 'answer' => $x['data']['answer'] ?? null, 'cents' => $x['data']['total_cents'], 'due' => Dues::open($x['data']), 'paid_on' => $x['data']['paid_on'] ?? null, 'reference' => $x['data']['reference']], $mine)];
		}
		usort($out, static fn (array $a, array $b) => $a['from_on'] <=> $b['from_on']);
		return $out;
	}

	/** @param ?array $member record of the member; else someone that the board adds */
	public function enter(string $camp, ?array $member, string $name, string $answer, string $who, string $by, bool $board = false): void {
		$answer = Kit::text($answer, 300, 'je antwoord');
		$name = $member === null ? Kit::text($name, 200, 'de naam', true) : $member['data']['first_name'] . ' ' . $member['data']['last_name'];
		$id = $member === null ? Kit::uuid() : Fields::keyId(['camp', 'player'], ['camp' => $camp, 'player' => $member['uuid']]);
		$reference = $this->dues->reference();
		$this->turn($camp, function (array $d) use ($camp, $id, $member, $name, $answer, $reference, $who, $by, $board): void {
			if (!$board && !self::open($d)) {
				throw new \InvalidArgumentException('Inschrijven kan niet meer.');
			}
			$people = array_filter($this->people($camp), static fn (array $r) => $r['uuid'] !== $id);
			$full = !empty($d['most']) && count($people) >= $d['most'];
			$this->kit->write('camp_in', $id, static fn (?array $now) => $now !== null && $now['status'] !== 'out' ? ['answer' => $answer] : ['camp' => $camp, 'player' => $member['uuid'] ?? null, 'name' => $name, 'answer' => $answer, 'status' => $full ? 'wait' : 'in', 'since' => sprintf('%015d', Store::now()),
				'total_cents' => $d['price_cents'], 'reference' => $now['reference'] ?? $reference, 'paid_on' => null, 'entry' => null, 'who' => $who ?: null], $by);
		}, $by);
	}

	/** One at a time for each camp: the last place goes to one person only. $f gets the camp and may refuse. */
	private function turn(string $camp, callable $f, string $by): void {
		for ($try = 0; $try < 6; $try++) {
			$r = $this->kit->there('camp', $camp, 'Deze stage bestaat niet meer.');
			$done = $this->store->atomic(function () use ($r, $f): bool {
				if (!$this->store->setRecord($r, ['data' => $r['data']])) { // whoever comes second reads again
					return false;
				}
				$f($r['data']);
				return true;
			});
			if ($done) {
				return;
			}
		}
		throw new \InvalidArgumentException('Iemand anders schrijft zich nu ook in. Probeer opnieuw.');
	}

	/** @param ?list<string> $only the members of who asks this; null = the board */
	public function leave(string $id, ?array $only, string $by): void {
		$x = $this->kit->there('camp_in', $id, 'Deze inschrijving is er niet meer.')['data'];
		if ($only !== null && !in_array($x['player'] ?? null, $only, true)) {
			throw new \InvalidArgumentException('Deze inschrijving is er niet meer.');
		}
		$up = [];
		$title = '';
		$this->turn($x['camp'], function (array $d) use ($x, $id, $only, $by, &$up, &$title): void {
			$title = $d['name'];
			if ($only !== null && !self::open($d)) {
				throw new \InvalidArgumentException('Uitschrijven kan niet meer. Spreek het bestuur aan.');
			}
			$this->kit->write('camp_in', $id, static function (?array $now) use ($only): array {
				if ($now === null || $now['status'] === 'out') {
					throw new \InvalidArgumentException('Deze inschrijving is er niet meer.');
				}
				if (!empty($now['paid_on'])) {
					throw new \InvalidArgumentException($only === null ? 'Dit is al betaald. Zet het eerst terug op niet betaald.' : 'De stage is al betaald. Spreek het bestuur aan.');
				}
				return ['status' => 'out'];
			}, $by);
			$up = $this->next($x['camp'], $d, $by);
		}, $by);
		$this->tellNext($up, $title);
	}

	/** Free places go to who waits longest. @return list<string> the members who are in now */
	private function next(string $camp, array $d, string $by): array {
		$people = $this->people($camp);
		$in = count(array_filter($people, static fn (array $r) => $r['data']['status'] === 'in'));
		$up = [];
		foreach ($people as $r) {
			if ($r['data']['status'] === 'wait' && (empty($d['most']) || $in < $d['most'])) {
				$this->kit->write('camp_in', $r['uuid'], static fn () => ['status' => 'in'], $by);
				$in++;
				$up[] = $r['data']['player'] ?? null;
			}
		}
		return array_values(array_filter($up));
	}

	private function tellNext(array $players, string $title): void {
		foreach ($players as $p) {
			$this->kit->tell([$p], $title, 'Er is een plaats vrij. ' . $this->kit->name($p) . ' is nu ingeschreven.', 'page=club', 'camp');
		}
	}

	/** After the board changed the number of places. */
	public function after(string $camp, string $by): void {
		$up = [];
		$title = '';
		$this->turn($camp, function (array $d) use ($camp, $by, &$up, &$title): void {
			$title = $d['name'];
			$up = $this->next($camp, $d, $by);
		}, $by);
		$this->tellNext($up, $title);
	}

	public function pay(string $id, bool $paid, array $v, bool $book, string $by): void {
		$x = $this->kit->there('camp_in', $id, 'Deze inschrijving is er niet meer.')['data'];
		$this->dues->settle('camp_in', $id, $paid, $v, $book, $this->store->record('camp', $x['camp'])['data']['name'] ?? 'Stage', $by);
	}

	public function check(string $part, string $id, ?array $old, ?array $new): void {
		if ($part === 'camp_in' && $new === null && $old['status'] !== 'out') {
			throw new \InvalidArgumentException('Schrijf deze persoon eerst uit.');
		}
		if ($part === 'camp' && $new === null && $old['until_on'] >= Books::today() && array_filter($this->people($id), static fn (array $r) => !empty($r['data']['paid_on'])) !== []) {
			throw new \InvalidArgumentException('Voor deze stage is al betaald. Zet die betalingen eerst terug.');
		}
	}

	/** A year after the camp the names go. */
	public function purge(): void {
		$old = (new \DateTimeImmutable(Books::today()))->modify('-1 year')->format('Y-m-d');
		foreach ($this->store->part('camp_in') === null ? [] : $this->store->records('camp_in') as $r) {
			if (($this->store->record('camp', $r['data']['camp'])['data']['until_on'] ?? '0') < $old) {
				$this->store->forget($r);
			}
		}
	}
}
