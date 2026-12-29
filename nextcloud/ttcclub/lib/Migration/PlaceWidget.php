<?php
declare(strict_types=1);
namespace OCA\TtcClub\Migration;

use OCA\TtcClub\AppInfo\Application;
use OCP\Config\IUserConfig;
use OCP\IAppConfig;
use OCP\Migration\IOutput;
use OCP\Migration\IRepairStep;

/** Puts the club first on the dashboard: for new users, and once for who already chose their own widgets. Who takes it off afterwards keeps it off. */
class PlaceWidget implements IRepairStep {
	public function __construct(private IAppConfig $config, private IUserConfig $users) {
	}

	public function getName(): string {
		return 'Club op het dashboard zetten';
	}

	public function run(IOutput $output): void {
		if ($this->config->getValueBool(Application::ID, 'widget_placed')) {
			return;
		}
		$with = static function (string $layout): string {
			$ids = array_filter(explode(',', $layout), static fn (string $id) => $id !== '');
			return implode(',', in_array(Application::ID, $ids, true) ? $ids : [Application::ID, ...$ids]);
		};
		$this->config->setValueString('dashboard', 'layout', $with($this->config->getValueString('dashboard', 'layout', 'recommendations,spreed,mail,calendar')));
		foreach ($this->users->getValuesByUsers('dashboard', 'layout') as $uid => $layout) {
			$this->users->setValueString((string)$uid, 'dashboard', 'layout', $with((string)$layout));
		}
		$this->config->setValueBool(Application::ID, 'widget_placed', true);
	}
}
