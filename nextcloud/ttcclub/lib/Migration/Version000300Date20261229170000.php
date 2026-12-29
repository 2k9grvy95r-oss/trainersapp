<?php
declare(strict_types=1);
namespace OCA\TtcClub\Migration;

use Closure;
use OCP\DB\ISchemaWrapper;
use OCP\DB\Types;
use OCP\Migration\IOutput;
use OCP\Migration\SimpleMigrationStep;

/** What may be done with a part: { readonly, nodelete }. */
class Version000300Date20261229170000 extends SimpleMigrationStep {
	public function changeSchema(IOutput $output, Closure $schemaClosure, array $options): ?ISchemaWrapper {
		/** @var ISchemaWrapper $schema */
		$schema = $schemaClosure();
		$t = $schema->getTable('ttcclub_part');
		if (!$t->hasColumn('rules')) {
			$t->addColumn('rules', Types::TEXT, ['notnull' => false]);
		}
		return $schema;
	}
}
