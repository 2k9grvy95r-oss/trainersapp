<?php
declare(strict_types=1);
namespace OCA\TtcClub\Migration;

use Closure;
use OCP\DB\ISchemaWrapper;
use OCP\DB\Types;
use OCP\Migration\IOutput;
use OCP\Migration\SimpleMigrationStep;

class Version000100Date20261229120000 extends SimpleMigrationStep {
	public function changeSchema(IOutput $output, Closure $schemaClosure, array $options): ?ISchemaWrapper {
		/** @var ISchemaWrapper $schema */
		$schema = $schemaClosure();
		$id = ['autoincrement' => true, 'notnull' => true, 'unsigned' => true];

		if (!$schema->hasTable('ttcclub_part')) {
			$t = $schema->createTable('ttcclub_part');
			$t->addColumn('id', Types::BIGINT, $id);
			$t->addColumn('part', Types::STRING, ['notnull' => true, 'length' => 40]);
			$t->addColumn('label', Types::STRING, ['notnull' => true, 'length' => 80]);
			$t->addColumn('enabled', Types::SMALLINT, ['notnull' => true, 'default' => 0]);
			$t->addColumn('direction', Types::STRING, ['notnull' => true, 'length' => 8, 'default' => 'both']);
			$t->addColumn('pull_cursor', Types::STRING, ['notnull' => false, 'length' => 60]);
			$t->addColumn('status', Types::STRING, ['notnull' => true, 'length' => 16, 'default' => 'new']);
			$t->addColumn('message', Types::STRING, ['notnull' => false, 'length' => 500]);
			$t->addColumn('last_sync', Types::BIGINT, ['notnull' => false]);
			$t->addColumn('remote_count', Types::BIGINT, ['notnull' => false]);
			$t->addColumn('locked_until', Types::BIGINT, ['notnull' => true, 'default' => 0]);
			$t->addColumn('fields', Types::TEXT, ['notnull' => false]);      // in use
			$t->addColumn('new_fields', Types::TEXT, ['notnull' => false]);  // offered by the app, not in use
			$t->addColumn('access', Types::TEXT, ['notnull' => false]);      // group => read | write
			$t->setPrimaryKey(['id']);
			$t->addUniqueIndex(['part'], 'ttcclub_part_uq');
		}
		if (!$schema->hasTable('ttcclub_record')) {
			$t = $schema->createTable('ttcclub_record');
			$t->addColumn('id', Types::BIGINT, $id);
			$t->addColumn('part', Types::STRING, ['notnull' => true, 'length' => 40]);
			$t->addColumn('uuid', Types::STRING, ['notnull' => true, 'length' => 36]);
			$t->addColumn('data', Types::TEXT, ['notnull' => true]);         // as it stands here
			$t->addColumn('base', Types::TEXT, ['notnull' => false]);        // as both sides last agreed
			$t->addColumn('times', Types::TEXT, ['notnull' => false]);       // field => when it changed here (ms)
			$t->addColumn('version', Types::BIGINT, ['notnull' => false]);   // version of the app
			$t->addColumn('dirty', Types::SMALLINT, ['notnull' => true, 'default' => 0]);
			$t->addColumn('blocked', Types::SMALLINT, ['notnull' => true, 'default' => 0]); // refused by the app, wait for a change
			$t->addColumn('rev', Types::BIGINT, ['notnull' => true, 'default' => 0]);       // every write here
			$t->addColumn('changed_at', Types::BIGINT, ['notnull' => true]);
			$t->addColumn('changed_by', Types::STRING, ['notnull' => false, 'length' => 80]);
			$t->addColumn('deleted_at', Types::BIGINT, ['notnull' => false]);
			$t->setPrimaryKey(['id']);
			$t->addUniqueIndex(['part', 'uuid'], 'ttcclub_record_uq');
			$t->addIndex(['part', 'dirty'], 'ttcclub_record_dirty');
		}
		if (!$schema->hasTable('ttcclub_issue')) {
			$t = $schema->createTable('ttcclub_issue');
			$t->addColumn('id', Types::BIGINT, $id);
			$t->addColumn('part', Types::STRING, ['notnull' => true, 'length' => 40]);
			$t->addColumn('uuid', Types::STRING, ['notnull' => true, 'length' => 36]);
			$t->addColumn('title', Types::STRING, ['notnull' => false, 'length' => 200]);
			$t->addColumn('kind', Types::STRING, ['notnull' => true, 'length' => 16]); // decide | double | refused | undeleted
			$t->addColumn('field', Types::STRING, ['notnull' => false, 'length' => 60]);
			$t->addColumn('cloud', Types::TEXT, ['notnull' => false]);
			$t->addColumn('app', Types::TEXT, ['notnull' => false]);
			$t->addColumn('winner', Types::STRING, ['notnull' => false, 'length' => 8]);
			$t->addColumn('is_open', Types::SMALLINT, ['notnull' => true, 'default' => 1]);
			$t->addColumn('created_at', Types::BIGINT, ['notnull' => true]);
			$t->addColumn('closed_by', Types::STRING, ['notnull' => false, 'length' => 80]);
			$t->setPrimaryKey(['id']);
			$t->addIndex(['part', 'is_open'], 'ttcclub_issue_open');
		}
		if (!$schema->hasTable('ttcclub_log')) {
			$t = $schema->createTable('ttcclub_log');
			$t->addColumn('id', Types::BIGINT, $id);
			$t->addColumn('at', Types::BIGINT, ['notnull' => true]);
			$t->addColumn('actor', Types::STRING, ['notnull' => false, 'length' => 80]);
			$t->addColumn('side', Types::STRING, ['notnull' => true, 'length' => 8]); // cloud | app
			$t->addColumn('part', Types::STRING, ['notnull' => false, 'length' => 40]);
			$t->addColumn('uuid', Types::STRING, ['notnull' => false, 'length' => 36]);
			$t->addColumn('title', Types::STRING, ['notnull' => false, 'length' => 200]);
			$t->addColumn('action', Types::STRING, ['notnull' => true, 'length' => 24]);
			$t->addColumn('detail', Types::TEXT, ['notnull' => false]);
			$t->setPrimaryKey(['id']);
			$t->addIndex(['at'], 'ttcclub_log_at');
		}
		return $schema;
	}
}
