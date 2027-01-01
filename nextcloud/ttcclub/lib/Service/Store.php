<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

use OCA\TtcClub\AppInfo\Application;
use OCP\DB\QueryBuilder\IQueryBuilder;
use OCP\IAppConfig;
use OCP\IDBConnection;

/** The four tables of this app, as plain arrays. JSON columns go in and out as arrays. */
class Store {
	private const JSON = ['data', 'base', 'times', 'fields', 'new_fields', 'key_fields', 'rules', 'access', 'detail', 'cloud', 'app'];
	private const INT = ['id', 'sort', 'enabled', 'last_sync', 'remote_count', 'locked_until', 'version', 'dirty', 'blocked', 'rev', 'changed_at', 'deleted_at', 'is_open', 'created_at', 'at'];

	private const LEAN = ['id', 'part', 'uuid', 'data', 'version', 'dirty', 'blocked', 'rev', 'changed_at', 'changed_by', 'deleted_at'];

	/**
	 * What was read during this request: most pages ask for the same parts many times. Every write empties it, and within a transaction
	 * the records are always read again, for there it matters what someone else just wrote.
	 * @var array<string, list<array>>
	 */
	private array $read = [];
	/** @var ?list<array> */
	private ?array $parts = null;
	/** @var array<string, list<array>>|null */
	private ?array $issues = null;
	private int $inside = 0;

	public function __construct(private IDBConnection $db, private IAppConfig $config) {
	}

	/** Reads everything again from here on; for work that takes long, such as the background job. */
	public function fresh(): void {
		$this->read = [];
		$this->parts = $this->issues = null;
	}

	/** The club works without the Tafeltennis App: everything stays here, so nothing ever waits to be sent. */
	public function alone(): bool {
		return $this->config->getValueBool(Application::ID, 'alone');
	}

	private function settled(array $values): array {
		return $this->alone() ? array_merge($values, array_intersect_key(['dirty' => 0, 'blocked' => 0], $values)) : $values;
	}

	public static function now(): int {
		return (int)(microtime(true) * 1000);
	}

	private function row(array $r): array {
		foreach ($r as $k => $v) {
			if ($v === null) {
				continue;
			}
			if (in_array($k, self::INT, true)) {
				$r[$k] = (int)$v;
			} elseif (in_array($k, self::JSON, true)) {
				$r[$k] = json_decode((string)$v, true);
			}
		}
		return $r;
	}

	private function value(string $k, mixed $v): mixed {
		if (in_array($k, self::JSON, true)) {
			return $v === null ? null : json_encode($v, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
		}
		return is_bool($v) ? (int)$v : $v;
	}

	/** @param array<string, mixed> $where */
	private function where(IQueryBuilder $q, array $where): void {
		foreach ($where as $k => $v) {
			$q->andWhere($v === null ? $q->expr()->isNull($k) : $q->expr()->eq($k, $q->createNamedParameter($v, is_int($v) ? IQueryBuilder::PARAM_INT : IQueryBuilder::PARAM_STR)));
		}
	}

	/** @return list<array<string, mixed>> */
	private function select(string $table, array $where, string $order = 'id', string $dir = 'ASC', ?int $limit = null, array $columns = ['*']): array {
		$q = $this->db->getQueryBuilder();
		$q->select(...$columns)->from('ttcclub_' . $table)->orderBy($order, $dir);
		$this->where($q, $where);
		if ($limit !== null) {
			$q->setMaxResults($limit);
		}
		$res = $q->executeQuery();
		$rows = $res->fetchAll();
		$res->closeCursor();
		return array_map($this->row(...), $rows);
	}

	private function insert(string $table, array $values): void {
		$table === 'log' || $this->fresh();
		$q = $this->db->getQueryBuilder();
		$q->insert('ttcclub_' . $table);
		foreach ($values as $k => $v) {
			$v = $this->value($k, $v);
			$q->setValue($k, $q->createNamedParameter($v, is_int($v) ? IQueryBuilder::PARAM_INT : ($v === null ? IQueryBuilder::PARAM_NULL : IQueryBuilder::PARAM_STR)));
		}
		$q->executeStatement();
	}

	private function update(string $table, array $values, array $where): int {
		$this->fresh();
		$q = $this->db->getQueryBuilder();
		$q->update('ttcclub_' . $table);
		foreach ($values as $k => $v) {
			$v = $this->value($k, $v);
			$q->set($k, $q->createNamedParameter($v, is_int($v) ? IQueryBuilder::PARAM_INT : ($v === null ? IQueryBuilder::PARAM_NULL : IQueryBuilder::PARAM_STR)));
		}
		$this->where($q, $where);
		return $q->executeStatement();
	}

	// --- parts ---------------------------------------------------------------------------------
	/** In the order of the app: a parent before what belongs to it. A part with a parent follows its settings and rights. */
	public function parts(): array {
		if ($this->parts !== null) {
			return $this->parts;
		}
		$parts = array_column($this->select('part', [], 'sort'), null, 'part');
		foreach ($parts as &$p) {
			$parent = $p['parent'] === null ? null : $parts[$p['parent']] ?? null;
			if ($parent !== null) {
				$p = array_merge($p, array_intersect_key($parent, ['enabled' => 1, 'direction' => 1, 'access' => 1]));
			}
			if (!empty($p['rules']['readonly'])) {
				$p['direction'] = 'in';
			}
		}
		return $this->parts = array_values($parts);
	}

	public function part(string $part): ?array {
		return array_column($this->parts(), null, 'part')[$part] ?? null;
	}

	/** The app then leaves this part to us and only refers to it. */
	public static function led(array $part): bool {
		return !empty($part['rules']['led']);
	}

	/** People's names and accounts: gone in the app is gone here, without the bin and the log. */
	public static function quiet(array $part): bool {
		return !empty($part['rules']['readonly']) || !empty($part['rules']['forget']);
	}

	/** @return list<array> the parts that belong to this one */
	public function childParts(string $part): array {
		return array_values(array_filter($this->parts(), static fn (array $p) => $p['parent'] === $part));
	}

	public function addPart(string $part, string $label, array $fields): void {
		$this->insert('part', ['part' => $part, 'label' => $label, 'fields' => $fields, 'new_fields' => [], 'access' => []]);
	}

	public function setPart(string $part, array $values): void {
		$this->update('part', $values, ['part' => $part]);
	}

	/** One sync of a part at a time. The lock ends by itself, so a job that was cut off blocks nothing. */
	public function lock(string $part, int $seconds): bool {
		$q = $this->db->getQueryBuilder();
		$q->update('ttcclub_part')->set('locked_until', $q->createNamedParameter(time() + $seconds, IQueryBuilder::PARAM_INT))
			->where($q->expr()->eq('part', $q->createNamedParameter($part)))
			->andWhere($q->expr()->lt('locked_until', $q->createNamedParameter(time(), IQueryBuilder::PARAM_INT)));
		$this->fresh();
		return $q->executeStatement() === 1;
	}

	public function unlock(string $part): void {
		$this->setPart($part, ['locked_until' => 0]);
	}

	// --- records -------------------------------------------------------------------------------
	public function records(string $part): array {
		if (isset($this->read[$part]) && $this->inside === 0) {
			return $this->read[$part];
		}
		// Without the app nothing is compared any more: what both sides agreed on, and when, is then left where it is.
		$rows = $this->alone() ? array_map(static fn (array $r) => $r + ['base' => null, 'times' => null], $this->select('record', ['part' => $part], columns: self::LEAN)) : $this->select('record', ['part' => $part]);
		return $this->inside === 0 ? $this->read[$part] = $rows : $rows;
	}

	public function dirty(string $part): array {
		return $this->select('record', ['part' => $part, 'dirty' => 1, 'blocked' => 0], 'changed_at');
	}

	public function record(string $part, string $uuid): ?array {
		return $this->select('record', ['part' => $part, 'uuid' => $uuid])[0] ?? null;
	}

	/** @return array<string, array> those of these records that are there, by id */
	public function some(string $part, array $uuids): array {
		$out = [];
		foreach (array_chunk(array_values(array_unique($uuids)), 500) as $chunk) {
			$q = $this->db->getQueryBuilder();
			$q->select('*')->from('ttcclub_record')->where($q->expr()->eq('part', $q->createNamedParameter($part)))->andWhere($q->expr()->in('uuid', $q->createNamedParameter($chunk, IQueryBuilder::PARAM_STR_ARRAY)));
			$res = $q->executeQuery();
			foreach ($res->fetchAll() as $r) {
				$out[$r['uuid']] = $this->row($r);
			}
			$res->closeCursor();
		}
		return $out;
	}

	public function addRecord(array $values): void {
		$this->insert('record', $this->settled($values));
	}

	/** Only when nobody wrote the record since it was read; false = read it again. */
	public function setRecord(array $record, array $values): bool {
		return $this->update('record', $this->settled($values) + ['rev' => $record['rev'] + 1], ['id' => $record['id'], 'rev' => $record['rev']]) === 1;
	}

	/** @return list<array> the records this one belongs to, as far as they are known here */
	public function parentsOf(array $part, array $data): array {
		$out = [];
		foreach (Fields::owners($part) as $field => $of) {
			$r = empty($data[$field]) ? null : $this->record($of, $data[$field]);
			if ($r !== null) {
				$out[] = $r;
			}
		}
		return $out;
	}

	/** The one of those that is in the bin. */
	public function goneParent(array $part, array $data): ?array {
		foreach ($this->parentsOf($part, $data) as $r) {
			if ($r['deleted_at'] !== null) {
				return $r;
			}
		}
		return null;
	}

	/** @return list<array> the records that belong to this one, also those in the bin */
	public function childrenOf(string $part, string $uuid): array {
		$out = [];
		foreach ($this->parts() as $child) {
			foreach (array_keys(Fields::owners($child), $part, true) as $field) {
				foreach ($this->records($child['part']) as $r) {
					if (($r['data'][$field] ?? null) === $uuid) {
						$out[] = $r;
					}
				}
			}
		}
		return $out;
	}

	/** What people call a record: with the name of its parent in front. */
	public function title(array $part, array $data): string {
		$names = array_map(fn (array $r) => Fields::title($this->part($r['part'])['fields'], $r['data']), $this->parentsOf($part, $data));
		return implode(' · ', [...$names, Fields::title($part['fields'], $data)]);
	}

	/** Out of the bin, with what was deleted together with it. */
	public function restore(array $record, string $who): bool {
		$set = ['deleted_at' => null, 'dirty' => 1, 'blocked' => 0, 'changed_at' => self::now(), 'changed_by' => $who];
		if (!$this->setRecord($record, $set)) {
			return false;
		}
		foreach ($this->childrenOf($record['part'], $record['uuid']) as $child) {
			if ($child['deleted_at'] !== null && abs($child['deleted_at'] - $record['deleted_at']) < 2000) {
				$this->setRecord($child, $set);
			}
		}
		return true;
	}

	/** What went away together with this record and was not deleted in the app comes back with it. */
	public function revive(array $record): void {
		foreach ($this->childrenOf($record['part'], $record['uuid']) as $child) {
			if ($child['deleted_at'] === $record['deleted_at']) {
				$own = Own::has($this->part($child['part']));
				$this->setRecord($child, ['deleted_at' => null, 'dirty' => (int)(!$own && $child['data'] !== $child['base'])]);
			}
		}
	}

	/** Without the bin: the record, what belongs to it, and what the log says about it. */
	public function forget(array $record): void {
		foreach ($this->childrenOf($record['part'], $record['uuid']) as $child) {
			$this->forget($child);
		}
		$which = ['part' => $record['part'], 'uuid' => $record['uuid']];
		foreach (['record' => ['id' => $record['id']], 'issue' => $which, 'log' => $which] + ($record['part'] === 'player' ? ['game' => ['player' => $record['uuid']]] : []) as $table => $where) {
			$q = $this->db->getQueryBuilder();
			$q->delete('ttcclub_' . $table);
			$this->where($q, $where);
			$q->executeStatement();
		}
		$this->fresh();
	}

	// --- issues --------------------------------------------------------------------------------
	public function issues(?string $part = null): array {
		if ($part === null) {
			return $this->select('issue', ['is_open' => 1], 'created_at', 'DESC', 200);
		}
		if ($this->issues === null) { // once for all parts: mostly there are none
			$this->issues = [];
			foreach ($this->select('issue', ['is_open' => 1], 'created_at', 'DESC') as $i) {
				$this->issues[$i['part']][] = $i;
			}
		}
		return array_slice($this->issues[$part] ?? [], 0, 200);
	}

	public function issue(int $id): ?array {
		return $this->select('issue', ['id' => $id])[0] ?? null;
	}

	/** @return array<string, array> the open money decisions of a record, by field */
	public function decisions(string $part, string $uuid): array {
		return array_column($this->select('issue', ['part' => $part, 'uuid' => $uuid, 'kind' => 'decide', 'is_open' => 1]), null, 'field');
	}

	public function addIssue(array $record, string $title, string $kind, ?string $field, mixed $cloud, mixed $app, ?string $winner): void {
		$this->insert('issue', ['part' => $record['part'], 'uuid' => $record['uuid'], 'title' => mb_substr($title, 0, 200), 'kind' => $kind, 'field' => $field,
			'cloud' => $cloud, 'app' => $app, 'winner' => $winner, 'created_at' => self::now()]);
	}

	public function setIssue(int $id, array $values): void {
		$this->update('issue', $values, ['id' => $id]);
	}

	/** True for the one who closes it. */
	public function closeIssue(int $id, string $by): bool {
		return $this->update('issue', ['is_open' => 0, 'closed_by' => $by], ['id' => $id, 'is_open' => 1]) === 1;
	}

	public function closeRefused(string $part, string $uuid): void {
		$this->update('issue', ['is_open' => 0], ['part' => $part, 'uuid' => $uuid, 'kind' => 'refused', 'is_open' => 1]);
	}

	// --- log -----------------------------------------------------------------------------------
	public function log(string $side, ?string $actor, string $action, ?string $part = null, ?string $uuid = null, ?string $title = null, ?array $detail = null): void {
		$rules = $part === null ? [] : $this->part($part)['rules'] ?? [];
		if (!empty($rules['nolog']) && in_array($action, ['created', 'changed', 'deleted'], true)) {
			return;
		}
		if (!empty($rules['strict']) && $action !== 'settings') {
			[$uuid, $title, $detail] = [null, $this->part($part)['label'], null];
		}
		$this->insert('log', ['at' => self::now(), 'actor' => $actor, 'side' => $side, 'part' => $part, 'uuid' => $uuid,
			'title' => $title === null ? null : mb_substr($title, 0, 200), 'action' => $action, 'detail' => $detail]);
	}

	public function logs(int $limit): array {
		return $this->select('log', [], 'id', 'DESC', $limit);
	}

	/** Empties the bin after 30 days, closed issues after 90 days and the log after a year. */
	public function purge(): void {
		$day = 86400 * 1000;
		foreach ([['record', 'deleted_at', 30, 'dirty'], ['issue', 'created_at', 90, 'is_open'], ['log', 'at', 365, null]] as [$table, $column, $days, $zero]) {
			$q = $this->db->getQueryBuilder();
			$q->delete('ttcclub_' . $table)->where($q->expr()->lt($column, $q->createNamedParameter(self::now() - $days * $day, IQueryBuilder::PARAM_INT)));
			if ($zero !== null) {
				$q->andWhere($q->expr()->eq($zero, $q->createNamedParameter(0, IQueryBuilder::PARAM_INT)));
			}
			$q->executeStatement();
		}
		$this->fresh();
	}

	public function atomic(callable $f): mixed {
		$this->db->beginTransaction();
		$this->inside++;
		$this->fresh();
		try {
			$r = $f();
			$this->db->commit();
			return $r;
		} catch (\Throwable $e) {
			$this->db->rollBack();
			throw $e;
		} finally {
			$this->inside--;
			$this->fresh();
		}
	}
}
