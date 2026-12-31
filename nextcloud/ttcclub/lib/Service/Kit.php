<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

use OCP\IGroupManager;

/** Small things that the services for members and boards share. */
class Kit {
	public function __construct(private Store $store, private Door $door, private Notes $notes, private IGroupManager $groups) {
	}

	public function on(string $part): bool {
		return !empty($this->store->part($part)['enabled']);
	}

	public function part(string $part): ?array {
		return $this->store->part($part);
	}

	/** @return list<array> the records of a part that is on */
	public function live(string $part): array {
		return !$this->on($part) ? [] : array_values(array_filter($this->store->records($part), static fn (array $r) => $r['deleted_at'] === null));
	}

	/** @return array<string, array> the same, by id */
	public function byId(string $part): array {
		return array_column($this->live($part), null, 'uuid');
	}

	public function there(string $part, string $id, string $gone): array {
		$r = $this->on($part) && preg_match('/^[0-9a-f-]{36}$/', $id) ? $this->store->record($part, $id) : null;
		return $r !== null && $r['deleted_at'] === null ? $r : throw new \InvalidArgumentException($gone);
	}

	public static function uuid(): string {
		$b = random_bytes(16);
		$b[6] = chr(ord($b[6]) & 0x0f | 0x40);
		$b[8] = chr(ord($b[8]) & 0x3f | 0x80);
		return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($b), 4));
	}

	/**
	 * Writes one record, also fields that no form may write. $f gets the data as they are now (null: not there yet) and gives what
	 * changes, or null to leave it; it may refuse. Tried again when someone else wrote meanwhile.
	 */
	public function write(string $part, string $id, callable $f, string $who, bool $send = false): void {
		$p = $this->store->part($part);
		if (empty($p['enabled'])) {
			throw new \InvalidArgumentException('Dit onderdeel staat uit.');
		}
		for ($try = 0; $try < 6; $try++) {
			$r = $this->store->record($part, $id);
			$set = $f($r === null || $r['deleted_at'] !== null ? null : $r['data']);
			if ($set === null) {
				return;
			}
			$start = array_column(array_filter($p['fields'], static fn (array $x) => isset($x['default'])), 'default', 'name');
			$values = ['data' => Fields::pick($p['fields'], array_merge($start, $r['data'] ?? [], $set)), 'dirty' => (int)$send, 'changed_at' => Store::now(), 'changed_by' => $who];
			if ($r !== null) {
				if ($this->store->setRecord($r, $values + ['deleted_at' => null])) {
					return;
				}
				continue;
			}
			try {
				$this->store->addRecord(['part' => $part, 'uuid' => $id] + $values + ['times' => array_fill_keys(array_keys($values['data']), Store::now())]);
				return;
			} catch (\OCP\DB\Exception $e) {
				if ($e->getReason() !== \OCP\DB\Exception::REASON_UNIQUE_CONSTRAINT_VIOLATION) {
					throw $e;
				}
			}
		}
		throw new \InvalidArgumentException('Iemand anders wijzigt dit nu ook. Probeer opnieuw.');
	}

	/** One at a time for the same record: the last place goes to one person only. $f gets the data and may refuse. */
	public function turn(string $part, string $id, string $gone, callable $f): void {
		for ($try = 0; $try < 8; $try++) {
			$r = $this->there($part, $id, $gone);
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
			usleep(50000);
		}
		throw new \InvalidArgumentException('Het is nu druk. Probeer opnieuw.');
	}

	/** @var array<string, string> */
	private array $names = [];

	/** The name of a member. */
	public function name(string $player): string {
		$d = ($this->names[$player] ?? null) === null ? $this->store->record('player', $player)['data'] ?? null : null;
		return $this->names[$player] ??= $d === null ? 'Vroeger lid' : $d['first_name'] . ' ' . $d['last_name'];
	}

	/** Text that someone typed: no spaces around it, and not too long. */
	public static function text(string $v, int $max, string $label, bool $needed = false): ?string {
		$v = trim($v);
		if ($v === '') {
			return $needed ? throw new \InvalidArgumentException("Vul $label in.") : null;
		}
		return mb_strlen($v) <= $max ? $v : throw new \InvalidArgumentException(ucfirst($label) . ' is te lang.');
	}

	public static function day(string $d, bool $year = false): string {
		$t = new \DateTimeImmutable($d);
		return ['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag'][(int)$t->format('w')] . ' ' . $t->format('j') . ' '
			. ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'][(int)$t->format('n') - 1] . ($year ? ' ' . $t->format('Y') : '');
	}

	/** To these members on their phone, and of a child also to the parents. @param list<string> $players */
	public function tell(array $players, string $title, string $text, string $at, string $tag): void {
		$who = [];
		foreach ($players === [] ? [] : $this->door->members() as $m) {
			if (in_array($m['r']['uuid'], $players, true)) {
				$who = [...$who, ...Door::ways($m, Mine::minor($m))];
			}
		}
		$this->notes->tell($who, $title, $text, $at, $tag);
	}

	/** To one who signed in, as in Door. */
	public function told(string $who, string $title, string $text, string $at, string $tag): void {
		$this->notes->tell([$who], $title, $text, $at, $tag);
	}

	/** Who works with a part in Nextcloud, by the groups that have it; when no group has it, the administrators. @return array<string, string> uid => name */
	public function staff(string $part, bool $write = true): array {
		$p = $this->store->part($part);
		$out = [];
		$add = function (string $group) use (&$out): void {
			foreach ($this->groups->get($group)?->getUsers() ?? [] as $u) {
				if ($u->isEnabled()) {
					$out[$u->getUID()] = $u->getDisplayName();
				}
			}
		};
		foreach ($p['access'] ?? [] as $group => $level) {
			if (!$write || $level === 'write') {
				$add((string)$group);
			}
		}
		if ($out === []) {
			$add('admin');
		}
		natcasesort($out);
		return $out;
	}

	/** In the bell of Nextcloud. @param list<string> $uids */
	public function ring(array $uids, string $title, string $text, string $hash, string $object): void {
		$this->notes->account($uids, 'plain', ['title' => mb_substr($title, 0, 200), 'text' => mb_substr($text, 0, 400)], $hash, $object);
	}
}
