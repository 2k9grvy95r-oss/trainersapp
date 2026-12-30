<?php
declare(strict_types=1);
namespace OCA\TtcClub\Migration;

use Closure;
use OCP\DB\ISchemaWrapper;
use OCP\DB\Types;
use OCP\Migration\IOutput;
use OCP\Migration\SimpleMigrationStep;

/** Chat, and messages on the phones of members and parents. See Chat, Notes and WebPush. */
class Version001500Date20261230190000 extends SimpleMigrationStep {
	public function changeSchema(IOutput $output, Closure $schemaClosure, array $options): ?ISchemaWrapper {
		/** @var ISchemaWrapper $schema */
		$schema = $schemaClosure();
		$new = function (string $name) use ($schema) {
			if ($schema->hasTable('ttcclub_' . $name)) {
				return null;
			}
			$t = $schema->createTable('ttcclub_' . $name);
			$t->addColumn('id', Types::BIGINT, ['autoincrement' => true, 'notnull' => true, 'unsigned' => true]);
			$t->setPrimaryKey(['id']);
			return $t;
		};
		$big = ['notnull' => true];
		if ($t = $new('chat')) {
			$t->addColumn('channel', Types::STRING, ['notnull' => true, 'length' => 150]);
			$t->addColumn('author', Types::STRING, ['notnull' => true, 'length' => 200]); // as in ttcclub_door, or "nc:" and the account
			$t->addColumn('name', Types::STRING, ['notnull' => true, 'length' => 200]);
			$t->addColumn('text', Types::TEXT, ['notnull' => true]);
			$t->addColumn('created_at', Types::BIGINT, $big);
			$t->addColumn('hidden_by', Types::STRING, ['notnull' => false, 'length' => 80]);
			$t->addColumn('reported_at', Types::BIGINT, ['notnull' => false]);
			$t->addColumn('settled', Types::SMALLINT, ['notnull' => true, 'default' => 0]);
			$t->addIndex(['channel', 'id'], 'ttcclub_chat_ch');
		}
		if ($t = $new('chat_seat')) { // how far someone read, and what they chose for that chat
			$t->addColumn('channel', Types::STRING, ['notnull' => true, 'length' => 150]);
			$t->addColumn('who', Types::STRING, ['notnull' => true, 'length' => 200]);
			$t->addColumn('seen', Types::BIGINT, ['notnull' => true, 'default' => 0]);
			$t->addColumn('muted', Types::SMALLINT, ['notnull' => true, 'default' => 0]);
			$t->addColumn('stopped', Types::SMALLINT, ['notnull' => true, 'default' => 0]);
			$t->addUniqueIndex(['channel', 'who'], 'ttcclub_seat_uq');
		}
		if ($t = $new('push')) { // a phone that wants messages
			$t->addColumn('hash', Types::STRING, ['notnull' => true, 'length' => 64]); // of the address at Apple, Google or Mozilla
			$t->addColumn('who', Types::STRING, ['notnull' => true, 'length' => 200]);
			$t->addColumn('device', Types::STRING, ['notnull' => true, 'length' => 64]); // ttcclub_door: signed out there means no messages
			$t->addColumn('data', Types::TEXT, ['notnull' => true]);
			$t->addColumn('created_at', Types::BIGINT, $big);
			$t->addUniqueIndex(['hash'], 'ttcclub_push_uq');
			$t->addIndex(['who'], 'ttcclub_push_who');
		}
		if ($t = $new('note')) { // still to be sent
			$t->addColumn('push', Types::BIGINT, $big);
			$t->addColumn('data', Types::TEXT, ['notnull' => true]);
			$t->addColumn('created_at', Types::BIGINT, $big);
			$t->addColumn('claimed_at', Types::BIGINT, ['notnull' => true, 'default' => 0]);
			$t->addColumn('tries', Types::INTEGER, ['notnull' => true, 'default' => 0]);
		}
		return $schema;
	}
}
