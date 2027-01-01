<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

use OCA\TtcClub\AppInfo\Application;
use OCP\DB\QueryBuilder\IQueryBuilder;
use OCP\IAppConfig;
use OCP\IDBConnection;
use OCP\IUserManager;
use OCP\Security\ICrypto;
use OCP\Security\ISecureRandom;

/**
 * The entrance for members and parents, without an account of Nextcloud. Someone signs in with a code that goes with
 * an e-mail address on the card of a member or of a parent (or with the member itself, when there is no address). The device
 * then keeps a token. Every request looks again who that address belongs to, so an address that is taken off a card,
 * or a member who leaves, sees nothing any more from that moment on.
 */
class Door {
	private const DAY = 86400000;
	private const LETTERS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // without 0, 1, I and O
	/** A phone keeps an app on the home screen apart from its browser, and many people have a computer too. */
	private const USES = 3;
	private const CODE_DAYS = 14;
	private const DEVICE_DAYS = 180;
	/** Someone who trains sees other people's children: one device per code, and signed out sooner. */
	public const TRAINER = 'trainer:';
	private const TRAINER_CODE_DAYS = 7;
	private const TRAINER_DAYS = 60;
	/** In with an account of Nextcloud: until the browser closes or this is over, and then again by itself. */
	private const ACCOUNT = 'Nextcloud:';
	private const ACCOUNT_DAYS = 14;

	public function __construct(private IDBConnection $db, private IAppConfig $config, private Store $store, private ICrypto $crypto, private ISecureRandom $random, private IUserManager $users) {
	}

	public function open(): bool {
		return $this->config->getValueBool(Application::ID, 'door') && !empty($this->store->part('player')['enabled']);
	}

	public function mails(): bool {
		return $this->config->getValueBool(Application::ID, 'door_mail');
	}

	public function set(bool $open, bool $mail): void {
		$this->config->setValueBool(Application::ID, 'door', $open);
		$this->config->setValueBool(Application::ID, 'door_mail', $mail);
	}

	private function hash(string $kind, string $secret): string {
		return substr(bin2hex($this->crypto->calculateHMAC($kind . ':' . $secret)), 0, 64);
	}

	private function live(string $part): array {
		return array_values(array_filter($this->store->records($part), static fn (array $r) => $r['deleted_at'] === null));
	}

	// --- who is who ----------------------------------------------------------------------------
	/** @return list<array{r: array, card: ?array, own: list<string>, family: list<string>}> the active members, with the addresses of themselves and of their parents */
	public function members(): array {
		$cards = array_column(array_map(static fn (array $c) => ['p' => $c['data']['player'], 'c' => $c], $this->live('member_card')), 'c', 'p');
		$family = [];
		foreach ($this->live('guardian') as $g) {
			$family[$g['data']['player']][] = self::mail($g['data']['email'] ?? null);
		}
		$out = [];
		foreach ($this->live('player') as $r) {
			if (!empty($r['data']['active'])) {
				$card = $cards[$r['uuid']] ?? null;
				$own = array_map(self::mail(...), [$card['data']['email'] ?? null, $card['data']['email2'] ?? null, $r['data']['login_email'] ?? null]);
				$out[] = ['r' => $r, 'card' => $card, 'own' => array_values(array_unique(array_filter($own))), 'family' => array_values(array_unique(array_filter($family[$r['uuid']] ?? [])))];
			}
		}
		return $out;
	}

	/** The trainer who gets in this way, as long as the club allows it. See Coach. */
	public function trainer(string $who): ?array {
		$id = str_starts_with($who, self::TRAINER) ? substr($who, strlen(self::TRAINER)) : '';
		if ($id === '' || empty($this->store->part('account')['enabled']) || empty($this->store->part('training_group')['enabled'])) {
			return null;
		}
		$r = $this->store->record('account', $id);
		return $r !== null && $r['deleted_at'] === null && !empty($r['data']['active']) && ($r['data']['until'] ?? '9999') >= Books::today() ? $r : null;
	}

	/** The trainer that this member is, for who is in with the own address of that member; not for a parent. */
	public function coachOf(string $who): ?array {
		$self = !$this->open() || !$this->coaches() ? [] : array_column(array_column(array_filter($this->people($who), static fn (array $m) => $m['is'] === 'self'), 'r'), null, 'uuid');
		foreach ($self === [] ? [] : $this->live('account') as $a) {
			if (isset($self[$a['data']['member'] ?? '']) && ($r = $this->trainer(self::TRAINER . $a['uuid'])) !== null) {
				return $r;
			}
		}
		return null;
	}

	/** The members that are in on some phone. @return array<string, true> */
	public function inside(): array {
		$who = array_flip(array_column($this->select(['kind' => 'device']), 'who'));
		$out = [];
		foreach ($this->open() ? $this->members() : [] as $m) {
			array_intersect_key($who, array_flip([$m['r']['uuid'], ...$m['own']])) !== [] && $out[$m['r']['uuid']] = true;
		}
		return $out;
	}

	/** Codes and devices of the trainers, by trainer. @return array<string, array{devices: int, seen_at: ?int, code_until: ?int}> */
	public function trainers(): array {
		$out = [];
		foreach ($this->select([]) as $r) {
			if (str_starts_with($r['who'], self::TRAINER) && $r['until'] > Store::now() && ($r['kind'] === 'device' || $r['uses'] > 0)) {
				$x = &$out[substr($r['who'], strlen(self::TRAINER))];
				$x ??= ['devices' => 0, 'seen_at' => null, 'code_until' => null];
				if ($r['kind'] === 'device') {
					$x['devices']++;
					$x['seen_at'] = max($x['seen_at'] ?? 0, $r['seen_at']);
				} else {
					$x['code_until'] = $r['until'];
				}
				unset($x);
			}
		}
		return $out;
	}

	/** Trainers can get in, also while the entrance for members is closed. */
	public function coaches(): bool {
		return !empty($this->store->part('account')['enabled']) && !empty($this->store->part('training_group')['enabled']);
	}

	public function isTrainer(string $token): bool {
		$d = $this->device($token);
		return $d !== null && $this->trainer($d['who']) !== null;
	}

	private static function days(string $who): int {
		return str_starts_with($who, self::TRAINER) ? self::TRAINER_DAYS : self::DEVICE_DAYS;
	}

	public static function mail(?string $m): string {
		return mb_strtolower(trim((string)$m));
	}

	/**
	 * The members this one sees, each with what they are to them: "parent" or "self".
	 * @return list<array>
	 */
	public function people(string $who): array {
		$out = [];
		foreach ($who === '' ? [] : $this->members() as $m) {
			if (in_array($who, $m['family'], true)) {
				$out[] = $m + ['is' => 'parent'];
			} elseif ($who === $m['r']['uuid'] || in_array($who, $m['own'], true)) {
				$out[] = $m + ['is' => 'self'];
			}
		}
		// Yourself first, then the children by age.
		usort($out, static fn (array $a, array $b) => [$a['is'] === 'parent', $a['r']['data']['birth_date'] ?? '9999'] <=> [$b['is'] === 'parent', $b['r']['data']['birth_date'] ?? '9999']);
		return $out;
	}

	/** Everyone who can get in: an address with the members it belongs to, or a member without any address. */
	public function everyone(): array {
		$out = $id = [];
		foreach ($this->members() as $m) {
			$id[$m['own'][0] ?? $m['family'][0] ?? $m['r']['uuid']][] = $m['r']['uuid']; // a code from before there was an address
			$name = $m['r']['data']['first_name'] . ' ' . $m['r']['data']['last_name'];
			foreach ($m['own'] as $a) {
				$out[$a][] = $name;
			}
			foreach (array_diff($m['family'], $m['own']) as $a) {
				$out[$a][] = 'ouder van ' . $name;
			}
			if ($m['own'] === [] && $m['family'] === []) {
				$out[$m['r']['uuid']][] = $name;
			}
		}
		$rows = $this->select([]);
		$now = Store::now();
		$list = [];
		foreach ($out as $who => $names) {
			$who = (string)$who;
			$mine = array_filter($rows, static fn (array $r) => ($r['who'] === $who || in_array($r['who'], $id[$who] ?? [], true)) && $r['until'] > $now);
			$devices = array_filter($mine, static fn (array $r) => $r['kind'] === 'device');
			$codes = array_filter($mine, static fn (array $r) => $r['kind'] === 'code' && $r['uses'] > 0);
			$list[] = ['who' => $who, 'ids' => array_values(array_unique([$who, ...$id[$who] ?? []])), 'mail' => str_contains($who, '@') ? $who : null, 'names' => $names, 'devices' => count($devices),
				'seen_at' => $devices === [] ? null : max(array_column($devices, 'seen_at')), 'code_until' => $codes === [] ? null : max(array_column($codes, 'until'))];
		}
		return $list;
	}

	// --- codes ---------------------------------------------------------------------------------
	private function select(array $where): array {
		$q = $this->db->getQueryBuilder();
		$q->select('*')->from('ttcclub_door');
		foreach ($where as $k => $v) {
			$q->andWhere($q->expr()->eq($k, $q->createNamedParameter($v)));
		}
		$res = $q->executeQuery();
		$rows = array_map(static fn (array $r) => array_merge($r, array_map('intval', array_intersect_key($r, ['id' => 1, 'uses' => 1, 'mailed' => 1, 'created_at' => 1, 'seen_at' => 1, 'until' => 1]))), $res->fetchAll());
		$res->closeCursor();
		return $rows;
	}

	private function delete(array $where): void {
		$q = $this->db->getQueryBuilder();
		$q->delete('ttcclub_door');
		foreach ($where as $k => $v) {
			$q->andWhere($q->expr()->eq($k, $q->createNamedParameter($v)));
		}
		$q->executeStatement();
	}

	private function add(string $kind, string $secret, string $who, int $until, int $uses = 0, bool $mailed = false, ?string $name = null): void {
		$q = $this->db->getQueryBuilder();
		$q->insert('ttcclub_door');
		foreach (['kind' => $kind, 'hash' => $this->hash($kind, $secret), 'who' => $who, 'uses' => $uses, 'mailed' => (int)$mailed, 'name' => $name, 'created_at' => Store::now(), 'seen_at' => $kind === 'device' ? Store::now() : null, 'until' => $until] as $k => $v) {
			$q->setValue($k, $q->createNamedParameter($v, $v === null ? IQueryBuilder::PARAM_NULL : (is_int($v) ? IQueryBuilder::PARAM_INT : IQueryBuilder::PARAM_STR)));
		}
		$q->executeStatement();
	}

	/** A new code; an earlier one of the same kind for the same person then no longer works. */
	private function code(string $who, int $until, int $uses, bool $mailed): string {
		$code = $this->random->generate(8, self::LETTERS);
		$this->delete(['kind' => 'code', 'who' => $who, 'mailed' => (string)(int)$mailed]);
		$this->add('code', $code, $who, $until, $uses, $mailed);
		return substr($code, 0, 4) . '-' . substr($code, 4);
	}

	/** From the board: for two weeks, and for a few devices. */
	public function give(string $who): string {
		if (str_starts_with($who, self::TRAINER)) {
			return $this->code($who, Store::now() + self::TRAINER_CODE_DAYS * self::DAY, 1, false);
		}
		return $this->code($who, Store::now() + self::CODE_DAYS * self::DAY, self::USES, false);
	}

	/** By e-mail, or shown on a device that is in already: for one device, and not for long. Null = one was made just now. */
	public function quick(string $who, int $minutes): ?string {
		foreach ($this->select(['kind' => 'code', 'who' => $who]) as $r) {
			if ($r['mailed'] === 1 && $r['created_at'] > Store::now() - 60000) {
				return null;
			}
		}
		return $this->code($who, Store::now() + $minutes * 60000, 1, true);
	}

	// --- calendar ------------------------------------------------------------------------------
	/** The secret address of someone's agenda, for a calendar that cannot sign in. $new: another one, and the old one stops. */
	public function calendar(string $who, bool $new = false): string {
		$key = 'cal_' . substr($this->hash('cal', $who), 0, 24);
		$n = $this->config->getValueInt(Application::ID, $key);
		$new && $this->config->setValueInt(Application::ID, $key, ++$n);
		return substr($this->hash('calendar', "$n:$who"), 0, 40);
	}

	/** Whose agenda this is; null = nobody (any more). */
	public function whose(string $token): ?string {
		foreach (strlen($token) !== 40 || !$this->open() ? [] : array_merge(...array_column($this->everyone(), 'ids')) as $who) {
			if (hash_equals($this->calendar((string)$who), $token)) {
				return (string)$who;
			}
		}
		return null;
	}

	// --- devices -------------------------------------------------------------------------------
	/** Trades a code for the token of a device; null = the code is not right (any more). @return ?array{token: string, trainer: bool} */
	public function enter(string $code, string $device): ?array {
		$code = strtoupper(preg_replace('/[^0-9A-Za-z]/', '', $code));
		$hash = $this->hash('code', $code);
		$row = strlen($code) === 8 ? $this->select(['kind' => 'code', 'hash' => $hash])[0] ?? null : null;
		$trainer = str_starts_with($row['who'] ?? '', self::TRAINER);
		if ($row === null || (!$trainer && !$this->open())) {
			return null;
		}
		$q = $this->db->getQueryBuilder(); // two at the same moment: the number of devices still counts
		$q->update('ttcclub_door')->set('uses', $q->createFunction('uses - 1'))->where($q->expr()->eq('id', $q->createNamedParameter($row['id'], IQueryBuilder::PARAM_INT)))
			->andWhere($q->expr()->gt('uses', $q->createNamedParameter(0, IQueryBuilder::PARAM_INT)))->andWhere($q->expr()->gt('until', $q->createNamedParameter(Store::now(), IQueryBuilder::PARAM_INT)));
		if ($q->executeStatement() !== 1 || ($trainer ? $this->trainer($row['who']) === null : $this->people($row['who']) === [])) {
			return null;
		}
		$token = $this->random->generate(48, ISecureRandom::CHAR_ALPHANUMERIC);
		$this->add('device', $token, $row['who'], Store::now() + self::days($row['who']) * self::DAY, name: mb_substr($device, 0, 80));
		return ['token' => $token, 'trainer' => $trainer];
	}

	// --- with an account of Nextcloud ------------------------------------------------------------
	/** The cards of who has this account, as long as it can be used. See People. @return list<string> */
	public function linked(string $uid): array {
		if ($uid === '' || !($this->users->get($uid)?->isEnabled() ?? false)) {
			return [];
		}
		$q = $this->db->getQueryBuilder();
		$res = $q->select('who')->from('ttcclub_link')->where($q->expr()->eq('uid', $q->createNamedParameter($uid)))->executeQuery();
		$who = array_column($res->fetchAll(), 'who');
		$res->closeCursor();
		return $who;
	}

	/** How someone with an account gets in: as in "who", as member or parent and as trainer. */
	private function routes(string $uid): array {
		$keys = $this->linked($uid);
		$of = static fn (string $kind): array => array_map(static fn (string $k) => substr($k, strlen($kind) + 1), array_values(array_filter($keys, static fn (string $k) => str_starts_with($k, "$kind:"))));
		$ways = [];
		foreach ($this->open() ? $of('player') : [] as $id) {
			// The own address when that shows this member, so that the children and the chat of that address come along.
			foreach ($this->members() as $m) {
				if ($m['r']['uuid'] === $id) {
					array_push($ways, ...$m['own'], ...[$id]);
				}
			}
		}
		foreach ($this->open() ? $of('guardian') : [] as $id) {
			$g = $this->store->record('guardian', $id);
			$g !== null && $g['deleted_at'] === null && $ways[] = self::mail($g['data']['email'] ?? null);
		}
		$best = ['', 0];
		foreach (array_unique(array_filter($ways)) as $w) {
			$n = count($this->people($w));
			$n > $best[1] && $best = [$w, $n];
		}
		$coach = '';
		foreach ($of('account') as $id) {
			$this->trainer(self::TRAINER . $id) !== null && $coach = self::TRAINER . $id;
		}
		return ['me' => $best[0], 'trainer' => $coach];
	}

	/** Lets in who is signed in to Nextcloud. Such a device counts only as long as that account is linked and can be used. @return array{me: ?string, trainer: ?string} tokens */
	public function enterAs(string $uid, bool $me, bool $trainer): array {
		return array_map(function (string $who) use ($uid): ?string {
			if ($who === '') {
				return null;
			}
			$token = $this->random->generate(48, ISecureRandom::CHAR_ALPHANUMERIC);
			$this->add('device', $token, $who, Store::now() + self::ACCOUNT_DAYS * self::DAY, name: self::ACCOUNT . $uid);
			return $token;
		}, array_merge($this->routes($uid), $me ? [] : ['me' => ''], $trainer ? [] : ['trainer' => '']));
	}

	/** Signs out what got in with this account: it may be linked to someone else later. */
	public function leaveAs(string $uid): void {
		$this->delete(['kind' => 'device', 'name' => self::ACCOUNT . $uid]);
	}

	/** Who this device belongs to; it stays signed in as long as it is used now and then. @return ?array{who: string, renew: bool} */
	public function device(string $token): ?array {
		$row = $token === '' ? null : $this->select(['kind' => 'device', 'hash' => $this->hash('device', $token)])[0] ?? null;
		if ($row === null || $row['until'] < Store::now()) {
			return null;
		}
		if (str_starts_with((string)$row['name'], self::ACCOUNT)) {
			return $this->linked(substr($row['name'], strlen(self::ACCOUNT))) === [] ? null : ['who' => $row['who'], 'renew' => false];
		}
		$renew = $row['seen_at'] < Store::now() - self::DAY;
		if ($renew) {
			$q = $this->db->getQueryBuilder();
			$q->update('ttcclub_door')->set('seen_at', $q->createNamedParameter(Store::now(), IQueryBuilder::PARAM_INT))->set('until', $q->createNamedParameter(Store::now() + self::days($row['who']) * self::DAY, IQueryBuilder::PARAM_INT))
				->where($q->expr()->eq('id', $q->createNamedParameter($row['id'], IQueryBuilder::PARAM_INT)));
			$q->executeStatement();
		}
		return ['who' => $row['who'], 'renew' => $renew];
	}

	/** The devices that are signed in now, by what they are called in the database. @return list<string> */
	public function devices(): array {
		return array_column(array_filter($this->select(['kind' => 'device']), static fn (array $r) => $r['until'] > Store::now()), 'hash');
	}

	/** Who is signed in on some device. @return list<string> */
	public function signed(): array {
		return array_column(array_filter($this->select(['kind' => 'device']), static fn (array $r) => $r['until'] > Store::now()), 'who');
	}

	public function id(string $token): string {
		return $this->hash('device', $token);
	}

	/** Every way in which a member (and, of a child, a parent) can be signed in. @return list<string> */
	public static function ways(array $m, bool $parents): array {
		return array_values(array_unique([$m['r']['uuid'], ...$m['own'], ...($parents ? $m['family'] : [])]));
	}

	public static function expires(bool $trainer = false): \DateTime {
		return new \DateTime('+' . ($trainer ? self::TRAINER_DAYS : self::DEVICE_DAYS) . ' days');
	}

	public function leave(string $token): void {
		$this->delete(['kind' => 'device', 'hash' => $this->hash('device', $token)]);
	}

	/** All codes and devices of one person. */
	public function close(string $who): void {
		foreach (array_column($this->everyone(), 'ids', 'who')[$who] ?? [$who] as $id) {
			$this->delete(['who' => $id]);
		}
	}

	/** What is over, and what belongs to an address or a member that is not there any more. */
	public function purge(): void {
		$there = array_flip(array_merge(...array_column($this->everyone(), 'ids')));
		foreach ($this->select([]) as $r) {
			if (str_starts_with($r['who'], self::TRAINER) && $this->trainer($r['who']) !== null) {
				$there[$r['who']] = true;
			}
			if ($r['until'] < Store::now() || ($r['kind'] === 'code' && $r['uses'] < 1) || !isset($there[$r['who']])) {
				$this->delete(['id' => (string)$r['id']]);
			}
		}
	}
}
