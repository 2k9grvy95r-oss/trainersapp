<?php
declare(strict_types=1);
namespace OCA\TtcClub\Controller;

use OCA\TtcClub\AppInfo\Application;
use OCA\TtcClub\Service\Access;
use OCA\TtcClub\Service\Figures;
use OCA\TtcClub\Service\Store;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\FrontpageRoute;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\JSONResponse;
use OCP\IRequest;

/** The figures of the players, for who sees Competitie. Members see their own: see MineMoreController. */
class FiguresController extends Controller {
	public function __construct(IRequest $request, private Store $store, private Access $access, private Figures $figures) {
		parent::__construct(Application::ID, $request);
	}

	private function may(callable $f): JSONResponse {
		$p = $this->store->part('ic_team');
		if ($p === null || $this->access->level($p) === 'none') {
			return new JSONResponse(['error' => 'Je hebt geen toegang tot dit onderdeel.'], Http::STATUS_FORBIDDEN);
		}
		try {
			return new JSONResponse($f());
		} catch (\InvalidArgumentException $e) {
			return new JSONResponse(['error' => $e->getMessage()], Http::STATUS_CONFLICT);
		}
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/figures')]
	public function all(int $season = 0): JSONResponse {
		return $this->may(fn () => $this->figures->all($season));
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/figures/player/{id}')]
	public function player(string $id): JSONResponse {
		return $this->may(fn () => $this->figures->player($id));
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/figures/match/{id}')]
	public function before(string $id): JSONResponse {
		return $this->may(fn () => $this->figures->before($id));
	}

	/** Administrators only: what was read from the federation and where it is kept. */
	#[FrontpageRoute(verb: 'GET', url: '/api/admin/figures')]
	public function kept(): JSONResponse {
		return new JSONResponse($this->figures->kept());
	}

	/** Administrators only: the next questions to the federation, about ten seconds. The page asks again as long as something is left. */
	#[FrontpageRoute(verb: 'POST', url: '/api/admin/figures')]
	public function step(bool $again = false): JSONResponse {
		try {
			$again && $this->figures->again();
			$until = time() + 8;
			do {
				$left = $this->figures->step();
			} while ($left > 0 && time() < $until);
			return new JSONResponse(['left' => $left] + $this->figures->kept());
		} catch (\RuntimeException $e) {
			return new JSONResponse(['error' => $e->getMessage()], Http::STATUS_CONFLICT);
		}
	}
}
