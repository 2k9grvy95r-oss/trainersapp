<?php
declare(strict_types=1);
namespace OCA\TtcClub\Controller;

use OCA\TtcClub\AppInfo\Application;
use OCA\TtcClub\Service\Access;
use OCA\TtcClub\Service\Door;
use OCA\TtcClub\Service\Store;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\FrontpageRoute;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\JSONResponse;
use OCP\IAppConfig;
use OCP\IRequest;
use OCP\IURLGenerator;

/** The board gives members and parents their code, and takes it back. Only for who may change the members. */
class DoorController extends Controller {
	public function __construct(IRequest $request, private Door $door, private Store $store, private Access $access, private IURLGenerator $urls, private IAppConfig $config) {
		parent::__construct(Application::ID, $request);
	}

	private function no(string $text, int $status = Http::STATUS_FORBIDDEN): JSONResponse {
		return new JSONResponse(['error' => $text], $status);
	}

	private function may(): bool {
		$p = $this->store->part('player');
		return $p !== null && $this->access->level($p) === 'write';
	}

	private function state(array $more = []): JSONResponse {
		return new JSONResponse($more + ['open' => $this->door->open(), 'mails' => $this->door->mails(), 'admin' => $this->access->admin(), 'club' => $this->config->getValueString(Application::ID, 'club'),
			'url' => $this->urls->linkToRouteAbsolute('ttcclub.mine.index'), 'people' => $this->door->everyone()]);
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/door')]
	public function show(): JSONResponse {
		return $this->may() ? $this->state() : $this->no('Je hebt geen toegang tot dit onderdeel.');
	}

	/** New codes. They are shown once: only a hash of them is kept. @param list<string> $who */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/door/codes')]
	public function codes(array $who): JSONResponse {
		if (!$this->may()) {
			return $this->no('Je mag geen codes maken.');
		}
		if (!$this->door->open()) {
			return $this->no('De toegang voor leden staat nog uit.', Http::STATUS_CONFLICT);
		}
		$people = array_column($this->door->everyone(), null, 'who');
		$codes = [];
		foreach ($who as $w) {
			if (!is_string($w) || !isset($people[$w])) {
				return $this->no('Dit adres staat niet meer bij een lid.', Http::STATUS_NOT_FOUND);
			}
		}
		foreach (array_unique($who) as $w) {
			$codes[] = ['who' => $w, 'names' => $people[$w]['names'], 'mail' => $people[$w]['mail'], 'code' => $this->door->give($w)];
		}
		$this->store->log('cloud', $this->access->name(), 'codes', 'player', null, count($codes) === 1 ? $codes[0]['names'][0] : count($codes) . ' codes');
		return $this->state(['codes' => $codes]);
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/door/close')]
	public function close(string $who): JSONResponse {
		if (!$this->may()) {
			return $this->no('Je mag de toegang niet wijzigen.');
		}
		$name = array_column($this->door->everyone(), 'names', 'who')[$who][0] ?? null;
		$this->door->close($who);
		$this->store->log('cloud', $this->access->name(), 'closed', 'player', null, $name);
		return $this->state();
	}

	/** Opening the entrance is for administrators of this Nextcloud. */
	#[FrontpageRoute(verb: 'POST', url: '/api/admin/door')]
	public function set(bool $open, bool $mail = false): JSONResponse {
		$this->door->set($open, $mail);
		$this->store->log('cloud', $this->access->name(), $open ? 'door_open' : 'door_shut');
		return $this->state();
	}
}
