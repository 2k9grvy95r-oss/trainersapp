<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

use OCP\DB\QueryBuilder\IQueryBuilder;
use OCP\IDBConnection;
use OCP\IGroupManager;
use OCP\IUserManager;

/**
 * Chat of the club. A chat is called:
 *   g:<group>            everyone who trains in that group, and the trainers
 *   t:<team>             everyone of that team, and the trainers
 *   d:<member>:<account> a trainer with one member
 *   m:<member>:<member>  two adult members
 * Parents always read (and write) along with a child under 18, and nobody talks alone with a child: without a parent who can sign in,
 * a trainer cannot start such a chat. Who may see a chat is looked up again for every request.
 */
class Chat {
	public const MAX = 2000;
	private const PAGE = 50;
	private const DAY = 86400000;

	public function __construct(private IDBConnection $db, private Store $store, private Door $door, private Notes $notes, private Sport $sport, private IGroupManager $groups, private IUserManager $users) {
	}

	public function on(): bool {
		return !empty($this->store->part('chat')['enabled']);
	}

	private function live(string $part): array {
		return $this->sport->on($part) ? array_values(array_filter($this->store->records($part), static fn (array $r) => $r['deleted_at'] === null)) : [];
	}

	// --- who is where --------------------------------------------------------------------------
	private ?array $members = null;

	/** @return array<string, array> the active members by id, see Door::members() */
	private function members(): array {
		if ($this->members === null) {
			$this->members = [];
			foreach ($this->door->members() as $m) {
				$this->members[$m['r']['uuid']] = $m;
			}
		}
		return $this->members;
	}

	private static function name(array $m): string {
		return $m['r']['data']['first_name'] . ' ' . $m['r']['data']['last_name'];
	}

	/** @return array<string, string> the accounts of groups with this right for the chat: write = trainers, read = who deals with reports */
	public function staff(string $level): array {
		$out = [];
		foreach ($this->store->part('chat')['access'] ?? [] as $group => $l) {
			foreach ($l === $level ? $this->groups->get((string)$group)?->getUsers() ?? [] : [] as $u) {
				if ($u->isEnabled()) {
					$out[$u->getUID()] = $u->getDisplayName();
				}
			}
		}
		natcasesort($out);
		return $out;
	}

	/** @return array<string, array{title: string, players: list<string>}> the chats of groups and teams */
	private function rooms(): array {
		$out = [];
		$groups = [];
		foreach ($this->live('training_group') as $g) {
			if (!empty($g['data']['active'])) {
				$groups['g:' . $g['uuid']] = ['title' => $g['data']['name'], 'players' => []];
			}
		}
		foreach ($groups === [] ? [] : $this->live('training_member') as $r) {
			if (isset($groups['g:' . $r['data']['group']], $this->members()[$r['data']['player']])) {
				$groups['g:' . $r['data']['group']]['players'][] = $r['data']['player'];
			}
		}
		$season = $this->sport->season();
		$teams = [];
		foreach ($this->live('ic_team') as $t) {
			if ($t['data']['season'] === $season) {
				$teams['t:' . $t['uuid']] = ['title' => 'Ploeg ' . $t['data']['name'], 'sub' => $t['data']['division'], 'players' => []];
			}
		}
		foreach ($teams === [] ? [] : $this->live('ic_member') as $r) {
			if (isset($teams['t:' . $r['data']['team']], $this->members()[$r['data']['player']])) {
				$teams['t:' . $r['data']['team']]['players'][] = $r['data']['player'];
			}
		}
		foreach ($groups + $teams as $id => $room) {
			if ($room['players'] !== []) {
				$out[$id] = $room;
			}
		}
		return $out;
	}

	/** A trainer with a child: only when a parent can read along. */
	private function safe(array $m): bool {
		return !Mine::minor($m) || $m['family'] !== [];
	}

	/** Other adults find a member who uses this entrance and did not say no to the list of members. */
	private function findable(array $m): bool {
		return !Mine::minor($m) && ($m['card']['data']['consent_list'] ?? null) !== 'no';
	}

	/**
	 * What this chat is for this visitor, or null when they are not in it.
	 * @param array{who: string, people?: list<array>, name?: string} $me people: a member or parent (see Door::people); else an account of a trainer
	 * @return ?array{title: string, sub: ?string, players: list<string>, uid: ?string, as: string}
	 */
	private function room(string $id, array $me, array $rooms): ?array {
		$staff = !isset($me['people']);
		// For whom this visitor speaks: themselves, or their child.
		$mine = [];
		foreach ($me['people'] ?? [] as $m) {
			if ($m['is'] === 'self' || Mine::minor($m)) {
				$mine[$m['r']['uuid']] = $m;
			}
		}
		$p = explode(':', $id, 3);
		if (isset($rooms[$id])) {
			$in = array_intersect_key($mine, array_flip($rooms[$id]['players']));
			return $staff || $in !== [] ? ['title' => $rooms[$id]['title'], 'sub' => $rooms[$id]['sub'] ?? null, 'players' => $rooms[$id]['players'], 'uid' => null, 'as' => $staff ? $me['name'] : $this->alias($in, $me['who'])] : null;
		}
		if ($p[0] === 'd' && count($p) === 3) {
			$m = $this->members()[$p[1]] ?? null;
			$trainer = $this->staff('write')[$p[2]] ?? null;
			if ($m === null || $trainer === null || !$this->safe($m) || ($staff ? $me['who'] !== 'nc:' . $p[2] : !isset($mine[$p[1]]))) {
				return null;
			}
			return ['title' => $staff ? self::name($m) : $trainer, 'sub' => $staff ? (Mine::minor($m) ? 'Een ouder leest mee' : null) : (count($me['people']) > 1 || $mine[$p[1]]['is'] === 'parent' ? 'over ' . $m['r']['data']['first_name'] : 'Trainer'),
				'players' => [$p[1]], 'uid' => $p[2], 'as' => $staff ? $me['name'] : $this->alias([$p[1] => $mine[$p[1]]], $me['who'])];
		}
		if ($p[0] === 'm' && count($p) === 3 && !$staff && $p[1] < $p[2]) {
			[$a, $b] = [$this->members()[$p[1]] ?? null, $this->members()[$p[2]] ?? null];
			if ($a === null || $b === null || Mine::minor($a) || Mine::minor($b)) {
				return null;
			}
			foreach ([[$p[1], $b], [$p[2], $a]] as [$self, $other]) {
				if (($mine[$self]['is'] ?? '') === 'self') {
					return ['title' => self::name($other), 'sub' => null, 'players' => [$p[1], $p[2]], 'uid' => null, 'as' => self::name($mine[$self])];
				}
			}
		}
		return null;
	}

	/** The name that goes with a message: of the member, or of the parent with the child. */
	private function alias(array $in, string $who): string {
		foreach ($in as $m) {
			if ($m['is'] === 'self') {
				return self::name($m);
			}
		}
		$children = implode(' en ', array_map(static fn (array $m) => $m['r']['data']['first_name'], $in));
		foreach ($this->live('guardian') as $g) {
			if (isset($in[$g['data']['player']]) && Door::mail($g['data']['email'] ?? null) === $who) {
				$name = trim(($g['data']['first_name'] ?? '') . ' ' . ($g['data']['last_name'] ?? ''));
				return $name === '' ? "Ouder van $children" : "$name (ouder van $children)";
			}
		}
		return "Ouder van $children";
	}

	// --- the database --------------------------------------------------------------------------
	private function rows(IQueryBuilder $q): array {
		$res = $q->executeQuery();
		$rows = $res->fetchAll();
		$res->closeCursor();
		return $rows;
	}

	private static function int(IQueryBuilder $q, int $v): mixed {
		return $q->createNamedParameter($v, IQueryBuilder::PARAM_INT);
	}

	/** @return array<string, array> what this one chose and read, by chat */
	private function seats(string $who): array {
		$q = $this->db->getQueryBuilder();
		return array_column($this->rows($q->select('*')->from('ttcclub_chat_seat')->where($q->expr()->eq('who', $q->createNamedParameter($who)))), null, 'channel');
	}

	private function seat(string $id, string $who, array $set): void {
		for ($try = 0; $try < 2; $try++) {
			$q = $this->db->getQueryBuilder();
			$q->update('ttcclub_chat_seat')->where($q->expr()->eq('channel', $q->createNamedParameter($id)))->andWhere($q->expr()->eq('who', $q->createNamedParameter($who)));
			foreach ($set as $k => $v) {
				$q->set($k, self::int($q, $v));
			}
			if ($q->executeStatement() > 0 || isset($this->seats($who)[$id])) {
				return; // some databases count a row that stayed the same as not changed
			}
			try {
				$q = $this->db->getQueryBuilder();
				$q->insert('ttcclub_chat_seat')->values(['channel' => $q->createNamedParameter($id), 'who' => $q->createNamedParameter($who)] + array_map(static fn (int $v) => self::int($q, $v), $set))->executeStatement();
				return;
			} catch (\OCP\DB\Exception $e) {
				if ($e->getReason() !== \OCP\DB\Exception::REASON_UNIQUE_CONSTRAINT_VIOLATION) {
					throw $e;
				}
			}
		}
	}

	/** Did one of the two say that this is enough? */
	private function stopped(string $id): ?string {
		$q = $this->db->getQueryBuilder();
		return $this->rows($q->select('who')->from('ttcclub_chat_seat')->where($q->expr()->eq('channel', $q->createNamedParameter($id)))->andWhere($q->expr()->eq('stopped', self::int($q, 1))))[0]['who'] ?? null;
	}

	/** The last message of every chat, and of the direct ones also that they are there. @return array<string, array> */
	private function last(): array {
		$q = $this->db->getQueryBuilder();
		$ids = array_map(static fn (array $r) => (int)$r['last'], $this->rows($q->selectAlias($q->func()->max('id'), 'last')->from('ttcclub_chat')->groupBy('channel')));
		$out = [];
		foreach (array_chunk($ids, 500) as $some) {
			$q = $this->db->getQueryBuilder();
			$out += array_column($this->rows($q->select('*')->from('ttcclub_chat')->where($q->expr()->in('id', $q->createNamedParameter($some, IQueryBuilder::PARAM_INT_ARRAY)))), null, 'channel');
		}
		return $out;
	}

	private function unread(string $id, int $seen, string $who): int {
		$q = $this->db->getQueryBuilder();
		$q->select($q->func()->count('*', 'n'))->from('ttcclub_chat')->where($q->expr()->eq('channel', $q->createNamedParameter($id)))->andWhere($q->expr()->gt('id', self::int($q, $seen)))
			->andWhere($q->expr()->neq('author', $q->createNamedParameter($who)))->andWhere($q->expr()->isNull('hidden_by'));
		return (int)$this->rows($q)[0]['n'];
	}

	// --- to look at ----------------------------------------------------------------------------
	/** All chats of this visitor, the last one used first. */
	public function list(array $me): array {
		$rooms = $this->rooms();
		$last = $this->last();
		$seats = $this->seats($me['who']);
		$out = [];
		foreach (array_unique([...array_keys($rooms), ...array_keys($last)]) as $id) {
			$r = $this->room((string)$id, $me, $rooms);
			if ($r === null) {
				continue;
			}
			$l = $last[$id] ?? null;
			$seen = (int)($seats[$id]['seen'] ?? 0);
			$out[] = ['id' => $id, 'kind' => $id[0], 'title' => $r['title'], 'sub' => $r['sub'], 'muted' => !empty($seats[$id]['muted']),
				'last' => $l === null ? null : ['name' => $l['author'] === $me['who'] ? 'Jij' : $l['name'], 'text' => $l['hidden_by'] === null ? mb_substr($l['text'], 0, 120) : 'Verborgen bericht', 'at' => (int)$l['created_at']],
				'unread' => $l !== null && (int)$l['id'] > $seen ? $this->unread($id, $seen, $me['who']) : 0];
		}
		usort($out, static fn (array $a, array $b) => [$b['last']['at'] ?? 0, $a['title']] <=> [$a['last']['at'] ?? 0, $b['title']]);
		return $out;
	}

	/** One chat, the newest messages last. Reading is reading: it counts as seen. */
	public function read(array $me, string $id, int $before = 0): array {
		$rooms = $this->rooms();
		$r = $this->room($id, $me, $rooms) ?? throw new \InvalidArgumentException('Dit gesprek is er niet, of je zit er niet (meer) in.');
		$q = $this->db->getQueryBuilder();
		$q->select('*')->from('ttcclub_chat')->where($q->expr()->eq('channel', $q->createNamedParameter($id)))->orderBy('id', 'DESC')->setMaxResults(self::PAGE + 1);
		if ($before > 0) {
			$q->andWhere($q->expr()->lt('id', self::int($q, $before)));
		}
		$rows = $this->rows($q);
		$more = count($rows) > self::PAGE;
		$rows = array_reverse(array_slice($rows, 0, self::PAGE));
		$seat = $this->seats($me['who'])[$id] ?? null;
		$newest = $rows === [] ? 0 : (int)end($rows)['id'];
		if ($before === 0 && ($seat === null || $newest > (int)$seat['seen'])) {
			$this->seat($id, $me['who'], ['seen' => $newest]);
		}
		$staff = !isset($me['people']);
		if ($staff && $before === 0) {
			$this->notes->read(substr($me['who'], 3), self::object($id));
		}
		$stopped = $id[0] === 'm' ? $this->stopped($id) : null;
		return ['id' => $id, 'kind' => $id[0], 'title' => $r['title'], 'sub' => $r['sub'], 'readers' => $this->readers($id, $r), 'muted' => !empty($seat['muted']), 'stopped' => $stopped === null ? null : ($stopped === $me['who'] ? 'me' : 'other'),
			'may_ask' => $this->mayAsk($me, $id), 'may_hide' => $staff && $r['uid'] === null, 'more' => $more, 'messages' => array_map(static fn (array $m) => ['id' => (int)$m['id'], 'mine' => $m['author'] === $me['who'], 'name' => $m['name'], 'staff' => str_starts_with($m['author'], 'nc:'),
				'text' => $m['hidden_by'] === null ? $m['text'] : null, 'poll' => self::shown($me, $m), 'hidden_by' => $m['hidden_by'], 'at' => (int)$m['created_at']], $rows)];
	}

	/** Who can read this, in words. */
	private function readers(string $id, array $r): string {
		$members = array_intersect_key($this->members(), array_flip($r['players']));
		$young = array_filter($members, Mine::minor(...)) !== [];
		if ($id[0] === 'm') {
			return 'Alleen jullie twee lezen dit.';
		}
		if ($id[0] === 'd') {
			return implode(' en ', [self::name(reset($members)), $this->staff('write')[$r['uid']]]) . ' lezen dit' . ($young ? ', en de ouders ook.' : '.');
		}
		$names = array_map(static fn (array $m) => $m['r']['data']['first_name'], $members);
		sort($names);
		return 'Spelers: ' . implode(', ', $names) . '. Trainers: ' . (implode(', ', $this->staff('write')) ?: 'nog geen') . '.' . ($young ? ' Van wie jonger is dan 18 lezen de ouders mee.' : '');
	}

	/** With whom a new chat can start. */
	public function start(array $me): array {
		$out = [];
		$has = function (array $m): bool {
			static $in = null;
			$in ??= array_flip($this->door->signed());
			return array_filter(Door::ways($m, false), static fn (string $w) => isset($in[$w])) !== [];
		};
		if (!isset($me['people'])) {
			$uid = substr($me['who'], 3);
			foreach ($this->members() as $id => $m) {
				$out[] = ['id' => "d:$id:$uid", 'name' => self::name($m), 'sub' => Mine::minor($m) ? ($this->safe($m) ? 'Een ouder leest mee' : null) : null, 'why' => $this->safe($m) ? null : 'Kan pas als een ouder met e-mailadres op de ledenkaart staat.'];
			}
		} else {
			foreach ($me['people'] as $m) {
				$young = Mine::minor($m);
				if (($m['is'] === 'self' || $young) && $this->safe($m)) {
					foreach ($this->staff('write') as $uid => $name) {
						$out[] = ['id' => 'd:' . $m['r']['uuid'] . ":$uid", 'name' => $name, 'sub' => 'Trainer' . (count($me['people']) > 1 || $m['is'] === 'parent' ? ', over ' . $m['r']['data']['first_name'] : ''), 'why' => null];
					}
				}
				if ($m['is'] === 'self' && !$young) {
					foreach ($this->members() as $id => $o) {
						if ($id !== $m['r']['uuid'] && $this->findable($o) && $has($o) && array_intersect($o['own'], $m['own']) === []) {
							$two = [$id, $m['r']['uuid']];
							sort($two);
							$out[] = ['id' => 'm:' . implode(':', $two), 'name' => self::name($o), 'sub' => 'Lid', 'why' => null];
						}
					}
				}
			}
		}
		usort($out, static fn (array $a, array $b) => strcasecmp($a['name'], $b['name']));
		return $out;
	}

	// --- to do ---------------------------------------------------------------------------------
	private static function object(string $id): string {
		return substr(hash('sha256', $id), 0, 40);
	}

	/** @param ?array{options: list<string>, many: bool} $poll answers to choose from: then the text is the question */
	public function say(array $me, string $id, string $text, ?array $poll = null): void {
		$text = trim(str_replace("\r\n", "\n", $text));
		if ($text === '' || mb_strlen($text) > self::MAX || !mb_check_encoding($text, 'UTF-8')) {
			throw new \InvalidArgumentException($text === '' ? 'Schrijf eerst een bericht.' : 'Een bericht kan hoogstens ' . self::MAX . ' tekens lang zijn.');
		}
		$rooms = $this->rooms();
		$r = $this->room($id, $me, $rooms) ?? throw new \InvalidArgumentException('Dit gesprek is er niet, of je zit er niet (meer) in.');
		if ($id[0] === 'm') {
			if ($this->stopped($id) !== null) {
				throw new \InvalidArgumentException('Dit gesprek is gestopt.');
			}
			if (!isset($this->last()[$id]) && !in_array($id, array_column($this->start($me), 'id'), true)) {
				throw new \InvalidArgumentException('Met dit lid kun je hier geen gesprek beginnen.');
			}
		}
		$asks = $poll === null ? null : $this->asks($me, $id, $poll);
		$q = $this->db->getQueryBuilder();
		$q->insert('ttcclub_chat')->values(($asks === null ? [] : ['poll' => $q->createNamedParameter($asks)]) + ['channel' => $q->createNamedParameter($id), 'author' => $q->createNamedParameter($me['who']), 'name' => $q->createNamedParameter(mb_substr($r['as'], 0, 200)), 'text' => $q->createNamedParameter($text), 'created_at' => self::int($q, Store::now())])->executeStatement();
		$new = $q->getLastInsertId();
		$this->seat($id, $me['who'], ['seen' => $new]);
		$this->told($me, $id, $r, $asks === null ? $text : 'Vraag: ' . $text);
	}

	// --- a question with answers to choose from ---
	/** Trainers and adults ask something in the chat of a group or team. */
	private function mayAsk(array $me, string $id): bool {
		return in_array($id[0], ['g', 't'], true) && (!isset($me['people']) || array_filter($me['people'], static fn (array $m) => $m['is'] === 'parent' || !Mine::minor($m)) !== []);
	}

	private function asks(array $me, string $id, array $poll): string {
		if (!$this->mayAsk($me, $id)) {
			throw new \InvalidArgumentException('Een vraag stellen kan alleen in het gesprek van een groep of ploeg, door een volwassene.');
		}
		$options = [];
		foreach (is_array($poll['options'] ?? null) ? $poll['options'] : [] as $o) {
			$o = is_string($o) ? Kit::text($o, 100, 'een antwoord') : null;
			if ($o !== null && !in_array($o, $options, true)) {
				$options[] = $o;
			}
		}
		if (count($options) < 2 || count($options) > 10) {
			throw new \InvalidArgumentException('Geef twee tot tien antwoorden.');
		}
		return json_encode(['options' => $options, 'many' => !empty($poll['many']), 'closed' => false, 'votes' => (object)[]], JSON_UNESCAPED_UNICODE);
	}

	/** Changes the poll of a message; two at the same moment both count. $f gets the poll and gives it back changed. */
	private function poll(array $me, int $id, callable $f): string {
		for ($try = 0; $try < 8; $try++) {
			$m = $this->message($id);
			$r = $m === null || $m['poll'] === null || $m['hidden_by'] !== null ? null : $this->room($m['channel'], $me, $this->rooms());
			if ($r === null) {
				throw new \InvalidArgumentException('Deze vraag is er niet meer.');
			}
			$q = $this->db->getQueryBuilder();
			$new = $f(json_decode($m['poll'], true), $r, $m);
			$new['votes'] = (object)$new['votes'];
			$q->update('ttcclub_chat')->set('poll', $q->createNamedParameter(json_encode($new, JSON_UNESCAPED_UNICODE)))->set('poll_rev', self::int($q, (int)$m['poll_rev'] + 1))
				->where($q->expr()->eq('id', self::int($q, $id)))->andWhere($q->expr()->eq('poll_rev', self::int($q, (int)$m['poll_rev'])));
			if ($q->executeStatement() === 1) {
				return $m['channel'];
			}
		}
		throw new \InvalidArgumentException('Iemand anders antwoordt nu ook. Probeer opnieuw.');
	}

	/** @param list<int> $picks none: takes the vote back. @return string the chat it is in */
	public function vote(array $me, int $id, array $picks): string {
		return $this->poll($me, $id, static function (array $p, array $r) use ($me, $picks): array {
			$picks = array_values(array_unique(array_filter($picks, static fn (mixed $n) => is_int($n) && isset($p['options'][$n]))));
			if ($p['closed'] || (!$p['many'] && count($picks) > 1)) {
				throw new \InvalidArgumentException($p['closed'] ? 'Deze vraag is afgesloten.' : 'Kies één antwoord.');
			}
			$p['votes'][$me['who']] = [$r['as'], $picks];
			if ($picks === []) {
				unset($p['votes'][$me['who']]);
			}
			return $p;
		});
	}

	/** Who asked it, or a trainer, ends it. */
	public function close(array $me, int $id): string {
		return $this->poll($me, $id, static fn (array $p, array $r, array $m) => !isset($me['people']) || $m['author'] === $me['who'] ? ['closed' => true] + $p : throw new \InvalidArgumentException('Alleen wie de vraag stelde, of een trainer, sluit ze af.'));
	}

	private static function shown(array $me, array $m): ?array {
		$p = $m['poll'] === null || $m['hidden_by'] !== null ? null : json_decode($m['poll'], true);
		return $p === null ? null : ['many' => $p['many'], 'closed' => $p['closed'], 'people' => count($p['votes']), 'may_close' => !$p['closed'] && (!isset($me['people']) || $m['author'] === $me['who']), 'mine' => $p['votes'][$me['who']][1] ?? [],
			'options' => array_map(static fn (string $o, int $n) => ['text' => $o, 'names' => array_values(array_map(static fn (array $v) => $v[0], array_filter($p['votes'], static fn (array $v) => in_array($n, $v[1], true))))], $p['options'], array_keys($p['options']))];
	}

	/** To everyone else in this chat, except who turned that off. A trainer hears of a group once they opened that chat. */
	private function told(array $me, string $id, array $r, string $text): void {
		$q = $this->db->getQueryBuilder();
		$seats = array_column($this->rows($q->select('*')->from('ttcclub_chat_seat')->where($q->expr()->eq('channel', $q->createNamedParameter($id)))), null, 'who');
		$quiet = array_keys(array_filter($seats, static fn (array $s) => (int)$s['muted'] === 1));
		$who = [];
		foreach ($r['players'] as $p) {
			$m = $this->members()[$p] ?? null;
			$who = $m === null ? $who : [...$who, ...Door::ways($m, Mine::minor($m))];
		}
		$title = in_array($id[0], ['g', 't'], true) ? $r['title'] : $r['as'];
		$this->notes->tell(array_values(array_diff($who, $quiet, [$me['who']])), $title, ($title === $r['as'] ? '' : $r['as'] . ': ') . $text, 'chat=' . $id, 'chat-' . self::object($id));
		$uids = [];
		foreach ($this->staff('write') as $uid => $name) {
			$k = 'nc:' . $uid;
			if ($k !== $me['who'] && !in_array($k, $quiet, true) && ($r['uid'] === (string)$uid || ($r['uid'] === null && $id[0] !== 'm' && isset($seats[$k])))) {
				$uids[] = (string)$uid;
			}
		}
		$this->notes->account($uids, 'chat', ['title' => $title, 'name' => $r['as'], 'text' => mb_substr($text, 0, 200)], 'chat/' . rawurlencode($id), self::object($id));
	}

	public function set(array $me, string $id, ?bool $muted, ?bool $stopped): void {
		$this->room($id, $me, $this->rooms()) ?? throw new \InvalidArgumentException('Dit gesprek is er niet, of je zit er niet (meer) in.');
		if ($stopped !== null && $id[0] !== 'm') {
			throw new \InvalidArgumentException('Alleen een gesprek tussen twee leden kun je stoppen.');
		}
		$this->seat($id, $me['who'], array_map('intval', array_filter(['muted' => $muted, 'stopped' => $stopped], static fn (?bool $v) => $v !== null)));
	}

	private function message(int $id): ?array {
		$q = $this->db->getQueryBuilder();
		return $this->rows($q->select('*')->from('ttcclub_chat')->where($q->expr()->eq('id', self::int($q, $id))))[0] ?? null;
	}

	private function mark(int $id, array $set): void {
		$q = $this->db->getQueryBuilder();
		$q->update('ttcclub_chat')->where($q->expr()->eq('id', self::int($q, $id)));
		foreach ($set as $k => $v) {
			$q->set($k, is_int($v) ? self::int($q, $v) : $q->createNamedParameter($v));
		}
		$q->executeStatement();
	}

	/** Anyone in a chat can have a message looked at. */
	public function report(array $me, int $id): void {
		$m = $this->message($id);
		if ($m === null || $this->room($m['channel'], $me, $this->rooms()) === null) {
			throw new \InvalidArgumentException('Dit bericht is er niet meer.');
		}
		$to = array_keys($this->staff('read'));
		if ($to === []) {
			throw new \InvalidArgumentException('De club duidde nog niemand aan om meldingen op te volgen. Spreek het bestuur aan.');
		}
		if ($m['reported_at'] === null) {
			$this->mark($id, ['reported_at' => Store::now(), 'settled' => 0]);
			$this->notes->account(array_map('strval', $to), 'report', [], 'chat/meldingen', 'report');
		}
	}

	/** What was reported and not dealt with yet: only those messages, not the chat around them. */
	public function reports(): array {
		$q = $this->db->getQueryBuilder();
		$rooms = $this->rooms();
		return array_map(function (array $m) use ($rooms) {
			$p = explode(':', $m['channel'], 3);
			$where = $rooms[$m['channel']]['title'] ?? match ($p[0]) {
				'd' => 'Trainer en speler', 'm' => 'Tussen twee leden', default => 'Een vroegere groep'
			};
			return ['id' => (int)$m['id'], 'where' => $where, 'name' => $m['name'], 'text' => $m['text'], 'at' => (int)$m['created_at'], 'hidden_by' => $m['hidden_by']];
		}, $this->rows($q->select('*')->from('ttcclub_chat')->where($q->expr()->isNotNull('reported_at'))->andWhere($q->expr()->eq('settled', self::int($q, 0)))->orderBy('id')));
	}

	/** @param bool $any who deals with reports hides what was reported; a trainer hides in the chats of groups and teams */
	public function hide(int $id, string $by, bool $trainer, bool $any): void {
		$m = $this->message($id);
		if ($m === null || !(($any && $m['reported_at'] !== null) || ($trainer && in_array($m['channel'][0], ['g', 't'], true)))) {
			throw new \InvalidArgumentException('Dit bericht kun je niet verbergen.');
		}
		$this->mark($id, ['hidden_by' => mb_substr($by, 0, 80)] + ($any ? ['settled' => 1] : []));
	}

	public function settle(int $id): void {
		$this->mark($id, ['settled' => 1]);
	}

	/** After a year a message is gone, and a chat with someone who is no member any more too. */
	public function purge(): void {
		$q = $this->db->getQueryBuilder();
		$q->delete('ttcclub_chat')->where($q->expr()->lt('created_at', self::int($q, Store::now() - 365 * self::DAY)))->executeStatement();
		$all = [];
		foreach ($this->store->records('player') as $r) {
			if ($r['deleted_at'] === null) {
				$all[$r['uuid']] = true;
			}
		}
		foreach (['ttcclub_chat', 'ttcclub_chat_seat'] as $table) {
			foreach ($this->rows($this->db->getQueryBuilder()->selectDistinct('channel')->from($table)) as $r) {
				$p = explode(':', $r['channel'], 3);
				$gone = match ($p[0]) {
					'd' => !isset($all[$p[1]]) || !$this->users->userExists($p[2]),
					'm' => !isset($all[$p[1]], $all[$p[2]]),
					'g' => $this->store->record('training_group', $p[1]) === null,
					default => $this->store->record('ic_team', $p[1]) === null,
				};
				if ($gone) {
					$q = $this->db->getQueryBuilder();
					$q->delete($table)->where($q->expr()->eq('channel', $q->createNamedParameter($r['channel'])))->executeStatement();
				}
			}
		}
		// Who left the club, or an address that is on no card any more: what they wrote in a group stays, without who it was.
		$there = [];
		foreach ($this->door->everyone() as $e) {
			$there += array_fill_keys($e['ids'], true);
		}
		$q = $this->db->getQueryBuilder();
		foreach ($this->rows($q->select('id', 'poll', 'poll_rev')->from('ttcclub_chat')->where($q->expr()->isNotNull('poll'))) as $r) {
			$p = json_decode($r['poll'], true);
			$votes = [];
			foreach ($p['votes'] as $who => $v) {
				$left = !str_starts_with((string)$who, 'gone') && (str_starts_with((string)$who, 'nc:') ? !$this->users->userExists(substr((string)$who, 3)) : !isset($there[$who]));
				$votes[$left ? 'gone' . bin2hex(random_bytes(4)) : $who] = $left ? ['Vroeger lid', $v[1]] : $v;
			}
			if ($votes !== $p['votes']) {
				$q = $this->db->getQueryBuilder();
				$q->update('ttcclub_chat')->set('poll', $q->createNamedParameter(json_encode(['votes' => (object)$votes] + $p, JSON_UNESCAPED_UNICODE)))->set('poll_rev', self::int($q, (int)$r['poll_rev'] + 1))
					->where($q->expr()->eq('id', self::int($q, (int)$r['id'])))->andWhere($q->expr()->eq('poll_rev', self::int($q, (int)$r['poll_rev'])))->executeStatement();
			}
		}
		$q = $this->db->getQueryBuilder();
		foreach ($this->rows($q->selectDistinct('author')->from('ttcclub_chat')->where($q->expr()->neq('author', $q->createNamedParameter('gone')))) as $r) {
			if (str_starts_with($r['author'], 'nc:') ? !$this->users->userExists(substr($r['author'], 3)) : !isset($there[$r['author']])) {
				$q = $this->db->getQueryBuilder();
				$q->update('ttcclub_chat')->set('author', $q->createNamedParameter('gone'))->set('name', $q->createNamedParameter('Vroeger lid'))->where($q->expr()->eq('author', $q->createNamedParameter($r['author'])))->executeStatement();
			}
		}
	}
}
