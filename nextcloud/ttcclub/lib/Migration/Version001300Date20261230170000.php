<?php
declare(strict_types=1);
namespace OCA\TtcClub\Migration;

use Closure;
use OCP\DB\ISchemaWrapper;
use OCP\DB\Types;
use OCP\Migration\IOutput;
use OCP\Migration\SimpleMigrationStep;

/** Who of the members and parents gets in: the codes that were given, and the devices that signed in with one. */
class Version001300Date20261230170000 extends SimpleMigrationStep {
	public function changeSchema(IOutput $output, Closure $schemaClosure, array $options): ?ISchemaWrapper {
		/** @var ISchemaWrapper $schema */
		$schema = $schemaClosure();
		if (!$schema->hasTable('ttcclub_door')) {
			$t = $schema->createTable('ttcclub_door');
			$t->addColumn('id', Types::BIGINT, ['autoincrement' => true, 'notnull' => true, 'unsigned' => true]);
			$t->addColumn('kind', Types::STRING, ['notnull' => true, 'length' => 8]);     // code | device
			$t->addColumn('hash', Types::STRING, ['notnull' => true, 'length' => 64]);    // never the code or the token itself
			$t->addColumn('who', Types::STRING, ['notnull' => true, 'length' => 200]);    // an e-mail address, or the id of a member without one
			$t->addColumn('uses', Types::INTEGER, ['notnull' => true, 'default' => 0]);   // a code: how many more devices
			$t->addColumn('mailed', Types::SMALLINT, ['notnull' => true, 'default' => 0]);
			$t->addColumn('name', Types::STRING, ['notnull' => false, 'length' => 80]);   // a device: which kind
			$t->addColumn('created_at', Types::BIGINT, ['notnull' => true]);
			$t->addColumn('seen_at', Types::BIGINT, ['notnull' => false]);
			$t->addColumn('until', Types::BIGINT, ['notnull' => true]);
			$t->setPrimaryKey(['id']);
			$t->addUniqueIndex(['hash'], 'ttcclub_door_uq');
			$t->addIndex(['who'], 'ttcclub_door_who');
		}
		return $schema;
	}
}
