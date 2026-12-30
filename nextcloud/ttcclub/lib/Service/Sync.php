<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

/**
 * Keeps the records here and in the app equal, in two directions.
 *
 * Every record has a "base": what both sides last agreed on. A field that differs from the base
 * was changed on that side. Only one side changed it: that value wins. Both did: the latest wins and
 * the other value stays with "Aandacht nodig"; an amount of money waits until someone decides.
 */
class Sync {
	private const LOCK = 240;
	private const APP = 'Tafeltennis App';

	public function __construct(private Store $store, private Remote $remote) {
	}

	/** All linked parts; false = the app could not be reached or refused the key. */
	public function all(int $timeout = 20): bool {
		if ($this->store->alone()) {
			$this->alone();
			return true;
		}
		if (!$this->remote->connected()) {
			return false;
		}
		try {
			$about = $this->remote->call('describe', [], $timeout);
		} catch (RemoteException $e) {
			foreach ($this->store->parts() as $p) {
				if ($p['enabled'] && !Own::has($p)) {
					$this->store->setPart($p['part'], ['status' => $e->kind, 'message' => $e->getMessage()]);
				}
			}
			return false;
		}
		$this->describe($about);
		$this->run($this->store->parts(), $timeout);
		return true;
	}

	/** Without the app: the parts as they are here, with what this version of the club app adds to them. */
	public function alone(): void {
		$parts = array_column(array_map(static fn (array $p) => ($p['rules'] ?? []) + ['part' => $p['part'], 'label' => $p['label'], 'parent' => $p['parent'], 'key' => $p['key_fields'], 'fields' => $p['fields']], $this->store->parts()), null, 'part');
		$name = [];
		foreach ($this->store->records('player') as $r) {
			if ($r['deleted_at'] === null && !empty($r['data']['active'])) {
				$name[$r['uuid']] = $r['data']['first_name'] . ' ' . $r['data']['last_name'];
			}
		}
		$board = [];
		foreach ($this->store->records('member_card') as $c) {
			if (!empty($c['data']['board']) && isset($name[$c['data']['player']])) {
				$board[] = [$c['data']['player'], $name[$c['data']['player']]];
			}
		}
		$this->describe(['parts' => array_values(Own::alone(array_replace($parts, Own::with($parts)), $board))]);
		$this->run($this->store->parts(), 0);
	}

	/** What the app offers now, against what is in use here. */
	public function describe(array $about): void {
		$offered = array_column($about['parts'] ?? [], null, 'part');
		$offered += Own::with($offered);
		$sort = 1;
		foreach ($offered as $name => $o) {
			$p = $this->store->part($name);
			if ($p === null) {
				$this->store->addPart($name, (string)$o['label'], $o['fields']);
			}
			$this->store->setPart($name, ['parent' => $o['parent'] ?? null, 'sort' => $sort++, 'key_fields' => $o['key'] ?? null,
				'rules' => ['readonly' => !empty($o['readonly']), 'nodelete' => !empty($o['nodelete']), 'keep' => $o['keep'] ?? null, 'nocreate' => !empty($o['nocreate']),
					'forget' => !empty($o['forget']), 'touches' => $o['touches'] ?? null, 'lead' => !empty($o['lead']), 'led' => $o['led'] ?? null, 'own' => !empty($o['own']), 'strict' => !empty($o['strict']), 'nolog' => !empty($o['nolog'])]]);
			if (!empty($o['own']) || $p !== null && !$this->store->part($name)['enabled'] && $p['pull_cursor'] === null) {
				$this->store->setPart($name, ['fields' => $o['fields']]); // never used yet: as the app offers it now
			}
			$p = $this->store->part($name);
			$fields = array_column($o['fields'], null, 'name');
			$used = [];
			$wrong = [];
			foreach ($p['fields'] as $f) {
				$now = $fields[$f['name']] ?? null;
				if ($now === null) {
					$wrong[] = 'het veld "' . $f['label'] . '" ontbreekt';
				} elseif ($now['type'] !== $f['type']) {
					$wrong[] = 'het veld "' . $f['label'] . '" is van een ander soort';
				}
				$used[] = $now ?? $f;
				unset($fields[$f['name']]);
			}
			$set = ['label' => (string)$o['label'], 'remote_count' => (int)($o['count'] ?? 0), 'new_fields' => array_values($fields)];
			if ($wrong !== []) {
				$set += ['status' => 'changed', 'message' => 'Gepauzeerd: ' . implode(', ', $wrong) . '. Er gaat niets verloren.'];
			} else {
				// Labels, limits and choices follow the app.
				$set += ['fields' => $used];
				if ($p['status'] === 'changed') {
					$set += ['status' => 'waiting', 'message' => null];
				}
			}
			$this->store->setPart($name, $set);
		}
		foreach ($this->store->parts() as $p) {
			if (!isset($offered[$p['part']])) {
				$this->store->setPart($p['part'], ['status' => 'changed', 'message' => 'Gepauzeerd: de app biedt dit onderdeel niet meer aan. Er gaat niets verloren.']);
			}
		}
	}

	/** One part, with the parts that belong to it. */
	public function part(string $part, int $timeout = 20): void {
		$this->run(array_filter($this->store->parts(), static fn (array $p) => $p['part'] === $part || $p['parent'] === $part), $timeout);
	}

	/**
	 * First everything from the app, then everything to the app. A parent is made before what belongs
	 * to it and deleted after it.
	 */
	private function run(array $parts, int $timeout): void {
		$end = time() + self::LOCK - 60;
		$busy = [];
		$failed = [];
		foreach ($parts as $p) {
			if (Own::has($p)) {
				$this->store->setPart($p['part'], ['status' => 'ok', 'message' => null, 'last_sync' => Store::now()]);
				continue;
			}
			if ($p['enabled'] && $p['status'] !== 'changed' && $this->store->lock($p['part'], self::LOCK)) {
				$busy[$p['part']] = $p['direction'];
			}
		}
		$steps = array_map(fn (string $n) => [$n, fn () => $this->pull($n, $timeout, $end)], array_keys($busy));
		$send = array_keys(array_filter($busy, static fn (string $d) => $d === 'both'));
		foreach ($send as $n) {
			$steps[] = [$n, fn () => $this->push($n, false, $timeout, $end)];
		}
		foreach (array_reverse($send) as $n) {
			$steps[] = [$n, fn () => $this->push($n, true, $timeout, $end)];
		}
		try {
			foreach ($steps as [$n, $step]) {
				if (isset($failed[$n])) {
					continue;
				}
				try {
					$step();
				} catch (RemoteException $e) {
					// Without the app there is no point in trying the others.
					foreach (in_array($e->kind, ['offline', 'key'], true) ? array_keys($busy) : [$n] as $name) {
						$failed[$name] ??= $e;
					}
				}
			}
			foreach ($busy as $n => $_) {
				$e = $failed[$n] ?? null;
				$this->store->setPart($n, $e === null ? ['status' => 'ok', 'message' => null, 'last_sync' => Store::now()] : ['status' => $e->kind, 'message' => $e->getMessage()]);
			}
		} finally {
			foreach ($busy as $n => $_) {
				$this->store->unlock($n);
			}
		}
	}

	// --- from the app --------------------------------------------------------------------------
	private function pull(string $part, int $timeout, int $end): void {
		$full = $this->store->part($part)['pull_cursor'] === null;
		$seen = [];
		do {
			$p = $this->store->part($part);
			$page = $this->remote->call('pull', ['part' => $part, 'cursor' => $p['pull_cursor'], 'limit' => 200], $timeout);
			if (!empty($page['reset'])) {
				throw new RemoteException('reset', 'De databank van de app is teruggezet uit een back-up. Kies "Alles opnieuw vergelijken" om verder te gaan.');
			}
			$this->store->atomic(function () use ($part, $p, $page) {
				foreach ($page['records'] as $r) {
					$this->receive($p, $r);
				}
				// Not when someone asked for a new comparison meanwhile.
				if ($this->store->part($part)['pull_cursor'] === $p['pull_cursor']) {
					$this->store->setPart($part, ['pull_cursor' => $page['cursor']]);
				}
			});
			foreach ($page['records'] as $r) {
				$seen[$r['id']] = true;
			}
		} while ($page['more'] && time() < $end);
		if ($full && !$page['more']) {
			// The app keeps a note of every record it ever shared, also of deleted ones. What it does not
			// know at all got lost there (an older back-up was put back): it is sent again.
			foreach ($this->store->records($part) as $here) {
				if (!isset($seen[$here['uuid']]) && $here['version'] !== null && $here['deleted_at'] === null) {
					if (!empty($p['rules']['readonly']) || !empty($p['rules']['nocreate'])) { // cannot be made from here
						$this->store->forget($here);
						continue;
					}
					$this->store->setRecord($here, ['version' => null, 'base' => null, 'dirty' => 1]);
				}
			}
		}
	}

	/** One record as it stands in the app. */
	private function receive(array $p, array $r): void {
		for ($try = 0; $try < 5; $try++) {
			$here = $this->store->record($p['part'], $r['id']);
			if ($this->merge($p, $here, $r)) {
				return;
			}
		}
		throw new RemoteException('offline', 'Een gegeven werd te vaak tegelijk gewijzigd. De volgende keer opnieuw.');
	}

	private function merge(array $p, ?array $here, array $r): bool {
		$part = $p['part'];
		$fields = $p['fields'];
		$deleted = $r['deleted'] || $r['data'] === null;
		$remote = $deleted ? null : $r['data'];
		$at = (int)round((float)(new \DateTimeImmutable($r['changed_at']))->format('U.v') * 1000);

		$quiet = Store::quiet($p);
		if ($quiet && $here !== null && $remote === null) {
			$this->store->forget($here);
			return true;
		}
		if ($here === null) {
			if ($remote !== null) {
				$data = Fields::pick($fields, $remote);
				$this->store->addRecord(['part' => $part, 'uuid' => $r['id'], 'data' => $data, 'base' => $remote, 'times' => [], 'version' => $r['version'],
					'changed_at' => $at, 'changed_by' => self::APP]);
				$quiet || $this->store->log('app', self::APP, 'created', $part, $r['id'], $this->store->title($p, $data));
				$this->keepParent($p, $data);
			}
			return true;
		}
		$title = $this->store->title($p, $here['data']);
		// Our own change that comes back; a field that is new in use still has to be filled.
		if ($here['version'] === $r['version'] && ($remote === null || Fields::changes($fields, $here['base'], $remote) === [])) {
			$missing = $here['base'] !== null && array_diff(array_column($fields, 'name'), array_keys($here['data'])) !== [];
			return !$missing || $this->store->setRecord($here, ['data' => Fields::pick($fields, $here['data'] + $here['base'])]);
		}

		if ($remote === null) {
			$kept = !empty($here['data'][$p['rules']['keep'] ?? '']); // made by the app: gone there is gone
			if ($here['dirty'] && !$kept && $here['deleted_at'] === null && $this->store->goneParent($p, $here['data']) === null) {
				// Changed here, deleted there: the change wins, and the record is made again there.
				if (!$this->store->setRecord($here, ['version' => $r['version'], 'base' => null, 'blocked' => 0])) {
					return false;
				}
				$this->store->addIssue($here, $title, 'undeleted', null, null, null, 'cloud');
				return true;
			}
			if (!$this->store->setRecord($here, ['version' => $r['version'], 'base' => null, 'dirty' => 0, 'blocked' => 0,
				'deleted_at' => $here['deleted_at'] ?? $at] + ($here['deleted_at'] === null ? ['changed_at' => $at, 'changed_by' => self::APP] : []))) {
				return false;
			}
			$this->closeDecisions($here);
			if ($here['deleted_at'] === null) {
				$this->store->log('app', self::APP, 'deleted', $part, $here['uuid'], $title);
			}
			return true;
		}

		$new = Fields::pick($fields, $remote);
		if ($here['deleted_at'] !== null) {
			$changed = Fields::changes($fields, $here['base'], $remote) !== [];
			if ($here['dirty'] && !$changed) {
				return $this->store->setRecord($here, ['version' => $r['version'], 'base' => $remote]); // still to be deleted there
			}
			if (!$this->store->setRecord($here, ['version' => $r['version'], 'base' => $remote, 'data' => $new, 'times' => [], 'dirty' => 0, 'blocked' => 0,
				'deleted_at' => null, 'changed_at' => $at, 'changed_by' => self::APP])) {
				return false;
			}
			$quiet && $this->store->revive($here);
			if ($here['dirty']) {
				$this->store->addIssue($here, $title, 'undeleted', null, null, null, 'app');
			}
			$this->store->log('app', self::APP, 'restored', $part, $here['uuid'], $title);
			$this->keepParent($p, $new);
			return true;
		}

		$base = $here['base'] ?? [];
		$data = $here['data'];
		$times = $here['times'] ?? [];
		$open = $this->store->decisions($part, $here['uuid']);
		$issues = [];
		$decide = [];
		$taken = [];
		foreach ($fields as $f) {
			$k = $f['name'];
			$mine = $data[$k] ?? null;
			$theirs = $new[$k];
			$was = $base[$k] ?? null;
			if ($mine === $theirs || $theirs === $was && array_key_exists($k, $data)) {
				$data[$k] = $mine;
				continue;
			}
			if ($mine === $was) {
				$taken[$k] = [$mine, $theirs];
				$data[$k] = $theirs;
			} elseif ($f['type'] === 'money') {
				$decide[$k] = [$mine, $theirs];
			} elseif (($times[$k] ?? $here['changed_at']) > $at) {
				$issues[] = [$k, $mine, $theirs, 'cloud'];
			} else {
				$issues[] = [$k, $mine, $theirs, 'app'];
				$taken[$k] = [$mine, $theirs];
				$data[$k] = $theirs;
			}
		}
		$dirty = Fields::changes($fields, $remote, $data) !== [];
		$set = ['data' => $data, 'base' => $remote, 'version' => $r['version'], 'dirty' => (int)$dirty, 'blocked' => 0];
		if ($taken !== []) {
			$set += ['changed_at' => $at, 'changed_by' => self::APP];
		}
		if (!$this->store->setRecord($here, $set)) {
			return false;
		}
		foreach ($issues as [$k, $mine, $theirs, $winner]) {
			$this->store->addIssue($here, $title, 'double', $k, $mine, $theirs, $winner);
		}
		foreach ($decide as $k => [$mine, $theirs]) {
			if (isset($open[$k])) {
				$this->store->setIssue($open[$k]['id'], ['cloud' => $mine, 'app' => $theirs]);
			} else {
				$this->store->addIssue($here, $title, 'decide', $k, $mine, $theirs, null);
			}
		}
		foreach ($open as $k => $i) {
			if (!isset($decide[$k]) && ($data[$k] ?? null) === ($remote[$k] ?? null)) {
				$this->store->closeIssue($i['id'], self::APP);
			}
		}
		if ($taken !== [] && !$quiet) {
			$this->store->log('app', self::APP, 'changed', $part, $here['uuid'], $title, $taken);
		}
		return true;
	}

	/** Something new in the app, for a record that was deleted here in the meantime: that record comes back. */
	private function keepParent(array $p, array $data): void {
		$held = array_filter(array_map(fn (string $f, string $of) => empty($data[$f]) ? null : $this->store->record($of, $data[$f]), array_keys(Fields::holds($p)), Fields::holds($p)));
		foreach ([...$this->store->parentsOf($p, $data), ...$held] as $parent) {
			if ($parent['deleted_at'] !== null && $parent['dirty'] && $this->store->restore($parent, self::APP)) {
				$this->store->addIssue($parent, $this->store->title($this->store->part($parent['part']), $parent['data']), 'undeleted', null, null, null, 'app');
			}
		}
	}

	private function closeDecisions(array $record): void {
		foreach ($this->store->decisions($record['part'], $record['uuid']) as $i) {
			$this->store->closeIssue($i['id'], self::APP);
		}
	}

	// --- to the app ----------------------------------------------------------------------------
	private function push(string $part, bool $deletes, int $timeout, int $end): void {
		$p = $this->store->part($part);
		foreach ($this->store->dirty($part) as $here) {
			if (($here['deleted_at'] !== null) !== $deletes) {
				continue;
			}
			if (time() >= $end) {
				return; // the rest next time
			}
			for ($try = 0; $try < 3; $try++) {
				if ($this->pushOne($p, $here, $timeout)) {
					break;
				}
				$here = $this->store->record($part, $here['uuid']);
				if ($here === null || !$here['dirty'] || $here['blocked']) {
					break;
				}
			}
		}
	}

	/** False = it changed on one of the sides meanwhile: look again. */
	private function pushOne(array $p, array $here, int $timeout): bool {
		$part = $p['part'];
		$fields = $p['fields'];
		$body = ['part' => $part, 'id' => $here['uuid'], 'base' => $here['version']];
		$open = $this->store->decisions($part, $here['uuid']);
		if ($here['deleted_at'] !== null) {
			if ($here['version'] === null || $here['base'] === null) {
				// Was never there, or is already gone there.
				if (Store::quiet($p)) {
					$this->store->forget($here);
					return true;
				}
				return $this->store->setRecord($here, ['dirty' => 0]);
			}
			$body['deleted'] = true;
		} else {
			$send = $here['base'] === null
				? Fields::pick($fields, $here['data'])
				: array_map(static fn (array $c) => $c[1], Fields::changes($fields, $here['base'], $here['data']));
			$send = array_diff_key($send, $open, array_filter(array_column($fields, 'readonly', 'name'))); // these wait for a decision, or are the app's own
			if ($send === []) {
				return $open !== [] || $this->store->setRecord($here, ['dirty' => 0]);
			}
			$body['fields'] = $send;
		}

		$a = $this->remote->call('push', $body, $timeout);

		if ($a['status'] === 'rejected' && $a['reason'] === 'has_children') {
			return true; // something was added there: it arrives with the next round, and brings this record back
		}
		if ($a['status'] === 'rejected' && $a['reason'] === 'no_parent') {
			$parent = $this->store->goneParent($p, $here['data']);
			if ($parent !== null) {
				$this->store->setRecord($here, ['deleted_at' => $parent['deleted_at'], 'base' => null, 'dirty' => 0]);
			}
			return true; // else: wait until the parent is there
		}
		if ($a['status'] === 'rejected') {
			$label = isset($a['detail']) ? (string)$a['detail'] : (string)($a['reason'] ?? '');
			// Without a bin nobody would find it back: a delete that is refused is undone.
			$back = $here['deleted_at'] !== null && Store::quiet($p);
			if ($this->store->setRecord($here, $back ? ['deleted_at' => null, 'dirty' => 0] : ['blocked' => 1])) {
				$back && $this->store->revive($here);
				$this->store->addIssue($here, $this->store->title($p, $here['data']), 'refused', null, $label, null, null);
			}
			return true;
		}
		if ($a['status'] === 'stale') {
			if (($a['version'] ?? null) === null) {
				// The app does not know it any more (its database was restored): send it as new.
				$this->store->setRecord($here, ['version' => null, 'base' => null]);
			} else {
				$this->receive($p, ['id' => $here['uuid'], 'version' => $a['version'], 'changed_at' => $a['changed_at'], 'deleted' => $a['deleted'], 'data' => $a['data']]);
			}
			return false;
		}

		// Accepted. What was changed here during the call stays, and goes along next time.
		for ($try = 0; $try < 5; $try++) {
			$now = $try === 0 ? $here : $this->store->record($part, $here['uuid']);
			if ($now === null) {
				return true;
			}
			if ($here['deleted_at'] !== null && $now['deleted_at'] !== null && Store::quiet($p)) {
				$this->store->forget($now);
				return true;
			}
			if ($here['deleted_at'] !== null) {
				$set = ['version' => $a['version'], 'base' => null, 'dirty' => $now['deleted_at'] !== null ? 0 : 1];
			} else {
				$data = $now['data'];
				foreach (array_column($fields, 'name') as $k) {
					if (!isset($open[$k]) && ($now['data'][$k] ?? null) === ($here['data'][$k] ?? null)) {
						$data[$k] = $a['data'][$k] ?? null; // as the app kept it
					}
				}
				$dirty = $now['deleted_at'] !== null || Fields::changes($fields, $a['data'], $data) !== [];
				$set = ['version' => $a['version'], 'base' => $a['data'], 'data' => $data, 'dirty' => (int)$dirty];
			}
			if ($this->store->setRecord($now, $set)) {
				$this->store->closeRefused($part, $here['uuid']);
				return true;
			}
		}
		return true;
	}
}
