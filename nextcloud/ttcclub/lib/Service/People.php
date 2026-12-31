<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

use OCP\DB\QueryBuilder\IQueryBuilder;
use OCP\IDBConnection;
use OCP\IGroup;
use OCP\IGroupManager;
use OCP\IUser;
use OCP\IUserManager;

/**
 * Everyone of the club in one list: members, parents, trainers, and who has an account of Nextcloud. A person can be linked to an
 * account, and a group of the club to a group of Nextcloud. Who is in a linked group, is always read from Nextcloud itself, so
 * there is one truth; only people without an account are kept here. What a group may do stays with the group of Nextcloud (see
 * Access). Only for administrators of Nextcloud, and the group of the administrators themselves is never shown or changed.
 */
class People {
	private const ADMIN = 'admin';
	private const ROLES = ['player' => 'Lid', 'guardian' => 'Ouder', 'account' => 'Trainer'];

	public function __construct(private IDBConnection $db, private Store $store, private Door $door, private IGroupManager $groups, private IUserManager $users) {
	}

	// --- the tables ----------------------------------------------------------------------------
	private function rows(string $table): array {
		$q = $this->db->getQueryBuilder();
		$res = $q->select('*')->from("ttcclub_$table")->orderBy('id')->executeQuery();
		$rows = $res->fetchAll();
		$res->closeCursor();
		return $rows;
	}

	private function insert(string $table, array $values): int {
		$q = $this->db->getQueryBuilder();
		$q->insert("ttcclub_$table");
		foreach ($values as $k => $v) {
			$q->setValue($k, $q->createNamedParameter($v, $v === null ? IQueryBuilder::PARAM_NULL : IQueryBuilder::PARAM_STR));
		}
		$q->executeStatement();
		return $q->getLastInsertId();
	}

	private function delete(string $table, array $where): void {
		$q = $this->db->getQueryBuilder();
		$q->delete("ttcclub_$table");
		foreach ($where as $k => $v) {
			$q->andWhere($q->expr()->eq($k, $q->createNamedParameter((string)$v)));
		}
		$q->executeStatement();
	}

	private function live(string $part): array {
		return empty($this->store->part($part)['enabled']) ? [] : array_filter($this->store->records($part), static fn (array $r) => $r['deleted_at'] === null);
	}

	/** who => account */
	private function links(): array {
		return array_column($this->rows('link'), 'uid', 'who');
	}

	// --- everyone ------------------------------------------------------------------------------
	private static function plain(string $name): string {
		return trim(preg_replace('/\s+/', ' ', mb_strtolower($name)));
	}

	/** One entry for every card, before those of one person are put together. */
	private function cards(): array {
		$out = [];
		$one = static function (string $kind, string $id, string $name, array $mails, ?string $of = null) use (&$out): void {
			$out["$kind:$id"] = ['key' => "$kind:$id", 'kind' => $kind, 'id' => $id, 'name' => trim($name), 'mails' => array_values(array_unique(array_filter(array_map(Door::mail(...), $mails)))), 'of' => $of];
		};
		$names = [];
		foreach ($this->door->members() as $m) {
			$names[$m['r']['uuid']] = $m['r']['data']['first_name'] . ' ' . $m['r']['data']['last_name'];
			$one('player', $m['r']['uuid'], $names[$m['r']['uuid']], $m['own']);
		}
		foreach ($this->live('guardian') as $g) {
			isset($names[$g['data']['player']]) && $one('guardian', $g['uuid'], ($g['data']['first_name'] ?? '') . ' ' . ($g['data']['last_name'] ?? ''), [$g['data']['email'] ?? null], $names[$g['data']['player']]);
		}
		foreach ($this->live('account') as $a) {
			$one('account', $a['uuid'], $a['data']['name'], [$a['data']['email'] ?? null]);
		}
		return $out;
	}

	/** Cards of one person: the same account, or the same name with the same address. @return array<string, array> by the first key */
	private function persons(): array {
		$links = $this->links();
		$out = $at = [];
		foreach ($this->cards() as $c) {
			$uid = $links[$c['key']] ?? null;
			$signs = array_map(static fn (string $m) => 'm:' . self::plain($c['name']) . '|' . $m, $c['mails']);
			$uid !== null && array_unshift($signs, 'u:' . $uid);
			$key = null;
			foreach ($signs as $s) {
				// Someone with another account is someone else, whatever the name says.
				if (isset($at[$s]) && ($uid === null || $out[$at[$s]]['uid'] === null || $out[$at[$s]]['uid'] === $uid)) {
					$key = $at[$s];
					break;
				}
			}
			$key ??= $c['key'];
			$out[$key] ??= ['id' => $key, 'name' => $c['name'], 'roles' => [], 'of' => [], 'mails' => [], 'keys' => [], 'uid' => null];
			$p = &$out[$key];
			$p['uid'] ??= $uid;
			$p['roles'] = array_values(array_unique([...$p['roles'], self::ROLES[$c['kind']]]));
			$c['of'] !== null && $p['of'][] = $c['of'];
			$p['mails'] = array_values(array_unique([...$p['mails'], ...$c['mails']]));
			$p['keys'][] = $c['key'];
			unset($p);
			foreach ($signs as $s) {
				$at[$s] ??= $key;
			}
		}
		foreach ($this->users->search('') as $u) {
			$key = $at['u:' . $u->getUID()] ?? null;
			if ($key === null) {
				$out['user:' . $u->getUID()] = ['id' => 'user:' . $u->getUID(), 'name' => $u->getDisplayName(), 'roles' => [], 'of' => [], 'mails' => [], 'keys' => [], 'uid' => $u->getUID()];
			}
		}
		return $out;
	}

	private function person(string $id): array {
		return $this->persons()[$id] ?? throw new \InvalidArgumentException('Deze persoon staat niet meer in de lijst.');
	}

	/** The groups of Nextcloud that may be used here. @return array<string, IGroup> */
	private function real(): array {
		$out = [];
		foreach ($this->groups->search('') as $g) {
			$g->getGID() !== self::ADMIN && $out[$g->getGID()] = $g;
		}
		return $out;
	}

	/** Groups by id: "c12" is one of the club, "g…" a group of Nextcloud that has nothing kept here yet. */
	private function circles(): array {
		$real = $this->real();
		$in = $out = [];
		foreach ($this->rows('in') as $r) {
			$in[(int)$r['circle']][] = $r['who'];
		}
		foreach ($this->rows('circle') as $c) {
			$g = $c['gid'] === null ? null : $real[$c['gid']] ?? null; // a group that Nextcloud no longer has: the club keeps its own
			$out['c' . $c['id']] = ['id' => 'c' . $c['id'], 'row' => (int)$c['id'], 'name' => $g?->getDisplayName() ?? $c['name'], 'gid' => $g?->getGID(), 'g' => $g, 'who' => $in[(int)$c['id']] ?? []];
			if ($g !== null) {
				unset($real[$g->getGID()]);
			}
		}
		foreach ($real as $gid => $g) {
			$out['g' . $gid] = ['id' => 'g' . $gid, 'row' => null, 'name' => $g->getDisplayName(), 'gid' => (string)$gid, 'g' => $g, 'who' => []];
		}
		return $out;
	}

	private function circle(string $id): array {
		return $this->circles()[$id] ?? throw new \InvalidArgumentException('Deze groep bestaat niet meer.');
	}

	public function get(): array {
		$persons = $this->persons();
		$trainers = $this->door->trainers();
		$doors = [];
		foreach ($this->door->everyone() as $d) {
			$doors[$d['who']] = $d;
		}
		$by = [];
		foreach ($persons as $id => $p) {
			foreach ($p['keys'] as $k) {
				$by[$k] = $id;
			}
			$p['uid'] !== null && $by['user:' . $p['uid']] = $id;
		}
		$groups = [];
		$in = [];
		foreach ($this->circles() as $c) {
			$ids = [];
			foreach ($c['g']?->getUsers() ?? [] as $u) {
				$ids[$by['user:' . $u->getUID()] ?? ''] = true;
			}
			foreach ($c['who'] as $w) {
				$ids[$by[$w] ?? ''] = true;
			}
			unset($ids['']);
			foreach ($ids as $id => $_) {
				$in[$id][] = $c['id'];
			}
			$rights = [];
			foreach ($c['gid'] === null ? [] : $this->store->parts() as $p) {
				$l = $p['access'][$c['gid']] ?? null;
				$p['enabled'] && $p['parent'] === null && $l !== null && $rights[$p['part']] = $l;
			}
			$groups[] = ['id' => $c['id'], 'name' => $c['name'], 'gid' => $c['gid'], 'fixed' => $c['g'] !== null && !($c['g']->canAddUser() && $c['g']->canRemoveUser()), 'people' => array_map('strval', array_keys($ids)), 'rights' => (object)$rights];
		}
		$free = $named = [];
		foreach ($persons as $p) {
			if ($p['keys'] === []) {
				$u = $this->users->get($p['uid']);
				$free[$p['uid']] = [self::plain($p['name']), Door::mail($u?->getEMailAddress())];
			}
		}
		$list = [];
		foreach ($persons as $id => $p) {
			$u = $p['uid'] === null ? null : $this->users->get($p['uid']);
			$hint = [];
			if ($p['uid'] === null) {
				foreach ($free as $uid => [$name, $mail]) {
					($name === self::plain($p['name']) || ($mail !== '' && in_array($mail, $p['mails'], true) && count(array_filter($persons, static fn (array $x) => in_array($mail, $x['mails'], true))) === 1)) && $hint[] = (string)$uid;
				}
			}
			$mine = array_values(array_filter(array_map(static fn (string $w) => $doors[$w] ?? null, [...$p['mails'], ...array_map(static fn (string $k) => substr($k, 7), array_filter($p['keys'], static fn (string $k) => str_starts_with($k, 'player:')))])));
			$account = array_values(array_filter($p['keys'], static fn (string $k) => str_starts_with($k, 'account:')));
			$t = $account === [] ? null : substr($account[0], 8);
			$list[] = ['id' => (string)$id, 'name' => $p['name'], 'roles' => $p['roles'], 'of' => array_values(array_unique($p['of'])), 'mail' => $p['mails'][0] ?? null, 'groups' => $in[$id] ?? [],
				'account' => $p['uid'] === null ? null : ['uid' => $p['uid'], 'name' => $u?->getDisplayName() ?? $p['uid'], 'on' => $u?->isEnabled() ?? false, 'gone' => $u === null, 'admin' => $u !== null && $this->groups->isAdmin($p['uid'])],
				'hint' => count($hint) === 1 ? $hint[0] : null,
				'door' => $mine === [] ? null : ['who' => $mine[0]['who'], 'devices' => array_sum(array_column($mine, 'devices')), 'code' => array_filter(array_column($mine, 'code_until')) !== []],
				'trainer' => $t === null ? null : ['id' => $t, 'devices' => $trainers[$t]['devices'] ?? 0, 'code' => ($trainers[$t]['code_until'] ?? null) !== null]];
		}
		usort($list, static fn (array $a, array $b) => strcoll(self::plain($a['name']), self::plain($b['name'])));
		usort($groups, static fn (array $a, array $b) => strcoll(self::plain($a['name']), self::plain($b['name'])));
		$users = array_map(static fn (IUser $u) => ['uid' => $u->getUID(), 'name' => $u->getDisplayName()], array_values($this->users->search('')));
		$parts = array_map(static fn (array $p) => ['part' => $p['part'], 'label' => $p['label'], 'strict' => !empty($p['rules']['strict'])], array_values(array_filter($this->store->parts(), static fn (array $p) => $p['enabled'] && $p['parent'] === null)));
		return ['people' => $list, 'groups' => $groups, 'users' => $users, 'parts' => $parts, 'open' => $this->door->open(), 'coaches' => $this->door->coaches()];
	}

	// --- a person and an account ---------------------------------------------------------------
	/** Links someone to an account that exists. The groups where they waited without an account then count in Nextcloud too. */
	public function link(string $id, string $uid): string {
		$p = $this->person($id);
		$u = $this->users->get($uid) ?? throw new \InvalidArgumentException('Dit account bestaat niet in Nextcloud.');
		if ($p['keys'] === []) {
			throw new \InvalidArgumentException('Kies een lid, ouder of trainer.');
		}
		if ($p['uid'] !== null) {
			throw new \InvalidArgumentException('Deze persoon heeft al een account. Koppel dat eerst los.');
		}
		foreach ($p['keys'] as $k) {
			$this->insert('link', ['who' => $k, 'uid' => $u->getUID()]);
		}
		foreach ($this->circles() as $c) {
			if ($c['g'] !== null && $c['row'] !== null && array_intersect($c['who'], $p['keys']) !== []) {
				$this->put($c, ['uid' => $u->getUID()] + $p, true);
			}
		}
		return $p['name'] . ' (' . $u->getDisplayName() . ')';
	}

	/** Only the link goes: the account and its groups in Nextcloud stay as they are. */
	public function unlink(string $id): string {
		$p = $this->person($id);
		if ($p['uid'] === null || $p['keys'] === []) {
			throw new \InvalidArgumentException('Deze persoon is niet gekoppeld.');
		}
		$this->delete('link', ['uid' => $p['uid']]);
		$this->door->leaveAs($p['uid']);
		return $p['name'];
	}

	// --- groups --------------------------------------------------------------------------------
	/** Puts someone in a group, or takes them out. */
	private function put(array $c, array $p, bool $in): void {
		$keys = [...$p['keys'], ...($p['uid'] === null ? [] : ['user:' . $p['uid']])];
		if ($c['g'] !== null && $p['uid'] !== null) {
			$u = $this->users->get($p['uid']) ?? throw new \InvalidArgumentException('Dit account bestaat niet meer in Nextcloud.');
			if ($c['g']->inGroup($u) !== $in) {
				if (!($in ? $c['g']->canAddUser() : $c['g']->canRemoveUser())) {
					throw new \InvalidArgumentException("De leden van “{$c['name']}” worden buiten Nextcloud beheerd.");
				}
				$in ? $c['g']->addUser($u) : $c['g']->removeUser($u);
			}
			$in = false; // Nextcloud knows it now, so it is not kept here
		}
		if ($c['row'] === null) {
			if (!$in) {
				return;
			}
			$c['row'] = $this->insert('circle', ['name' => mb_substr($c['name'], 0, 80), 'gid' => $c['gid']]);
		}
		foreach (array_intersect($c['who'], $keys) as $k) {
			if ($in) {
				return;
			}
			$this->delete('in', ['circle' => $c['row'], 'who' => $k]);
		}
		$in && $this->insert('in', ['circle' => $c['row'], 'who' => $keys[0]]);
	}

	/** @param list<string> $ids all groups someone is in from now on @return array{0: string, 1: array} */
	public function member(string $id, array $ids): array {
		$p = $this->person($id);
		$all = $this->circles();
		if (array_diff($ids, array_keys($all)) !== []) {
			throw new \InvalidArgumentException('Deze groep bestaat niet meer.');
		}
		$now = [];
		foreach ($this->get()['people'] as $x) {
			$x['id'] === $id && $now = $x['groups'];
		}
		$plus = array_diff($ids, $now);
		$min = array_diff($now, $ids);
		foreach ($plus as $g) {
			$this->put($all[$g], $p, true);
		}
		foreach ($min as $g) {
			$this->put($all[$g], $p, false);
		}
		$names = static fn (array $x): array => array_map(static fn (string $g) => $all[$g]['name'], array_values($x));
		return [$p['name'], ['in' => $names($plus), 'uit' => $names($min)]];
	}

	/** @param list<string> $ids everyone who is in this group from now on @return array{0: string, 1: array} */
	public function fill(string $id, array $ids): array {
		$persons = $this->persons();
		if (array_diff($ids, array_map('strval', array_keys($persons))) !== []) {
			throw new \InvalidArgumentException('Deze persoon staat niet meer in de lijst.');
		}
		$name = $this->circle($id)['name'];
		$gid = $this->circle($id)['gid'];
		$now = array_column($this->get()['groups'], 'people', 'id')[$id];
		$plus = array_values(array_diff($ids, $now));
		$min = array_values(array_diff($now, $ids));
		foreach ([...$plus, ...$min] as $p) {
			// Read again each time: a group of Nextcloud gets a place here with the first one who has no account.
			$c = $this->circles()[$id] ?? array_values(array_filter($this->circles(), static fn (array $x) => $x['gid'] === $gid))[0];
			$this->put($c, $persons[$p], in_array($p, $plus, true));
		}
		$names = static fn (array $x): array => array_map(static fn (string $p) => $persons[$p]['name'], $x);
		return [$name, ['in' => $names($plus), 'uit' => $names($min)]];
	}

	private function name(string $name, ?string $except = null): string {
		$name = trim(preg_replace('/\s+/u', ' ', $name));
		if ($name === '' || mb_strlen($name) > 60) {
			throw new \InvalidArgumentException('Geef de groep een naam van hoogstens 60 tekens.');
		}
		foreach ($this->circles() as $c) {
			if ($c['id'] !== $except && self::plain($c['name']) === self::plain($name)) {
				throw new \InvalidArgumentException('Er is al een groep met deze naam.');
			}
		}
		if (self::plain($name) === self::ADMIN) {
			throw new \InvalidArgumentException('Kies een andere naam.');
		}
		return $name;
	}

	public function add(string $name, bool $cloud): string {
		$name = $this->name($name);
		$this->insert('circle', ['name' => $name, 'gid' => $cloud ? $this->create($name)->getGID() : null]);
		return $name;
	}

	private function create(string $name): IGroup {
		if ($this->groups->groupExists($name)) {
			throw new \InvalidArgumentException('Er is al een groep met deze naam in Nextcloud.');
		}
		return $this->groups->createGroup($name) ?? throw new \InvalidArgumentException('Nextcloud kan deze groep niet maken.');
	}

	/** Links a group of the club to one of Nextcloud: $gid, or a new one. Everyone with an account comes in that group. */
	public function bind(string $id, ?string $gid): string {
		$c = $this->circle($id);
		if ($c['g'] !== null) {
			throw new \InvalidArgumentException('Deze groep is al gekoppeld.');
		}
		$g = $gid === null ? $this->create($c['name']) : ($this->real()[$gid] ?? throw new \InvalidArgumentException('Deze groep bestaat niet in Nextcloud.'));
		foreach ($this->circles() as $x) {
			if ($x['gid'] === $g->getGID() && $x['row'] !== null) {
				throw new \InvalidArgumentException('Deze groep van Nextcloud hoort al bij een andere groep.');
			}
		}
		$persons = $this->persons();
		$q = $this->db->getQueryBuilder();
		$q->update('ttcclub_circle')->set('gid', $q->createNamedParameter($g->getGID()))->where($q->expr()->eq('id', $q->createNamedParameter($c['row'], IQueryBuilder::PARAM_INT)))->executeStatement();
		$c = ['g' => $g, 'gid' => $g->getGID()] + $c;
		foreach ($persons as $p) {
			if ($p['uid'] !== null && array_intersect($c['who'], [...$p['keys'], 'user:' . $p['uid']]) !== []) {
				$this->put($c, $p, true);
			}
		}
		return $c['name'] . ' (' . $g->getDisplayName() . ')';
	}

	/** Only a group that is not in Nextcloud: a group there can be used for folders and calendars too. */
	public function remove(string $id): string {
		$c = $this->circle($id);
		if ($c['g'] !== null) {
			throw new \InvalidArgumentException('Deze groep staat ook in Nextcloud. Wis ze daar, als niets ze nog gebruikt.');
		}
		$this->delete('in', ['circle' => $c['row']]);
		$this->delete('circle', ['id' => $c['row']]);
		return $c['name'];
	}

	/** What a group may do in Club. @param array<string, string> $rights part => read | write @return array{0: string, 1: array} */
	public function rights(string $id, array $rights): array {
		$c = $this->circle($id);
		if ($c['gid'] === null) {
			throw new \InvalidArgumentException('Koppel de groep eerst aan Nextcloud.');
		}
		$was = [];
		foreach ($this->store->parts() as $p) {
			if (!$p['enabled'] || $p['parent'] !== null) {
				continue;
			}
			$access = $p['access'] ?? [];
			$old = $access[$c['gid']] ?? '';
			$new = in_array($rights[$p['part']] ?? '', ['read', 'write'], true) ? $rights[$p['part']] : '';
			if ($old === $new) {
				continue;
			}
			unset($access[$c['gid']]);
			$this->store->setPart($p['part'], ['access' => $new === '' ? $access : $access + [$c['gid'] => $new]]);
			$was[$p['label']] = [$old, $new];
		}
		return [$c['name'], $was];
	}
}
