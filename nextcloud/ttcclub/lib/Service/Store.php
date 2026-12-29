<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

use OCP\DB\QueryBuilder\IQueryBuilder;
use OCP\IDBConnection;

/** The four tables of this app, as plain arrays. JSON columns go in and out as arrays. */
class Store {
	private const JSON = ['data', 'base', 'times', 'fields', 'new_fields', 'access', 'detail', 'cloud', 'app'];
	private const INT = ['id', 'enabled', 'last_sync', 'remote_count', 'locked_until', 'version', 'dirty', 'blocked', 'rev', 'changed_at', 'deleted_at', 'is_open', 'created_at', 'at'];

	public function __construct(private IDBConnection $db) {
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
	private function select(string $table, array $where, string $order = 'id', string $dir = 'ASC', ?int $limit = null): array {
		$q = $this->db->getQueryBuilder();
		$q->select('*')->from('ttcclub_' . $table)->orderBy($order, $dir);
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
		$q = $this->db->getQueryBuilder();
		$q->insert('ttcclub_' . $table);
		foreach ($values as $k => $v) {
			$v = $this->value($k, $v);
			$q->setValue($k, $q->createNamedParameter($v, is_int($v) ? IQueryBuilder::PARAM_INT : ($v === null ? IQueryBuilder::PARAM_NULL : IQueryBuilder::PARAM_STR)));
		}
		$q->executeStatement();
	}

	private function update(string $table, array $values, array $where): int {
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
	public function parts(): array {
		return $this->select('part', [], 'label');
	}

	public function part(string $part): ?array {
		return $this->select('part', ['part' => $part])[0] ?? null;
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
		return $q->executeStatement() === 1;
	}

	public function unlock(string $part): void {
		$this->setPart($part, ['locked_until' => 0]);
	}

	// --- records -------------------------------------------------------------------------------
	public function records(string $part): array {
		return $this->select('record', ['part' => $part]);
	}

	public function dirty(string $part): array {
		return $this->select('record', ['part' => $part, 'dirty' => 1, 'blocked' => 0], 'changed_at');
	}

	public function record(string $part, string $uuid): ?array {
		return $this->select('record', ['part' => $part, 'uuid' => $uuid])[0] ?? null;
	}

	public function addRecord(array $values): void {
		$this->insert('record', $values);
	}

	/** Only when nobody wrote the record since it was read; false = read it again. */
	public function setRecord(array $record, array $values): bool {
		return $this->update('record', $values + ['rev' => $record['rev'] + 1], ['id' => $record['id'], 'rev' => $record['rev']]) === 1;
	}

	// --- issues --------------------------------------------------------------------------------
	public function issues(?string $part = null): array {
		return $this->select('issue', ['is_open' => 1] + ($part === null ? [] : ['part' => $part]), 'created_at', 'DESC', 200);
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
	}

	public function atomic(callable $f): mixed {
		$this->db->beginTransaction();
		try {
			$r = $f();
			$this->db->commit();
			return $r;
		} catch (\Throwable $e) {
			$this->db->rollBack();
			throw $e;
		}
	}
}
