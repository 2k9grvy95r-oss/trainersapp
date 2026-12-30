<?php
declare(strict_types=1);
namespace OCA\TtcClub\Migration;

use Closure;
use OCP\DB\ISchemaWrapper;
use OCP\DB\Types;
use OCP\Migration\IOutput;
use OCP\Migration\SimpleMigrationStep;

/** A question with answers to choose from, in the chat. See Chat. */
class Version001700Date20261230210000 extends SimpleMigrationStep {
	public function changeSchema(IOutput $output, Closure $schemaClosure, array $options): ?ISchemaWrapper {
		/** @var ISchemaWrapper $schema */
		$schema = $schemaClosure();
		$t = $schema->getTable('ttcclub_chat');
		if ($t->hasColumn('poll')) {
			return null;
		}
		$t->addColumn('poll', Types::TEXT, ['notnull' => false]); // the answers to choose from, and who chose what
		$t->addColumn('poll_rev', Types::INTEGER, ['notnull' => true, 'default' => 0]); // goes up with every vote, so that two at once both count
		return $schema;
	}
}
