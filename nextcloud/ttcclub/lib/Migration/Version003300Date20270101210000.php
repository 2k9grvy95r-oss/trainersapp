<?php
declare(strict_types=1);
namespace OCA\TtcClub\Migration;

use Closure;
use OCP\DB\ISchemaWrapper;
use OCP\Migration\IOutput;
use OCP\Migration\SimpleMigrationStep;

/** Reading one part in order no longer walks through the records of all the others. */
class Version003300Date20270101210000 extends SimpleMigrationStep {
	public function changeSchema(IOutput $output, Closure $schemaClosure, array $options): ?ISchemaWrapper {
		/** @var ISchemaWrapper $schema */
		$schema = $schemaClosure();
		$t = $schema->getTable('ttcclub_record');
		if ($t->hasIndex('ttcclub_record_list')) {
			return null;
		}
		$t->addIndex(['part', 'id'], 'ttcclub_record_list');
		return $schema;
	}
}
