<?php
declare(strict_types=1);
namespace OCA\TtcClub\Controller;

use OCA\TtcClub\AppInfo\Application;
use OCA\TtcClub\Service\Access;
use OCA\TtcClub\Service\Fields;
use OCA\TtcClub\Service\Overview;
use OCA\TtcClub\Service\Own;
use OCA\TtcClub\Service\Remote;
use OCA\TtcClub\Service\RemoteException;
use OCA\TtcClub\Service\Store;
use OCA\TtcClub\Service\Sync;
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
		private Store $store,
		private Access $access,
		private Sync $sync,
		private Remote $remote,
		private Overview $overview,
	) {
		parent::__construct(Application::ID, $request);
	}

	private function no(string $text, int $status = Http::STATUS_FORBIDDEN): JSONResponse {
		return new JSONResponse(['error' => $text], $status);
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
		return new JSONResponse(['parts' => $parts, 'admin' => $this->access->admin()]);
	}

	/** The widget on the dashboard; it only holds what this user may see. */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/widget')]
	public function widget(): JSONResponse {
		return new JSONResponse($this->overview->get());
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
		foreach ([$p, ...$children] as $one) {
			$owners = Fields::owners($one);
			foreach ($this->store->records($one['part']) as $r) {
				if ($r['deleted_at'] === null) {
					$all[$one['part']][] = ['id' => $r['uuid'], 'data' => $r['data'], 'waiting' => $r['dirty'] === 1, 'changed_at' => $r['changed_at'], 'changed_by' => $r['changed_by']];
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
		return new JSONResponse([
			'part' => $part, 'label' => $p['label'], 'fields' => $p['fields'], 'led' => Store::led($p), 'own' => Own::has($p), 'status' => $wrong['status'], 'message' => $wrong['message'], 'last_sync' => $p['last_sync'],
			'write' => $write && $p['direction'] === 'both', 'nodelete' => !empty($p['rules']['nodelete']), 'forget' => !empty($p['rules']['forget']), 'direction' => $p['direction'], 'records' => $all[$part] ?? [], 'bin' => $bin, 'issues' => $issues,
			'children' => (object)array_combine(array_column($children, 'part'), array_map(static fn (array $c) => ['part' => $c['part'], 'label' => $c['label'], 'fields' => $c['fields'], 'nodelete' => !empty($c['rules']['nodelete']), 'nocreate' => !empty($c['rules']['nocreate']), 'forget' => !empty($c['rules']['forget']), 'keep' => $c['rules']['keep'] ?? null, 'readonly' => !empty($c['rules']['readonly']),
				'records' => $all[$c['part']] ?? []], $children)),
		]);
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
				$this->store->addRecord(['part' => $part, 'uuid' => $id, 'data' => $data, 'times' => array_fill_keys(array_keys($values), $now), 'dirty' => (int)!Own::has($p), 'changed_at' => $now, 'changed_by' => $who]);
				$this->store->log('cloud', $who, 'created', $part, $id, $this->store->title($p, $data));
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
				$times = array_merge($r['times'] ?? [], array_fill_keys(array_keys($changes), $now));
				if ($this->store->setRecord($r, ['data' => $data, 'times' => $times, 'dirty' => (int)!Own::has($p), 'blocked' => 0, 'changed_at' => $now, 'changed_by' => $who])) {
					$this->store->closeRefused($part, $id);
					foreach ($this->store->decisions($part, $id) as $field => $i) {
						if (isset($changes[$field])) {
							$this->store->setIssue($i['id'], ['cloud' => $data[$field]]);
						}
					}
					$this->store->log('cloud', $who, 'changed', $part, $id, $this->store->title($p, $data), $changes);
					return new JSONResponse(['id' => $id]);
				}
			}
			return $this->no('Iemand anders wijzigt dit nu ook. Probeer opnieuw.', Http::STATUS_CONFLICT);
		} catch (\InvalidArgumentException $e) {
			return $this->no($e->getMessage(), Http::STATUS_BAD_REQUEST);
		}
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
			return $this->no(str_starts_with($part, 'volunteer') || str_starts_with($part, 'event') ? 'Dit wis je in de app, omdat er ook inschrijvingen en bestellingen aan vasthangen.' : 'Dit blijft bewaard. Je kunt het niet wissen.');
		}
		foreach ($delete ? $this->store->childrenOf($part, $id) : [] as $child) {
			if (!empty($this->store->part($child['part'])['rules']['readonly'])) {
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
			if (!empty($r['data'][$p['rules']['keep'] ?? '']) && (!$delete || $r['base'] !== null)) {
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
				$this->store->atomic(fn () => $this->store->forget($r));
				$this->store->log('cloud', $who, 'deleted', $part, null, $p['label']);
				return new JSONResponse(['id' => $id]);
			}
			$done = $this->store->atomic(fn () => $delete ? $this->remove([$r, ...$this->store->childrenOf($part, $id)], $who, !empty($p['rules']['forget'])) : $this->store->restore($r, $who));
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
					$this->store->addRecord(['part' => 'player', 'uuid' => $id, 'data' => Fields::pick($p['fields'], $data), 'times' => array_fill_keys(array_keys($data), $now), 'dirty' => 1, 'changed_at' => $now, 'changed_by' => $who]);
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
				$this->remove([$g], $who, true);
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
