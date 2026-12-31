<?php
declare(strict_types=1);
namespace OCA\TtcClub\Migration;

use Closure;
use OCP\DB\ISchemaWrapper;
use OCP\DB\Types;
use OCP\Migration\IOutput;
use OCP\Migration\SimpleMigrationStep;

/** Which person of the club has which account of Nextcloud, and the groups of the club. See People. */
class Version002500Date20261231170000 extends SimpleMigrationStep {
	public function changeSchema(IOutput $output, Closure $schemaClosure, array $options): ?ISchemaWrapper {
		/** @var ISchemaWrapper $schema */
		$schema = $schemaClosure();
		if ($schema->hasTable('ttcclub_link')) {
			return null;
		}
		$t = $schema->createTable('ttcclub_link');
		$t->addColumn('id', Types::BIGINT, ['autoincrement' => true, 'notnull' => true]);
		$t->addColumn('who', Types::STRING, ['notnull' => true, 'length' => 60]); // player:…, guardian:… or account:… with the id of the record
		$t->addColumn('uid', Types::STRING, ['notnull' => true, 'length' => 64]); // the account of Nextcloud
		$t->setPrimaryKey(['id']);
		$t->addUniqueIndex(['who'], 'ttcclub_link_who');
		$t = $schema->createTable('ttcclub_circle');
		$t->addColumn('id', Types::BIGINT, ['autoincrement' => true, 'notnull' => true]);
		$t->addColumn('name', Types::STRING, ['notnull' => true, 'length' => 80]);
		$t->addColumn('gid', Types::STRING, ['notnull' => false, 'length' => 64]); // the group of Nextcloud that goes with it
		$t->setPrimaryKey(['id']);
		$t->addUniqueIndex(['gid'], 'ttcclub_circle_gid');
		$t = $schema->createTable('ttcclub_in');
		$t->addColumn('id', Types::BIGINT, ['autoincrement' => true, 'notnull' => true]);
		$t->addColumn('circle', Types::BIGINT, ['notnull' => true]);
		$t->addColumn('who', Types::STRING, ['notnull' => true, 'length' => 70]); // as in ttcclub_link, or user:… for an account
		$t->setPrimaryKey(['id']);
		$t->addUniqueIndex(['circle', 'who'], 'ttcclub_in_one');
		return $schema;
	}
}
