<?php
declare(strict_types=1);
namespace OCA\TtcClub\Dashboard;

use OCA\TtcClub\AppInfo\Application;
use OCA\TtcClub\Service\Tiles;
use OCA\TtcClub\Service\Words;
use OCP\Dashboard\IConditionalWidget;
use OCP\Dashboard\IIconWidget;
use OCP\IURLGenerator;

/** One of the widgets of Tiles on the dashboard of Nextcloud. Only who may see the part can choose it. */
class TileWidget implements IConditionalWidget, IIconWidget {
	public function __construct(private string $tile, private IURLGenerator $urls, private Tiles $tiles, private Words $words, private Scripts $scripts) {
	}

	public function getId(): string {
		return Tiles::name($this->tile);
	}

	public function getTitle(): string {
		return 'Club: ' . $this->words->in(Tiles::ALL[$this->tile][1], $this->words->lang());
	}

	public function getOrder(): int {
		return 20 + (int)array_search($this->tile, array_keys(Tiles::ALL), true);
	}

	public function getIconClass(): string {
		return 'icon-ttcclub';
	}

	public function getIconUrl(): string {
		return $this->urls->getAbsoluteURL($this->urls->imagePath(Application::ID, 'app-dark.svg'));
	}

	public function getUrl(): ?string {
		return $this->urls->linkToRouteAbsolute('ttcclub.page.index') . '#' . Tiles::ALL[$this->tile][3];
	}

	public function isEnabled(): bool {
		return $this->tiles->may($this->tile);
	}

	public function load(): void {
		$this->scripts->load($this->getId());
	}
}
