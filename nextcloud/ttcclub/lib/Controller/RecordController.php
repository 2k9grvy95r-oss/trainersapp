<?php
declare(strict_types=1);
namespace OCA\TtcClub\Controller;

use OCA\TtcClub\AppInfo\Application;
use OCA\TtcClub\Service\Access;
use OCA\TtcClub\Service\Away;
use OCA\TtcClub\Service\Books;
use OCA\TtcClub\Service\ClubRules;
use OCA\TtcClub\Service\Coach;
use OCA\TtcClub\Service\Dues;
use OCA\TtcClub\Service\Fields;
use OCA\TtcClub\Service\Home;
use OCA\TtcClub\Service\Orders;
use OCA\TtcClub\Service\Join;
use OCA\TtcClub\Service\Overview;
use OCA\TtcClub\Service\Own;
use OCA\TtcClub\Service\Remote;
use OCA\TtcClub\Service\RemoteException;
use OCA\TtcClub\Service\Sport;
use OCA\TtcClub\Service\Store;
use OCA\TtcClub\Service\Vttl;
use OCA\TtcClub\Service\Sync;
use OCA\TtcClub\Service\Tiles;
use OCA\TtcClub\Service\Told;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\FrontpageRoute;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\JSONResponse;
use OCP\IRequest;

/** The parts and their records, for who may see or change them. */
class RecordController extends Controller {
	public function __construct(
		IRequest $request,
		private Tiles $tiles,
		private Vttl $vttl,
		private Away $away,
		private Store $store,
		private Access $access,
		private Sync $sync,
		private Remote $remote,
		private Overview $overview,
		private Books $books,
		private Sport $sport,
		private Orders $orders,
		private ClubRules $rules,
		private Join $join,
		private Coach $coach,
		private Home $home,
	) {
		parent::__construct(Application::ID, $request);
	}

	private function no(string $text, int $status = Http::STATUS_FORBIDDEN): JSONResponse {
		return new JSONResponse(['error' => $text], $status);
	}

	/** Without the app, what it did by itself happens here: see Books. */
	private function follow(string $part, string $id, ?array $old, ?array $new, string $who): ?array {
		$new = $this->sport->check($part, $old, $new, $who);
		if (in_array($part, ['order_open', 'guest_open'], true) && $new !== null && empty($new['token'])) {
			$new['token'] = $this->orders->token();
		}
		if ($new === null && in_array($part, ['fin_entry', 'fin_move'], true)) {
			foreach (['expense_note' => 'een onkostennota'] + Dues::PARTS as $from => $what) {
				foreach ($this->store->part($from) === null ? [] : $this->store->records($from) as $r) {
					if ($r['deleted_at'] === null && ($r['data']['entry'] ?? null) === $id) {
						throw new \InvalidArgumentException("Deze boeking hoort bij $what. Zet die terug op niet betaald, dan verdwijnt de boeking vanzelf.");
					}
				}
			}
		}
		if ($part === 'applicant' && $new !== null) {
			$new['since'] ??= Books::today();
		}
		$this->rules->check($part, $id, $old, $new);
		if ($new === null && in_array($part, ['expense_note', 'order_in'], true) && ($old['status'] ?? '') === 'paid') {
			throw new \InvalidArgumentException('Dit is al betaald. Zet het eerst terug.');
		}
		return $this->store->alone() ? $this->books->apply($part, $id, $old, $new, $who) : $new;
	}

	/** The part when the user may do this, else null. */
	private function may(string $part, bool $write = false): ?array {
		$p = $this->store->part($part);
		$level = $p === null ? 'none' : $this->access->level($p);
		return $level === 'write' || (!$write && $level === 'read') ? $p : null;
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/start')]
	public function start(): JSONResponse {
		$parts = [];
		foreach ($this->store->parts() as $p) {
			$level = $this->access->level($p);
			if ($level !== 'none' && $p['parent'] === null) {
				$parts[] = ['part' => $p['part'], 'label' => $p['label'], 'level' => $level];
			}
		}
		return new JSONResponse(['parts' => $parts, 'admin' => $this->access->admin(), 'alone' => $this->store->alone(), 'tiles' => $this->tiles->list()]);
	}

	/** What stands on the start page of Club. */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/home')]
	public function home(): JSONResponse {
		return new Told($this->request, $this->home->get());
	}

	/** The widget on the dashboard; it only holds what this user may see. */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/widget')]
	public function widget(): JSONResponse {
		return new JSONResponse($this->overview->get());
	}

	/** What these widgets show; those that are not for this user are left out. */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/tiles')]
	public function tiles(string $ids = ''): JSONResponse {
		$out = [];
		foreach (array_slice(array_unique(explode(',', $ids)), 0, 40) as $id) {
			$tile = $this->tiles->get($id);
			$tile === null || $out[$id] = $tile;
		}
		return new JSONResponse((object)$out);
	}

	/** The favourites in another order, here and on the dashboard of Nextcloud. */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/tiles')]
	public function order(array $ids): JSONResponse {
		$this->tiles->order($ids);
		return new JSONResponse($this->tiles->list());
	}

	/** A favourite: on the dashboard of Nextcloud and on the start page here, or not any more. */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/tiles/{id}')]
	public function favourite(string $id, bool $on): JSONResponse {
		try {
			$this->tiles->favourite($id, $on);
		} catch (\InvalidArgumentException $e) {
			return $this->no($e->getMessage());
		}
		return new JSONResponse($this->tiles->list());
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/part/{part}')]
	public function show(string $part): JSONResponse {
		$p = $this->may($part);
		if ($p === null) {
			return $this->no('Je hebt geen toegang tot dit onderdeel.');
		}
		$write = $this->access->level($p) === 'write';
		$all = [];
		$bin = [];
		$live = [];
		$issues = $write ? $this->store->issues($part) : [];
		$children = $this->store->childParts($part);
		$season = $part === 'ic_team' ? $this->sport->season() : null;
		foreach ([$p, ...$children] as $one) {
			$owners = Fields::owners($one);
			$inside = ['source' => 1] + array_column(array_filter($one['fields'], static fn (array $f) => !empty($f['heavy'])), 'heavy', 'name');
			foreach ($this->store->records($one['part']) as $r) {
				if ($r['deleted_at'] === null && !$this->sport->shown($one['part'], $r, $live, $season)) {
					continue;
				}
				if ($r['deleted_at'] === null) {
					$all[$one['part']][] = ['id' => $r['uuid'], 'data' => array_diff_key($r['data'], $inside), 'waiting' => $r['dirty'] === 1, 'changed_at' => $r['changed_at'], 'changed_by' => $r['changed_by']];
				} elseif ($write && empty($one['rules']['forget']) && empty($one['key_fields']) && empty($r['data'][$one['rules']['keep'] ?? '']) && array_filter($owners, static fn (string $of, string $f) => !isset($live[$of][$r['data'][$f] ?? '']), ARRAY_FILTER_USE_BOTH) === []) {
					// What went together with its parent comes back together with it. A number in a table is just typed again.
					$bin[] = ['part' => $one['part'], 'id' => $r['uuid'], 'title' => $this->store->title($one, $r['data']), 'deleted_at' => $r['deleted_at'], 'changed_by' => $r['changed_by']];
				}
			}
			$live[$one['part']] = array_flip(array_column($all[$one['part']] ?? [], 'id'));
			if ($one !== $p && $write) {
				$issues = [...$issues, ...$this->store->issues($one['part'])];
			}
		}
		$wrong = array_values(array_filter([$p, ...$children], static fn (array $x) => $x['status'] !== 'ok'))[0] ?? $p;
		return new Told($this->request, [
			'part' => $part, 'label' => $p['label'], 'fields' => $p['fields'], 'led' => Store::led($p), 'own' => Own::has($p), 'status' => $wrong['status'], 'message' => $wrong['message'],
			'write' => $write && $p['direction'] === 'both', 'nodelete' => !empty($p['rules']['nodelete']), 'forget' => !empty($p['rules']['forget']), 'direction' => $p['direction'], 'names' => in_array($part, Sport::NAMES, true) ? (object)$this->sport->names() : null, 'records' => $all[$part] ?? [], 'bin' => $bin, 'issues' => $issues,
			'children' => (object)array_combine(array_column($children, 'part'), array_map(static fn (array $c) => ['part' => $c['part'], 'label' => $c['label'], 'fields' => $c['fields'], 'nodelete' => !empty($c['rules']['nodelete']), 'nocreate' => !empty($c['rules']['nocreate']), 'forget' => !empty($c['rules']['forget']), 'keep' => $c['rules']['keep'] ?? null, 'readonly' => !empty($c['rules']['readonly']),
				'records' => $all[$c['part']] ?? []], $children)),
		] + ($part === 'ic_team' ? ['federation' => $this->vttl->state()] : []) + (in_array($part, ['ic_team', 'training_group'], true) ? ['away' => $this->away->all()] : [])
			+ ($part === 'training_group' ? ['trials' => (object)$this->join->trainers()] : []) + ($part === 'clearance' ? ['trainers' => $this->sport->trainers()] : []) + ($part === 'applicant' ? ['form' => $this->join->get(), 'lessons' => $this->join->lessons()] : []) + ($part === 'account' ? ['coach' => $this->coach->choices()] : []), ['last_sync' => $p['last_sync']]);
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/part/{part}/record')]
	public function save(string $part, ?string $id = null, array $values = []): JSONResponse {
		$p = $this->may($part, true);
		if ($p === null || $p['direction'] !== 'both') {
			return $this->no('Je mag dit onderdeel hier niet wijzigen.');
		}
		try {
			$values = Fields::clean($p['fields'], $values);
			foreach ($p['fields'] as $f) {
				if ($f['type'] === 'ref' && isset($values[$f['name']]) && $this->store->part($f['part']) !== null) {
					$to = $this->store->record($f['part'], $values[$f['name']]);
					if ($to === null || $to['deleted_at'] !== null) {
						return $this->no($f['label'] . ' bestaat niet meer.', Http::STATUS_BAD_REQUEST);
					}
				}
			}
			$keys = $p['key_fields'] ?? [];
			$now = Store::now();
			$who = $this->access->name();
			if ($id === null) {
				if (!empty($p['rules']['nocreate'])) {
					return $this->no('Dit komt uit de app of van de bank. Je kunt het hier niet zelf toevoegen.');
				}
				foreach ($p['fields'] as $f) {
					$values[$f['name']] ??= $f['default'] ?? null;
					if (!empty($f['required']) && !isset($values[$f['name']])) {
						return $this->no('Vul ' . $f['label'] . ' in.', Http::STATUS_BAD_REQUEST);
					}
				}
				$data = Fields::pick($p['fields'], $values);
				Fields::compare($p['fields'], $data);
				$id = $keys === [] ? self::uuid() : Fields::keyId($keys, $data);
				$old = $keys === [] ? null : $this->store->record($part, $id);
				if ($old !== null) {
					if ($old['deleted_at'] !== null && !$this->store->restore($old, $who)) {
						return $this->no('Iemand anders wijzigt dit nu ook. Probeer opnieuw.', Http::STATUS_CONFLICT);
					}
					return $this->save($part, $id, $values);
				}
				$data = $this->store->atomic(function () use ($part, $p, $id, $data, $values, $now, $who): array {
					$data = $this->follow($part, $id, null, $data, $who);
					$this->store->addRecord(['part' => $part, 'uuid' => $id, 'data' => $data, 'times' => array_fill_keys(array_keys($values), $now), 'dirty' => (int)!Own::has($p), 'changed_at' => $now, 'changed_by' => $who]);
					return $data;
				});
				$this->store->log('cloud', $who, 'created', $part, $id, $this->store->title($p, $data));
				$this->sport->after($part, null, $data);
				return new JSONResponse(['id' => $id]);
			}
			$values = array_diff_key($values, array_flip($keys)); // these make the record what it is
			for ($try = 0; $try < 5; $try++) {
				$r = $this->store->record($part, $id);
				if ($r === null || $r['deleted_at'] !== null) {
					return $this->no('Dit bestaat niet meer.', Http::STATUS_NOT_FOUND);
				}
				$data = array_merge($r['data'], $values);
				Fields::compare($p['fields'], $data);
				$changes = Fields::changes($p['fields'], $r['data'], $data);
				if ($changes === []) {
					return new JSONResponse(['id' => $id]);
				}
				Fields::locked($p['fields'], $r['data'], $changes);
				try {
					$data = $this->store->atomic(function () use ($part, $p, $id, $r, $data, $changes, $now, $who): array {
						$data = $this->follow($part, $id, $r['data'], $data, $who);
						$times = array_merge($r['times'] ?? [], array_fill_keys(array_keys($changes), $now));
						if (!$this->store->setRecord($r, ['data' => $data, 'times' => $times, 'dirty' => (int)!Own::has($p), 'blocked' => 0, 'changed_at' => $now, 'changed_by' => $who])) {
							throw new \UnexpectedValueException();
						}
						return $data;
					});
				} catch (\UnexpectedValueException) {
					continue; // someone else wrote it meanwhile: look again
				}
				$changes = Fields::changes($p['fields'], $r['data'], $data);
				if ($part === 'member_card' && isset($changes['board']) && $this->store->alone()) {
					$this->sync->alone(); // the lists to choose someone of the board from
				}
				$this->store->closeRefused($part, $id);
				foreach ($this->store->decisions($part, $id) as $field => $i) {
					if (isset($changes[$field])) {
						$this->store->setIssue($i['id'], ['cloud' => $data[$field]]);
					}
				}
				$this->store->log('cloud', $who, 'changed', $part, $id, $this->store->title($p, $data), $changes);
				$this->sport->after($part, $r['data'], $data);
				$this->rules->after($part, $id, $r['data'], $data, $who);
				return new JSONResponse(['id' => $id]);
			}
			return $this->no('Iemand anders wijzigt dit nu ook. Probeer opnieuw.', Http::STATUS_CONFLICT);
		} catch (\InvalidArgumentException $e) {
			return $this->no($e->getMessage(), Http::STATUS_BAD_REQUEST);
		}
	}

	/**
	 * A new event like this one: the same time blocks, tasks, places, to-do list, menu, shifts and budget, on other days.
	 * Helpers, orders and bookings stay with the old one.
	 */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/event/{id}/copy', requirements: ['id' => '[0-9a-f-]{36}'])]
	public function copy(string $id, string $title, string $starts_on): JSONResponse {
		$e = $this->may('volunteer_event', true) === null ? null : $this->store->record('volunteer_event', $id);
		if ($e === null || $e['deleted_at'] !== null) {
			return $this->no('Dit evenement bestaat niet meer, of je mag het niet kopiëren.', Http::STATUS_NOT_FOUND);
		}
		$from = new \DateTimeImmutable($e['data']['starts_on']);
		$to = \DateTimeImmutable::createFromFormat('!Y-m-d', $starts_on);
		if ($to === false || $to->format('Y-m-d') !== $starts_on) {
			return $this->no('Kies een datum.', Http::STATUS_BAD_REQUEST);
		}
		$days = (int)$from->diff($to)->format('%r%a');
		$move = static fn (?string $d) => $d === null ? null : (new \DateTimeImmutable($d))->modify(sprintf('%+d days', $days))->format('Y-m-d');
		$d = $e['data'];
		$made = $this->save('volunteer_event', null, ['title' => $title, 'starts_on' => $starts_on, 'ends_on' => $move($d['ends_on'] ?? null), 'manager' => $d['manager'] ?? null, 'details' => $d['details'] ?? null, 'allow_when_full' => (bool)($d['allow_when_full'] ?? false), 'registration_open' => false, 'template' => false]);
		if ($made->getStatus() !== Http::STATUS_OK) {
			return $made;
		}
		$new = $made->getData()['id'];
		$ids = [];
		$lost = 0;
		foreach (['volunteer_slot', 'volunteer_task', 'volunteer_need', 'volunteer_todo', 'event_menu_item', 'event_order_shift', 'event_budget'] as $part) {
			$p = $this->may($part, true);
			foreach ($p === null ? [] : $this->store->records($part) as $r) {
				if ($r['deleted_at'] !== null || ($r['data']['event'] ?? null) !== $id) {
					continue;
				}
				$v = ['event' => $new] + $r['data'];
				if ($part === 'volunteer_slot') {
					$v['day'] = $move($v['day']);
				} elseif ($part === 'volunteer_need') {
					$v = ['slot' => $ids[$v['slot']] ?? '', 'task' => $ids[$v['task']] ?? ''] + $v;
				} elseif ($part === 'volunteer_todo') {
					$v['status'] = 'open';
				}
				$one = $this->save($part, null, $v);
				$one->getStatus() === Http::STATUS_OK ? $ids[$r['uuid']] = $one->getData()['id'] : $lost++;
			}
		}
		return new JSONResponse(['id' => $new, 'lost' => $lost]);
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/part/{part}/record/{id}/{todo}', requirements: ['todo' => 'delete|restore'])]
	public function bin(string $part, string $id, string $todo): JSONResponse {
		$p = $this->may($part, true);
		if ($p === null || $p['direction'] !== 'both') {
			return $this->no('Je mag dit onderdeel hier niet wijzigen.');
		}
		$delete = $todo === 'delete';
		if ($delete && !empty($p['rules']['nodelete'])) {
			return $this->no(!$this->store->alone() && (str_starts_with($part, 'volunteer') || str_starts_with($part, 'event')) ? 'Dit wis je in de app, omdat er ook inschrijvingen en bestellingen aan vasthangen.' : 'Dit blijft bewaard. Je kunt het niet wissen.');
		}
		foreach ($delete ? $this->store->childrenOf($part, $id) : [] as $child) {
			$its = $this->store->part($child['part']);
			if (!empty($its['rules']['readonly']) && !Own::has($its)) { // what only stands here goes along
				return $this->no('Er zijn hier al helpers ingeschreven. Haal die eerst weg in de app.', Http::STATUS_CONFLICT);
			}
		}
		foreach ($delete ? $this->store->parts() : [] as $other) {
			foreach (array_keys(Fields::holds($other), $part, true) as $field) {
				$used = count(array_filter($this->store->records($other['part']), static fn (array $r) => $r['deleted_at'] === null && ($r['data'][$field] ?? null) === $id));
				if ($used > 0) {
					return $this->no("Dit wordt nog gebruikt ({$other['label']}: $used). Kies daar eerst iets anders.", Http::STATUS_CONFLICT);
				}
			}
		}
		for ($try = 0; $try < 5; $try++) {
			$r = $this->store->record($part, $id);
			if ($r === null) {
				return $this->no('Dit bestaat niet meer.', Http::STATUS_NOT_FOUND);
			}
			if (($r['deleted_at'] !== null) === $delete) {
				return new JSONResponse(['id' => $id]);
			}
			if (!empty($r['data'][$p['rules']['keep'] ?? '']) && (!$delete || $r['base'] !== null || $this->store->alone())) {
				return $this->no($part === 'member_fee' ? 'Dit lidgeld is al betaald. Zet het eerst terug op te betalen.' : 'Dit is automatisch geboekt. Maak het ongedaan bij het afschrift, de telling of de betaling.');
			}
			if (!$delete && !empty($p['rules']['forget'])) {
				return $this->no('Dit wordt gewist en kan niet meer terug.');
			}
			if (!$delete && $this->store->goneParent($p, $r['data']) !== null) {
				return $this->no('Zet eerst terug waar dit bij hoort.', Http::STATUS_CONFLICT);
			}
			$who = $this->access->name();
			if (Own::has($p) && !empty($p['rules']['forget'])) { // the app does not know it: nothing to wait for
				try {
					$this->store->atomic(function () use ($part, $id, $r, $who): void {
						$this->follow($part, $id, $r['data'], null, $who);
						$this->store->forget($r);
					});
				} catch (\InvalidArgumentException $e) {
					return $this->no($e->getMessage(), Http::STATUS_CONFLICT);
				}
				$this->store->log('cloud', $who, 'deleted', $part, null, $p['label']);
				return new JSONResponse(['id' => $id]);
			}
			try {
				$done = $this->store->atomic(function () use ($delete, $part, $id, $r, $p, $who): bool {
					$this->follow($part, $id, $delete ? $r['data'] : null, $delete ? null : $r['data'], $who);
					return ($delete ? $this->remove([$r, ...$this->store->childrenOf($part, $id)], $who, !empty($p['rules']['forget'])) : $this->store->restore($r, $who))
						?: throw new \UnexpectedValueException();
				});
			} catch (\UnexpectedValueException) {
				continue;
			} catch (\InvalidArgumentException $e) {
				return $this->no($e->getMessage(), Http::STATUS_CONFLICT);
			}
			if ($done) {
				$this->store->log('cloud', $this->access->name(), $delete ? 'deleted' : 'restored', $part, $id, $this->store->title($p, $r['data']));
				return new JSONResponse(['id' => $id]);
			}
		}
		return $this->no('Iemand anders wijzigt dit nu ook. Probeer opnieuw.', Http::STATUS_CONFLICT);
	}

	/** The first one, and what belongs to it, at the same moment. $alone: the app takes the rest along by itself. */
	private function remove(array $records, string $who, bool $alone): bool {
		$now = Store::now();
		foreach ($records as $n => $r) {
			if ($r['deleted_at'] !== null) {
				continue;
			}
			$set = $this->store->setRecord($r, ['deleted_at' => $now, 'dirty' => (int)($n === 0 || !$alone), 'blocked' => 0, 'changed_at' => $now, 'changed_by' => $who]);
			if (!$set && $n === 0) {
				return false;
			}
			$this->store->closeRefused($r['part'], $r['uuid']);
			foreach ($this->store->decisions($r['part'], $r['uuid']) as $i) {
				$this->store->closeIssue($i['id'], $who);
			}
		}
		return true;
	}

	/** Settles one point of attention: keep it as it is, or take the value of one side. */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/issue/{id}')]
	public function settle(int $id, string $take): JSONResponse {
		$i = $this->store->issue($id);
		$p = $i === null ? null : $this->may($i['part'], true);
		if ($p === null || !$i['is_open']) {
			return $this->no('Dit punt is al afgehandeld.', Http::STATUS_NOT_FOUND);
		}
		$choose = in_array($i['kind'], ['decide', 'double'], true);
		if (!in_array($take, $choose ? ['cloud', 'app', 'keep'] : ['keep'], true) || ($i['kind'] === 'decide' && $take === 'keep')) {
			return $this->no('Kies een van de twee waarden.', Http::STATUS_BAD_REQUEST);
		}
		if ($take !== 'keep' && $p['direction'] !== 'both') {
			return $this->no('Dit onderdeel wijzig je in de app.');
		}
		$who = $this->access->name();
		for ($try = 0; $take !== 'keep' && $try < 5; $try++) {
			$r = $this->store->record($i['part'], $i['uuid']);
			if ($r === null || $r['deleted_at'] !== null) {
				break;
			}
			$data = array_merge($r['data'], [$i['field'] => $i[$take]]);
			$changes = Fields::changes($p['fields'], $r['data'], $data);
			$dirty = $r['base'] === null || Fields::changes($p['fields'], $r['base'], $data) !== [];
			$now = Store::now();
			if ($this->store->setRecord($r, ['data' => $data, 'times' => array_merge($r['times'] ?? [], [$i['field'] => $now]), 'dirty' => (int)$dirty, 'changed_at' => $now, 'changed_by' => $who])) {
				$this->store->log('cloud', $who, 'decided', $i['part'], $i['uuid'], $i['title'], $changes);
				break;
			}
			if ($try === 4) {
				return $this->no('Iemand anders wijzigt dit nu ook. Probeer opnieuw.', Http::STATUS_CONFLICT);
			}
		}
		$this->store->closeIssue($id, $who);
		return new JSONResponse(['ok' => true]);
	}

	/** Right after a change, or when someone opens a part: do not wait for the next five minutes. */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/part/{part}/sync')]
	public function sync(string $part): JSONResponse {
		$p = $this->may($part);
		if ($p === null) {
			return $this->no('Je hebt geen toegang tot dit onderdeel.');
		}
		// Reading alone asks the app at most once every 30 seconds.
		if ($this->remote->connected() && $p['status'] !== 'changed'
			&& (array_filter([$p, ...$this->store->childParts($part)], fn (array $x) => $this->store->dirty($x['part']) !== []) !== [] || ($p['last_sync'] ?? 0) < Store::now() - 30000)) {
			$this->update($part, 8);
		}
		return $this->show($part);
	}

	/** What was changed here may change another part in the app (a line that is booked): that one once more. */
	private function update(string $part, int $timeout): void {
		$more = [];
		foreach ([$this->store->part($part), ...$this->store->childParts($part)] as $x) {
			if (!empty($x['rules']['touches']) && $this->store->dirty($x['part']) !== []) {
				$more[$x['rules']['touches']] = true;
			}
		}
		$this->sync->part($part, $timeout);
		foreach (array_keys($more) as $name) {
			$this->sync->part($name, $timeout);
		}
	}

	/** Reads the export of a bank: the app finds the fees and orders in it, the rest is booked here. */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/bank')]
	public function bank(string $csv): JSONResponse {
		$p = $this->may('bank_line', true);
		if ($p === null || $p['direction'] !== 'both') {
			return $this->no('Je mag hier geen afschrift inlezen.');
		}
		if ($this->store->alone()) {
			return $this->no('Kies het CODA-bestand van je bank. Een CSV-afschrift lezen kon alleen met de Tafeltennis App.', Http::STATUS_BAD_REQUEST);
		}
		if (strlen($csv) > 2000000) {
			return $this->no('Dit bestand is te groot.', Http::STATUS_BAD_REQUEST);
		}
		try {
			$a = $this->remote->call('bank', ['csv' => $csv], 40);
		} catch (RemoteException $e) {
			return $this->no($e->getMessage(), Http::STATUS_BAD_REQUEST);
		}
		$this->store->log('cloud', $this->access->name(), 'bank', 'bank_line', null, (int)$a['new'] . ' nieuwe regels, ' . (int)$a['matched'] . ' automatisch geboekt');
		$this->sync->part($p['parent'], 15);
		return new JSONResponse(['new' => (int)$a['new'], 'matched' => (int)$a['matched']]);
	}

	/**
	 * What was decided for the lines of a CODA statement of one account, in one go: all of it or nothing. Each row is a line of the bank with
	 * do = book (a new booking, with the other half when the money moved between two own accounts), known (it was booked already) or skip.
	 * A line that was dealt with before is left alone, so sending the same statement twice changes nothing.
	 */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/statement')]
	public function statement(string $account, string $iban, string $until, int $balance, array $rows): JSONResponse {
		$parts = [];
		foreach (['fin_category', 'fin_bank', 'fin_entry', 'fin_move', 'fin_account'] as $name) {
			$parts[$name] = $this->may($name, true);
			if ($parts[$name] === null || $parts[$name]['direction'] !== 'both') {
				return $this->no('Je mag hier geen afschrift inlezen.');
			}
		}
		if (count($rows) > 5000) {
			return $this->no('Lees hoogstens 5000 verrichtingen tegelijk in.', Http::STATUS_BAD_REQUEST);
		}
		$alive = fn (string $part, mixed $id): ?array => is_string($id) && ($r = $this->store->record($part, $id)) !== null && $r['deleted_at'] === null ? $r : null;
		$accounts = array_values(array_filter($this->store->records('fin_account'), static fn (array $r) => $r['deleted_at'] === null));
		$of = static fn (string $id): ?array => array_values(array_filter($accounts, static fn (array $r) => ($r['data']['journal'] === 'own' ? $r['uuid'] : $r['data']['journal']) === $id))[0] ?? null;
		$known = static fn (string $id): bool => in_array($id, ['bank', 'cash'], true) || $of($id) !== null;
		$cats = [];
		foreach ($this->store->records('fin_category') as $c) {
			if ($c['deleted_at'] === null) {
				$cats[$c['uuid']] = $c['data']['kind'];
			}
		}
		// A booking on any account: which part it goes to, and what is in it.
		$booking = static function (string $id, array $row, int $cents, mixed $category, mixed $text) use ($parts, $of, $cats): array {
			$kind = $cents > 0 ? 'income' : 'expense';
			$part = in_array($id, ['bank', 'cash'], true) ? 'fin_entry' : 'fin_move';
			$from = $of($id)['data'] ?? null;
			if ($id !== 'bank' && !empty($from['start_on']) && $row['date'] < $from['start_on']) {
				throw new \InvalidArgumentException($from['name'] . ' begint hier pas op ' . date('d/m/Y', strtotime($from['start_on'])) . '.');
			}
			if (!in_array($category, [null, ''], true) && ($cats[$category] ?? null) !== $kind) {
				throw new \InvalidArgumentException('Deze categorie bestaat niet meer.');
			}
			$data = Fields::clean($parts[$part]['fields'], ['account' => $id, 'description' => $text, 'entry_date' => $row['date'], 'kind' => $kind, 'amount_cents' => abs($cents), 'category' => $category]);
			if (empty($data['description'])) {
				throw new \InvalidArgumentException('Vul een omschrijving in.');
			}
			return [$part, Fields::pick($parts[$part]['fields'], $data)];
		};
		$todo = [];
		try {
			$iban = strtoupper(preg_replace('/\s+/', '', $iban));
			$last = Fields::clean($parts['fin_account']['fields'], ['iban' => $iban, 'checked_on' => $until, 'checked_cents' => $balance]);
			if (!$known($account) || $iban === '' || empty($last['checked_on'])) {
				throw new \InvalidArgumentException('Kies bij welke rekening dit afschrift hoort.');
			}
			foreach ($accounts as $a) {
				if (($a['data']['iban'] ?? null) === $iban && $a !== $of($account)) {
					throw new \InvalidArgumentException('Dit rekeningnummer hoort bij ' . $a['data']['name'] . '.');
				}
			}
			foreach (array_values($rows) as $i => $row) {
				$do = is_array($row) ? $row['do'] ?? null : null;
				if (!in_array($do, ['book', 'known', 'skip'], true)) {
					throw new \InvalidArgumentException('Verrichting ' . ($i + 1) . ' is ongeldig.');
				}
				try {
					$line = Fields::pick($parts['fin_bank']['fields'], Fields::clean($parts['fin_bank']['fields'], ['account' => $account, 'ref' => $row['ref'] ?? '', 'booked_on' => $row['date'] ?? '', 'amount_cents' => $row['amount'] ?? null,
						'counterparty' => $row['name'] ?? null, 'message' => $row['message'] ?? null, 'status' => $do === 'skip' ? 'skipped' : 'booked', 'entry' => $do === 'known' ? $row['entry'] ?? null : null]));
					$cents = $line['amount_cents'];
					$new = [];
					$fee = $wait = $order = null;
					if ($do === 'known' && $alive('fin_entry', $line['entry']) === null && $alive('fin_move', $line['entry']) === null) {
						throw new \InvalidArgumentException('De boeking hiervan is intussen gewist. Lees het afschrift opnieuw in.');
					}
					if ($do === 'book') {
						if ($cents === 0) {
							throw new \InvalidArgumentException('Het bedrag is nul.');
						}
						$new[] = $booking($account, $row, $cents, $row['category'] ?? null, $row['text'] ?? '');
						$other = $row['other'] ?? null;
						if ($other) {
							if ($other === $account || !is_string($other) || !$known($other)) {
								throw new \InvalidArgumentException('Kies een andere eigen rekening.');
							}
							$new[] = $booking($other, $row, -$cents, $row['other_category'] ?? null, $row['other_text'] ?? '');
						}
						if (!empty($row['line'])) { // it waits already in the list of the bank: then that line is booked
							$wait = $alive('bank_line', $row['line']);
							if ($account !== 'bank' || $this->may('bank_line', true) === null || $wait === null || $wait['data']['status'] !== 'open' || $wait['data']['amount_cents'] !== $cents) {
								throw new \InvalidArgumentException('Deze regel is intussen al geboekt. Lees het afschrift opnieuw in.');
							}
						}
						if (is_string($row['fee'] ?? null) && str_contains($row['fee'], ':')) {
							$order = $this->rules->due($row['fee'], $alive);
							if ($account !== 'bank' || $other || $order === null || $this->may($order[0], true) === null || $order[1]['data']['total_cents'] !== $cents) {
								throw new \InvalidArgumentException('Deze bestelling is intussen al betaald of gewijzigd. Lees het afschrift opnieuw in.');
							}
							$new[0][1]['event'] = $order[1]['data']['event'] ?? null;
						} elseif (!empty($row['fee'])) {
							$fee = $alive('member_fee', $row['fee']);
							if ($account !== 'bank' || $other || $this->may('member_fee', true) === null || $fee === null || $fee['data']['state'] !== 'open' || $fee['data']['amount_cents'] - ($fee['data']['paid_cents'] ?? 0) !== $cents) {
								throw new \InvalidArgumentException('Dit lidgeld is intussen al betaald of gewijzigd. Lees het afschrift opnieuw in.');
							}
						}
					}
				} catch (\InvalidArgumentException $e) {
					throw new \InvalidArgumentException('Verrichting van ' . ($row['date'] ?? '?') . ' (' . number_format((int)($row['amount'] ?? 0) / 100, 2, ',', '.') . '): ' . $e->getMessage());
				}
				$todo[Fields::keyId(['account', 'ref'], $line)] = [$line, $new, $wait, $fee, $order];
			}
		} catch (\InvalidArgumentException $e) {
			return $this->no($e->getMessage() . ' Er is niets geboekt.', Http::STATUS_BAD_REQUEST);
		}
		$now = Store::now();
		$who = $this->access->name();
		$count = ['booked' => 0, 'skipped' => 0, 'known' => 0, 'before' => 0];
		$fees = false;
		$work = function () use ($todo, $account, $last, $of, $alive, $now, $who, &$count, &$fees): void {
			$put = function (string $part, array $data, bool $app) use ($now, $who): string {
				$id = self::uuid();
				$this->store->addRecord(['part' => $part, 'uuid' => $id, 'data' => $data, 'times' => array_fill_keys(array_keys($data), $now), 'dirty' => (int)$app, 'changed_at' => $now, 'changed_by' => $who]);
				return $id;
			};
			$set = fn (array $r, array $values): bool => $this->store->setRecord($r, ['data' => $this->follow($r['part'], $r['uuid'], $r['data'], array_merge($r['data'], $values), $who), 'times' => array_merge($r['times'] ?? [], array_fill_keys(array_keys($values), $now)), 'dirty' => 1, 'blocked' => 0, 'changed_at' => $now, 'changed_by' => $who]);
			foreach ($todo as $id => [$line, $new, $wait, $fee, $order]) {
				$old = $this->store->record('fin_bank', $id);
				if ($old !== null && $old['deleted_at'] === null && ($line['status'] === 'skipped' || ($old['data']['status'] === 'booked'
					&& (empty($old['data']['entry']) || $alive('fin_entry', $old['data']['entry']) !== null || $alive('fin_move', $old['data']['entry']) !== null)))) {
					$count['before']++;
					continue;
				}
				foreach ($new as $n => [$part, $data]) {
					if ($n === 0 && $wait !== null) {
						if (!$set($wait, ['status' => 'booked', 'category' => $data['category'], 'description' => $data['description']])) {
							throw new \UnexpectedValueException();
						}
					} elseif ($n > 0 || $fee === null) { // the app books a fee itself, when it is paid
						$made = $put($part, $data, $part === 'fin_entry');
						$line['entry'] ??= $n === 0 ? $made : null;
					}
				}
				if ($fee !== null) {
					$fees = true;
					if (!$set($fee, ['state' => $wait === null ? 'paid' : 'booked', 'paid_on' => $line['booked_on']])) {
						throw new \UnexpectedValueException();
					}
					$line['entry'] ??= $this->books->of('member_fee:' . $fee['uuid']);
				}
				if ($order !== null) {
					$this->rules->paid($order[0], $order[1]['uuid'], $line['booked_on'], $line['entry'] ?? null, $who);
				}
				$count[$line['status'] === 'skipped' ? 'skipped' : ($new === [] ? 'known' : 'booked')]++;
				if ($old === null) {
					$this->store->addRecord(['part' => 'fin_bank', 'uuid' => $id, 'data' => $line, 'changed_at' => $now, 'changed_by' => $who]);
				} elseif (!$this->store->setRecord($old, ['data' => $line, 'deleted_at' => null, 'changed_at' => $now, 'changed_by' => $who])) {
					throw new \UnexpectedValueException();
				}
			}
			$a = $of($account);
			if ($a === null) {
				$this->store->addRecord(['part' => 'fin_account', 'uuid' => self::uuid(), 'data' => ['name' => $account === 'bank' ? 'Bank' : 'Kas', 'journal' => $account, 'bank' => null, 'start_on' => null, 'start_cents' => null] + $last, 'changed_at' => $now, 'changed_by' => $who]);
			} elseif (!$this->store->setRecord($a, ['data' => array_merge($a['data'], ($a['data']['checked_on'] ?? '') <= $last['checked_on'] ? $last : ['iban' => $last['iban']]), 'changed_at' => $now, 'changed_by' => $who])) {
				throw new \UnexpectedValueException();
			}
			$this->store->log('cloud', $who, 'bank', 'fin_bank', null, ($a['data']['name'] ?? $account) . ': ' . $count['booked'] . ' geboekt, ' . $count['skipped'] . ' niet geboekt');
		};
		try {
			$this->store->atomic($work);
		} catch (\UnexpectedValueException) {
			return $this->no('Iemand anders wijzigt dit nu ook. Er is niets geboekt. Probeer opnieuw.', Http::STATUS_CONFLICT);
		} catch (\InvalidArgumentException $e) {
			return $this->no($e->getMessage() . ' Er is niets geboekt.', Http::STATUS_BAD_REQUEST);
		}
		if ($fees && !$this->store->alone()) {
			$this->update('player', 15);
		}
		return new JSONResponse($count);
	}

	/**
	 * Takes over an earlier journal: rows of [date, description, category, account, income, expense] in cents.
	 * All of it or nothing. What is in the journal already stays out, so the same file can be read twice.
	 */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/journal')]
	public function journal(array $rows): JSONResponse {
		$top = $this->may('fin_category', true);
		$p = $this->may('fin_entry', true);
		if ($top === null || $p === null || $p['direction'] !== 'both') {
			return $this->no('Je mag hier geen dagboek inlezen.');
		}
		if ($rows === [] || count($rows) > 5000) {
			return $this->no('Lees tussen 1 en 5000 boekingen in.', Http::STATUS_BAD_REQUEST);
		}
		$cats = [];
		foreach ($this->store->records('fin_category') as $c) {
			if ($c['deleted_at'] === null) {
				$cats[$c['data']['kind']][mb_strtolower($c['data']['name'])] = $c['uuid'];
			}
		}
		$key = static fn (array $d): string => implode('|', [$d['entry_date'], $d['kind'], $d['amount_cents'], $d['account'], mb_strtolower($d['description'])]);
		$there = [];
		foreach ($this->store->records('fin_entry') as $e) {
			if ($e['deleted_at'] === null) {
				$k = $key($e['data']);
				$there[$k] = ($there[$k] ?? 0) + 1;
			}
		}
		$add = [];
		$known = 0;
		foreach (array_values($rows) as $i => $row) {
			try {
				if (!is_array($row) || (($row['income'] ?? '') === '') === (($row['expense'] ?? '') === '')) {
					throw new \InvalidArgumentException('Vul een inkomst of een uitgave in, niet allebei.');
				}
				$kind = ($row['income'] ?? '') !== '' ? 'income' : 'expense';
				$data = Fields::pick($p['fields'], Fields::clean($p['fields'], ['entry_date' => $row['date'] ?? '', 'description' => $row['description'] ?? '',
					'kind' => $kind, 'amount_cents' => $row[$kind], 'account' => $row['account'] ?? 'bank']));
				$category = $row['category'] ?? '';
				$name = $category === '' ? '' : Fields::clean($top['fields'], ['name' => $category])['name'];
			} catch (\InvalidArgumentException $e) {
				return $this->no('Boeking ' . ($i + 1) . ': ' . $e->getMessage() . ' Er is niets ingelezen.', Http::STATUS_BAD_REQUEST);
			}
			$k = $key($data);
			if (($there[$k] ?? 0) > 0) {
				$there[$k]--;
				$known++;
				continue;
			}
			$add[] = [$data, $kind, (string)$name];
		}
		$now = Store::now();
		$who = $this->access->name();
		$this->store->atomic(function () use ($add, $cats, $top, $now, $who): void {
			$put = function (string $part, array $data) use ($now, $who): string {
				$id = self::uuid();
				$this->store->addRecord(['part' => $part, 'uuid' => $id, 'data' => $data, 'times' => array_fill_keys(array_keys($data), $now), 'dirty' => 1, 'changed_at' => $now, 'changed_by' => $who]);
				return $id;
			};
			foreach ($add as [$data, $kind, $name]) {
				if ($name !== '') {
					$low = mb_strtolower($name);
					$cats[$kind][$low] ??= $put('fin_category', Fields::pick($top['fields'], ['name' => $name, 'kind' => $kind, 'sort' => 50]));
					$data['category'] = $cats[$kind][$low];
				}
				$put('fin_entry', $data);
			}
			$this->store->log('cloud', $who, 'journal', 'fin_entry', null, count($add) . ' boekingen');
		});
		return new JSONResponse(['new' => count($add), 'known' => $known]);
	}

	/**
	 * Takes over the members of an earlier list: rows of ['player' => fields, 'card' => fields]. Finds who is here already
	 * by federation number, then by name and birth date; for those it only fills what is still empty. $dry = only look.
	 */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/members')]
	public function members(array $rows, bool $dry = true): JSONResponse {
		$p = $this->may('player', true);
		$c = $this->may('member_card', true);
		if ($p === null || $c === null || $p['direction'] !== 'both') {
			return $this->no('Je mag hier geen leden inlezen.');
		}
		if ($rows === [] || count($rows) > 2000) {
			return $this->no('Lees tussen 1 en 2000 leden in.', Http::STATUS_BAD_REQUEST);
		}
		$name = static fn (array $d): string => self::plain(($d['last_name'] ?? '') . ' ' . ($d['first_name'] ?? ''));
		$here = array_values(array_filter($this->store->records('player'), static fn (array $r) => $r['deleted_at'] === null));
		$skipped = [];
		$todo = [];
		$used = [];
		$doubt = [];
		foreach (array_values($rows) as $i => $row) {
			$who = trim(($row['player']['last_name'] ?? '') . ' ' . ($row['player']['first_name'] ?? ''));
			// One value that is wrong does not stop the rest.
			$clean = static function (array $fields, mixed $in) use (&$skipped, $who, $i): array {
				$out = [];
				foreach ($fields as $f) {
					if ($f['type'] !== 'ref' && $f['name'] !== 'login_email' && is_array($in) && !in_array($in[$f['name']] ?? null, [null, ''], true)) {
						try {
							$out += Fields::clean([$f], $in);
						} catch (\InvalidArgumentException $e) {
							$skipped[] = ($who ?: 'Rij ' . ($i + 1)) . ': ' . $e->getMessage();
						}
					}
				}
				return $out;
			};
			$data = $clean($p['fields'], $row['player'] ?? null);
			$card = $clean($c['fields'], $row['card'] ?? null);
			if (empty($data['last_name']) || empty($data['first_name'])) {
				$skipped[] = ($who ?: 'Rij ' . ($i + 1)) . ': naam of voornaam ontbreekt, dit lid is overgeslagen.';
				continue;
			}
			$number = $data['member_number'] ?? null;
			$match = $number === null ? [] : array_filter($here, static fn (array $r) => $r['data']['member_number'] === $number);
			if ($match === []) {
				$same = array_filter($here, static fn (array $r) => $name($r['data']) === $name($data) && ($number === null || $r['data']['member_number'] === null));
				$birth = $data['birth_date'] ?? null;
				$match = $birth === null ? $same : array_filter($same, static fn (array $r) => in_array($r['data']['birth_date'], [$birth, null], true));
			}
			$match = array_values(array_filter($match, static fn (array $r) => !isset($used[$r['uuid']])));
			if (count($match) > 1) {
				$doubt[] = $who;
				continue;
			}
			if ($match !== []) {
				$used[$match[0]['uuid']] = true;
			}
			$todo[] = [$match[0] ?? null, $data, $card];
		}
		$new = count(array_filter($todo, static fn (array $t) => $t[0] === null));
		$missing = array_values(array_map(static fn (array $r) => $r['data']['last_name'] . ' ' . $r['data']['first_name'],
			array_filter($here, static fn (array $r) => !empty($r['data']['active']) && !isset($used[$r['uuid']]))));
		$answer = ['new' => $new, 'known' => count($todo) - $new, 'names' => array_values(array_map(static fn (array $t) => $t[1]['last_name'] . ' ' . $t[1]['first_name'], array_filter($todo, static fn (array $t) => $t[0] === null))),
			'missing' => $missing, 'doubt' => $doubt, 'skipped' => $skipped];
		if ($dry) {
			return new JSONResponse($answer);
		}
		$now = Store::now();
		$who = $this->access->name();
		$fill = static fn (array $old, array $in): array => array_filter($in, static fn (mixed $v, string $k) => ($old[$k] ?? null) === null || $old[$k] === '' || $old[$k] === false, ARRAY_FILTER_USE_BOTH);
		$this->store->atomic(function () use ($todo, $p, $c, $now, $who, $fill): void {
			foreach ($todo as [$r, $data, $card]) {
				if ($r === null) {
					$id = self::uuid();
					$data += ['active' => true];
					$this->store->addRecord(['part' => 'player', 'uuid' => $id, 'data' => $this->store->alone() ? Books::member(Fields::pick($p['fields'], $data)) : Fields::pick($p['fields'], $data), 'times' => array_fill_keys(array_keys($data), $now), 'dirty' => 1, 'changed_at' => $now, 'changed_by' => $who]);
				} else {
					$id = $r['uuid'];
					$add = $fill($r['data'], array_intersect_key($data, ['birth_date' => 1, 'member_number' => 1, 'ranking' => 1]));
					if ($add !== []) {
						$this->store->setRecord($r, ['data' => array_merge($r['data'], $add), 'times' => array_merge($r['times'] ?? [], array_fill_keys(array_keys($add), $now)), 'dirty' => 1, 'blocked' => 0, 'changed_at' => $now, 'changed_by' => $who]);
					}
				}
				$key = Fields::keyId(['player'], ['player' => $id]);
				$old = $this->store->record('member_card', $key);
				if ($old === null) {
					$this->store->addRecord(['part' => 'member_card', 'uuid' => $key, 'data' => Fields::pick($c['fields'], ['player' => $id] + $card), 'changed_at' => $now, 'changed_by' => $who]);
				} elseif (($add = $fill($old['data'], $card)) !== []) {
					$this->store->setRecord($old, ['data' => array_merge($old['data'], $add), 'changed_at' => $now, 'changed_by' => $who]);
				}
			}
			$this->store->log('cloud', $who, 'members', 'player', null, count($todo) . ' leden');
		});
		return new JSONResponse($answer);
	}

	/** As members(), for those who left: into their own list, never to the app. Who is still among the members is left out. */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/past')]
	public function past(array $rows, bool $dry = true): JSONResponse {
		$p = $this->may('member_past', true);
		if ($p === null) {
			return $this->no('Je mag hier geen oud-leden inlezen.');
		}
		if ($rows === [] || count($rows) > 2000) {
			return $this->no('Lees tussen 1 en 2000 oud-leden in.', Http::STATUS_BAD_REQUEST);
		}
		$name = static fn (array $d): string => self::plain(($d['last_name'] ?? '') . ' ' . ($d['first_name'] ?? ''));
		$same = static function (array $a, array $b) use ($name): bool {
			if (isset($a['member_number'], $b['member_number'])) {
				return $a['member_number'] === $b['member_number'];
			}
			return $name($a) === $name($b) && (!isset($a['birth_date'], $b['birth_date']) || $a['birth_date'] === $b['birth_date']);
		};
		$live = fn (string $part): array => array_values(array_filter($this->store->records($part), static fn (array $r) => $r['deleted_at'] === null));
		$here = $live('member_past');
		$members = array_filter($live('player'), static fn (array $r) => !empty($r['data']['active']));
		$skipped = $member = $doubt = $new = $fill = $used = [];
		foreach (array_values($rows) as $i => $row) {
			$in = array_merge(is_array($row['card'] ?? null) ? $row['card'] : [], is_array($row['player'] ?? null) ? $row['player'] : []);
			$who = trim(($in['last_name'] ?? '') . ' ' . ($in['first_name'] ?? '')) ?: 'Rij ' . ($i + 1);
			$data = [];
			foreach ($p['fields'] as $f) {
				if (!in_array($in[$f['name']] ?? null, [null, ''], true)) {
					try {
						$data += Fields::clean([$f], $in);
					} catch (\InvalidArgumentException $e) {
						$skipped[] = $who . ': ' . $e->getMessage();
					}
				}
			}
			if (empty($data['last_name']) || empty($data['first_name'])) {
				$skipped[] = $who . ': naam of voornaam ontbreekt, overgeslagen.';
				continue;
			}
			if (array_filter($members, static fn (array $r) => $same($r['data'], $data)) !== []) {
				$member[] = $who;
				continue;
			}
			$match = array_values(array_filter($here, static fn (array $r) => $same($r['data'], $data)));
			if (count($match) > 1 || isset($used[$match[0]['uuid'] ?? '']) || array_filter($new, static fn (array $d) => $same($d, $data)) !== []) {
				$doubt[] = $who;
			} elseif ($match === []) {
				$new[] = $data;
			} else {
				$used[$match[0]['uuid']] = true;
				$fill[] = [$match[0], array_filter($data, static fn (mixed $v, string $k) => ($match[0]['data'][$k] ?? null) === null, ARRAY_FILTER_USE_BOTH)];
			}
		}
		if (!$dry) {
			$now = Store::now();
			$by = $this->access->name();
			$this->store->atomic(function () use ($p, $new, $fill, $now, $by): void {
				foreach ($new as $data) {
					$this->store->addRecord(['part' => 'member_past', 'uuid' => self::uuid(), 'data' => Fields::pick($p['fields'], $data), 'changed_at' => $now, 'changed_by' => $by]);
				}
				foreach ($fill as [$r, $add]) {
					if ($add !== []) {
						$this->store->setRecord($r, ['data' => array_merge($r['data'], $add), 'changed_at' => $now, 'changed_by' => $by]);
					}
				}
				$this->store->log('cloud', $by, 'members', 'member_past', null, count($new) + count($fill) . ' oud-leden');
			});
		}
		return new JSONResponse(['new' => count($new), 'known' => count($fill), 'names' => array_map(static fn (array $d) => $d['last_name'] . ' ' . $d['first_name'], $new),
			'member' => $member, 'doubt' => $doubt, 'skipped' => $skipped]);
	}

	/** A member who stops: with card and parents to the members of the past, and not active any more in the app. */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/leave')]
	public function leave(string $id, ?string $left_on = null): JSONResponse {
		$p = $this->may('player', true);
		$past = $this->may('member_past', true);
		$r = $this->store->record('player', $id);
		if ($p === null || $past === null || $p['direction'] !== 'both') {
			return $this->no('Je mag leden hier niet naar de oud-leden verhuizen.');
		}
		if ($r === null || $r['deleted_at'] !== null) {
			return $this->no('Dit lid bestaat niet meer.', Http::STATUS_NOT_FOUND);
		}
		$family = array_values(array_filter($this->store->childrenOf('player', $id), static fn (array $c) => $c['deleted_at'] === null));
		$card = array_values(array_filter($family, static fn (array $c) => $c['part'] === 'member_card'))[0] ?? null;
		$from = array_filter(array_merge($card['data'] ?? [], $r['data']), static fn (mixed $v) => $v !== null && $v !== '');
		$kind = $from['membership'] ?? $from['member_status'] ?? null;
		foreach ($p['fields'] as $f) {
			if ($f['name'] === 'member_status') {
				$from['statute'] ??= array_column($f['options'], 1, 0)[$kind] ?? null;
			}
		}
		$parents = array_values(array_filter($family, static fn (array $c) => $c['part'] === 'guardian'));
		$lines = array_map(static fn (array $g) => implode(', ', array_filter([trim($g['data']['first_name'] . ' ' . $g['data']['last_name']), $g['data']['email'] ?? null])), $parents);
		$from['parents'] = mb_substr(implode("\n", array_filter([$from['parents'] ?? null, ...$lines])), 0, 500);
		$from['left_on'] = $left_on ?: $from['left_on'] ?? null;
		try {
			$data = Fields::pick($past['fields'], Fields::clean($past['fields'], array_intersect_key($from, array_flip(array_column($past['fields'], 'name')))));
		} catch (\InvalidArgumentException $e) {
			return $this->no($e->getMessage(), Http::STATUS_BAD_REQUEST);
		}
		$now = Store::now();
		$who = $this->access->name();
		$new = self::uuid();
		$done = $this->store->atomic(function () use ($r, $card, $parents, $data, $now, $who, $new): bool {
			if (!$this->store->setRecord($r, ['data' => array_merge($r['data'], ['active' => false]), 'times' => array_merge($r['times'] ?? [], ['active' => $now]), 'dirty' => 1, 'blocked' => 0, 'changed_at' => $now, 'changed_by' => $who])) {
				return false;
			}
			$this->store->addRecord(['part' => 'member_past', 'uuid' => $new, 'data' => $data, 'changed_at' => $now, 'changed_by' => $who]);
			if ($card !== null) {
				$this->store->forget($card);
			}
			$this->store->log('cloud', $who, 'left', 'player', $r['uuid'], $data['last_name'] . ' ' . $data['first_name']);
			foreach ($parents as $g) {
				$this->store->alone() ? $this->store->forget($g) : $this->remove([$g], $who, true);
			}
			return true;
		});
		return $done ? new JSONResponse(['id' => $new]) : $this->no('Iemand anders wijzigt dit nu ook. Probeer opnieuw.', Http::STATUS_CONFLICT);
	}

	/** A name without capitals, accents and spaces, with its words in a fixed order. */
	private static function plain(string $name): string {
		$ascii = \Normalizer::normalize(mb_strtolower($name), \Normalizer::FORM_D);
		$words = preg_split('/[^a-z]+/', preg_replace('/\p{Mn}+/u', '', $ascii), -1, PREG_SPLIT_NO_EMPTY);
		sort($words);
		return implode(' ', $words);
	}

	private static function uuid(): string {
		$b = random_bytes(16);
		$b[6] = chr(ord($b[6]) & 0x0f | 0x40);
		$b[8] = chr(ord($b[8]) & 0x3f | 0x80);
		return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($b), 4));
	}
}
