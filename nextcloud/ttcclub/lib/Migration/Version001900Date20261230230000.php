<?php
declare(strict_types=1);
namespace OCA\TtcClub\Migration;

use Closure;
use OCP\DB\ISchemaWrapper;
use OCP\DB\Types;
use OCP\Migration\IOutput;
use OCP\Migration\SimpleMigrationStep;

/** Every game of our players, of this and earlier seasons. Too many to be records of a part. See Figures. */
class Version001900Date20261230230000 extends SimpleMigrationStep {
	public function changeSchema(IOutput $output, Closure $schemaClosure, array $options): ?ISchemaWrapper {
		/** @var ISchemaWrapper $schema */
		$schema = $schemaClosure();
		if ($schema->hasTable('ttcclub_game')) {
			return null;
		}
		$t = $schema->createTable('ttcclub_game');
		$t->addColumn('id', Types::BIGINT, ['autoincrement' => true, 'notnull' => true]);
		$t->addColumn('player', Types::STRING, ['notnull' => true, 'length' => 36]); // the member, see the part player
		$t->addColumn('season', Types::INTEGER, ['notnull' => true]);                // number at the federation: 27 = 2026-2027
		$t->addColumn('hash', Types::STRING, ['notnull' => true, 'length' => 32]);   // which game it is
		$t->addColumn('day', Types::STRING, ['notnull' => true, 'length' => 10]);
		$t->addColumn('kind', Types::STRING, ['notnull' => true, 'length' => 1]);    // C = interclub, T = tournament
		$t->addColumn('opponent', Types::STRING, ['notnull' => false, 'length' => 20]); // number at the federation
		$t->addColumn('name', Types::STRING, ['notnull' => false, 'length' => 120]);
		$t->addColumn('ranking', Types::STRING, ['notnull' => false, 'length' => 8]);
		$t->addColumn('club', Types::STRING, ['notnull' => false, 'length' => 120]);
		$t->addColumn('label', Types::STRING, ['notnull' => false, 'length' => 250]); // the tournament, or the number of the match
		$t->addColumn('home', Types::SMALLINT, ['notnull' => false]);                // 1 = at home, 0 = away
		$t->addColumn('won', Types::SMALLINT, ['notnull' => true, 'default' => 0]);
		$t->addColumn('sets_for', Types::SMALLINT, ['notnull' => false]);
		$t->addColumn('sets_against', Types::SMALLINT, ['notnull' => false]);
		$t->addColumn('sets', Types::STRING, ['notnull' => false, 'length' => 120]); // 11-9,5-11: the points of our player first
		$t->setPrimaryKey(['id']);
		$t->addUniqueIndex(['player', 'season', 'hash'], 'ttcclub_game_one');
		return $schema;
	}
}
