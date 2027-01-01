<?php
declare(strict_types=1);
namespace OCA\TtcClub\AppInfo;

use OCA\TtcClub\Dashboard\ClubWidget;
use OCA\TtcClub\Dashboard\Scripts;
use OCA\TtcClub\Dashboard\TileWidget;
use OCA\TtcClub\Notification\Notifier;
use OCA\TtcClub\Service\Tiles;
use OCA\TtcClub\Service\Words;
use OCP\AppFramework\App;
use OCP\AppFramework\Bootstrap\IBootContext;
use OCP\AppFramework\Bootstrap\IBootstrap;
use OCP\AppFramework\Bootstrap\IRegistrationContext;
use OCP\IURLGenerator;
use Psr\Container\ContainerInterface;

class Application extends App implements IBootstrap {
	public const ID = 'ttcclub';

	public function __construct() {
		parent::__construct(self::ID);
	}

	public function register(IRegistrationContext $context): void {
		$context->registerDashboardWidget(ClubWidget::class);
		// One class for all the others: each gets a name of its own, for Nextcloud asks for one class per widget.
		foreach (array_keys(Tiles::ALL) as $tile) {
			$name = 'OCA\\TtcClub\\Dashboard\\Tile\\' . ucfirst($tile);
			$context->registerService($name, static fn (ContainerInterface $c) => new TileWidget($tile, $c->get(IURLGenerator::class), $c->get(Tiles::class), $c->get(Words::class), $c->get(Scripts::class)));
			$context->registerDashboardWidget($name);
		}
		$context->registerNotifierService(Notifier::class);
	}

	public function boot(IBootContext $context): void {
	}
}
