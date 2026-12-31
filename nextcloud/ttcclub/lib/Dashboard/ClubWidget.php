<?php
declare(strict_types=1);
namespace OCA\TtcClub\Dashboard;

use OCA\TtcClub\AppInfo\Application;
use OCA\TtcClub\Service\Overview;
use OCA\TtcClub\Service\Words;
use OCP\Dashboard\IConditionalWidget;
use OCP\Dashboard\IIconWidget;
use OCP\IURLGenerator;
use OCP\Util;

/** The club on the dashboard. Who may see nothing in this app does not get it. */
class ClubWidget implements IConditionalWidget, IIconWidget {
	public function __construct(private IURLGenerator $urls, private Overview $overview, private Words $words) {
	}

	public function getId(): string {
		return Application::ID;
	}

	public function getTitle(): string {
		return 'Club';
	}

	public function getOrder(): int {
		return 1;
	}

	public function getIconClass(): string {
		return 'icon-ttcclub';
	}

	public function getIconUrl(): string {
		return $this->urls->getAbsoluteURL($this->urls->imagePath(Application::ID, 'app-dark.svg'));
	}

	public function getUrl(): ?string {
		return $this->urls->linkToRouteAbsolute('ttcclub.page.index');
	}

	public function isEnabled(): bool {
		return $this->overview->any();
	}

	public function load(): void {
		foreach ([...$this->words->board(), 'widget'] as $file) {
			Util::addScript(Application::ID, $file);
		}
		Util::addStyle(Application::ID, 'widget');
	}
}
