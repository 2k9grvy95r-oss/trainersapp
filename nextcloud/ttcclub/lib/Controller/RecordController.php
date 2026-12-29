<?php
declare(strict_types=1);
namespace OCA\TtcClub\Controller;

use OCA\TtcClub\AppInfo\Application;
use OCA\TtcClub\Service\Access;
use OCA\TtcClub\Service\Fields;
use OCA\TtcClub\Service\Remote;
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
			if ($level !== 'none') {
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
		$records = array_map(static fn (array $r) => ['id' => $r['uuid'], 'data' => $r['data'], 'waiting' => $r['dirty'] === 1, 'changed_at' => $r['changed_at'],
			'changed_by' => $r['changed_by'], 'deleted_at' => $r['deleted_at']], $this->store->records($part));
		return new JSONResponse([
			'part' => $part, 'label' => $p['label'], 'fields' => $p['fields'], 'status' => $p['status'], 'message' => $p['message'], 'last_sync' => $p['last_sync'],
			'write' => $write && $p['direction'] === 'both', 'direction' => $p['direction'],
			'records' => array_values(array_filter($records, static fn (array $r) => $r['deleted_at'] === null)),
			'bin' => $write ? array_values(array_filter($records, static fn (array $r) => $r['deleted_at'] !== null)) : [],
			'issues' => $write ? $this->store->issues($part) : [],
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
			$now = Store::now();
			$who = $this->access->name();
			if ($id === null) {
				foreach ($p['fields'] as $f) {
					if (!empty($f['required']) && !isset($values[$f['name']])) {
						return $this->no('Vul ' . $f['label'] . ' in.', Http::STATUS_BAD_REQUEST);
					}
				}
				$id = self::uuid();
				$data = Fields::pick($p['fields'], $values);
				$this->store->addRecord(['part' => $part, 'uuid' => $id, 'data' => $data, 'times' => array_fill_keys(array_keys($values), $now), 'dirty' => 1, 'changed_at' => $now, 'changed_by' => $who]);
				$this->store->log('cloud', $who, 'created', $part, $id, Fields::title($p['fields'], $data));
				return new JSONResponse(['id' => $id]);
			}
			for ($try = 0; $try < 5; $try++) {
				$r = $this->store->record($part, $id);
				if ($r === null || $r['deleted_at'] !== null) {
					return $this->no('Dit bestaat niet meer.', Http::STATUS_NOT_FOUND);
				}
				$data = array_merge($r['data'], $values);
				$changes = Fields::changes($p['fields'], $r['data'], $data);
				if ($changes === []) {
					return new JSONResponse(['id' => $id]);
				}
				$times = array_merge($r['times'] ?? [], array_fill_keys(array_keys($changes), $now));
				if ($this->store->setRecord($r, ['data' => $data, 'times' => $times, 'dirty' => 1, 'blocked' => 0, 'changed_at' => $now, 'changed_by' => $who])) {
					$this->store->closeRefused($part, $id);
					foreach ($this->store->decisions($part, $id) as $field => $i) {
						if (isset($changes[$field])) {
							$this->store->setIssue($i['id'], ['cloud' => $data[$field]]);
						}
					}
					$this->store->log('cloud', $who, 'changed', $part, $id, Fields::title($p['fields'], $data), $changes);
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
		for ($try = 0; $try < 5; $try++) {
			$r = $this->store->record($part, $id);
			if ($r === null) {
				return $this->no('Dit bestaat niet meer.', Http::STATUS_NOT_FOUND);
			}
			if (($r['deleted_at'] !== null) === $delete) {
				return new JSONResponse(['id' => $id]);
			}
			$now = Store::now();
			if ($this->store->setRecord($r, ['deleted_at' => $delete ? $now : null, 'dirty' => 1, 'blocked' => 0, 'changed_at' => $now, 'changed_by' => $this->access->name()])) {
				if ($delete) {
					$this->store->closeRefused($part, $id);
					foreach ($this->store->decisions($part, $id) as $i) {
						$this->store->closeIssue($i['id'], $this->access->name());
					}
				}
				$this->store->log('cloud', $this->access->name(), $delete ? 'deleted' : 'restored', $part, $id, Fields::title($p['fields'], $r['data']));
				return new JSONResponse(['id' => $id]);
			}
		}
		return $this->no('Iemand anders wijzigt dit nu ook. Probeer opnieuw.', Http::STATUS_CONFLICT);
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
			&& ($this->store->dirty($part) !== [] || ($p['last_sync'] ?? 0) < Store::now() - 30000)) {
			$this->sync->part($part, 8);
		}
		return $this->show($part);
	}

	private static function uuid(): string {
		$b = random_bytes(16);
		$b[6] = chr(ord($b[6]) & 0x0f | 0x40);
		$b[8] = chr(ord($b[8]) & 0x3f | 0x80);
		return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($b), 4));
	}
}
