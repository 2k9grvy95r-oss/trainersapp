<?php
declare(strict_types=1);
namespace OCA\TtcClub\Migration;

use Closure;
use OCP\DB\ISchemaWrapper;
use OCP\DB\Types;
use OCP\Migration\IOutput;
use OCP\Migration\SimpleMigrationStep;

/** Parts that belong to another part (the points of a meeting, the deals of a sponsor). */
class Version000200Date20261229150000 extends SimpleMigrationStep {
	public function changeSchema(IOutput $output, Closure $schemaClosure, array $options): ?ISchemaWrapper {
		/** @var ISchemaWrapper $schema */
		$schema = $schemaClosure();
		$t = $schema->getTable('ttcclub_part');
		if (!$t->hasColumn('parent')) {
			$t->addColumn('parent', Types::STRING, ['notnull' => false, 'length' => 40]);
			$t->addColumn('sort', Types::BIGINT, ['notnull' => true, 'default' => 0]);
			$t->addColumn('key_fields', Types::TEXT, ['notnull' => false]); // these fields make the id of a record
		}
		return $schema;
	}
}
