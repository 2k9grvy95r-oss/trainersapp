<?php
declare(strict_types=1);
namespace OCA\TtcClub\Controller;

use OCA\TtcClub\AppInfo\Application;
use OCA\TtcClub\Service\Access;
use OCA\TtcClub\Service\Fields;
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
				} elseif ($write && empty($one['key_fields']) && empty($r['data'][$one['rules']['keep'] ?? '']) && array_filter($owners, static fn (string $of, string $f) => !isset($live[$of][$r['data'][$f] ?? '']), ARRAY_FILTER_USE_BOTH) === []) {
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
			'part' => $part, 'label' => $p['label'], 'fields' => $p['fields'], 'led' => Store::led($p), 'status' => $wrong['status'], 'message' => $wrong['message'], 'last_sync' => $p['last_sync'],
			'write' => $write && $p['direction'] === 'both', 'nodelete' => !empty($p['rules']['nodelete']), 'direction' => $p['direction'], 'records' => $all[$part] ?? [], 'bin' => $bin, 'issues' => $issues,
			'children' => (object)array_combine(array_column($children, 'part'), array_map(static fn (array $c) => ['part' => $c['part'], 'label' => $c['label'], 'fields' => $c['fields'], 'nodelete' => !empty($c['rules']['nodelete']), 'nocreate' => !empty($c['rules']['nocreate']), 'keep' => $c['rules']['keep'] ?? null, 'readonly' => !empty($c['rules']['readonly']),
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
				$this->store->addRecord(['part' => $part, 'uuid' => $id, 'data' => $data, 'times' => array_fill_keys(array_keys($values), $now), 'dirty' => 1, 'changed_at' => $now, 'changed_by' => $who]);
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
				if ($this->store->setRecord($r, ['data' => $data, 'times' => $times, 'dirty' => 1, 'blocked' => 0, 'changed_at' => $now, 'changed_by' => $who])) {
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
				return $this->no('Dit is automatisch geboekt. Maak het ongedaan bij het afschrift, de telling of de betaling.');
			}
			if (!$delete && $this->store->goneParent($p, $r['data']) !== null) {
				return $this->no('Zet eerst terug waar dit bij hoort.', Http::STATUS_CONFLICT);
			}
			$who = $this->access->name();
			$done = $this->store->atomic(fn () => $delete ? $this->remove([$r, ...$this->store->childrenOf($part, $id)], $who) : $this->store->restore($r, $who));
			if ($done) {
				$this->store->log('cloud', $this->access->name(), $delete ? 'deleted' : 'restored', $part, $id, $this->store->title($p, $r['data']));
				return new JSONResponse(['id' => $id]);
			}
		}
		return $this->no('Iemand anders wijzigt dit nu ook. Probeer opnieuw.', Http::STATUS_CONFLICT);
	}

	/** The first one, and what belongs to it, at the same moment. */
	private function remove(array $records, string $who): bool {
		$now = Store::now();
		foreach ($records as $n => $r) {
			if ($r['deleted_at'] !== null) {
				continue;
			}
			$set = $this->store->setRecord($r, ['deleted_at' => $now, 'dirty' => 1, 'blocked' => 0, 'changed_at' => $now, 'changed_by' => $who]);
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

	private static function uuid(): string {
		$b = random_bytes(16);
		$b[6] = chr(ord($b[6]) & 0x0f | 0x40);
		$b[8] = chr(ord($b[8]) & 0x3f | 0x80);
		return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($b), 4));
	}
}
