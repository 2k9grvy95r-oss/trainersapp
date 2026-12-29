<?php
declare(strict_types=1);
namespace OCA\TtcClub\AppInfo;

use OCA\TtcClub\Dashboard\ClubWidget;
use OCP\AppFramework\App;
use OCP\AppFramework\Bootstrap\IBootContext;
use OCP\AppFramework\Bootstrap\IBootstrap;
use OCP\AppFramework\Bootstrap\IRegistrationContext;

class Application extends App implements IBootstrap {
	public const ID = 'ttcclub';

	public function __construct() {
		parent::__construct(self::ID);
	}

	public function register(IRegistrationContext $context): void {
		$context->registerDashboardWidget(ClubWidget::class);
	}

	public function boot(IBootContext $context): void {
	}
}
