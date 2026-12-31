<?php
declare(strict_types=1);
namespace OCA\TtcClub\Controller;

use OCA\TtcClub\AppInfo\Application;
use OCA\TtcClub\Service\Access;
use OCA\TtcClub\Service\Coach;
use OCA\TtcClub\Service\Door;
use OCA\TtcClub\Service\Kit;
use OCA\TtcClub\Service\Store;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\AnonRateLimit;
use OCP\AppFramework\Http\Attribute\FrontpageRoute;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\Attribute\PublicPage;
use OCP\AppFramework\Http\JSONResponse;
use OCP\IRequest;
use OCP\IURLGenerator;

/**
 * Trainers without an account of Nextcloud: what they do on their phone, and how the board lets them in. They have a cookie of their
 * own, so a phone where a parent or a member is signed in does not show it to the whole family. See Coach.
 */
class TrainerController extends Controller {
	public const COOKIE = 'ttc_trainer';

	public function __construct(IRequest $request, private Door $door, private Coach $coach, private Store $store, private Kit $kit, private Access $access, private IURLGenerator $urls) {
		parent::__construct(Application::ID, $request);
	}

	private function no(string $text, int $status): JSONResponse {
		return new JSONResponse(['error' => $text], $status);
	}

	private function token(): string {
		return (string)($this->request->getCookie(self::COOKIE) ?? '');
	}

	/** For a trainer who is in: $f gets the record of the trainer. Gives what they see after it. */
	private function in(?callable $f = null): JSONResponse {
		if ($this->request->getHeader('X-Mijn') !== '1') {
			return $this->no('Ongeldige vraag.', Http::STATUS_BAD_REQUEST);
		}
		$d = $this->door->device($this->token());
		$trainer = $d === null ? null : $this->door->trainer($d['who']);
		if ($trainer === null) {
			return $this->no('Meld je opnieuw aan als trainer.', Http::STATUS_UNAUTHORIZED);
		}
		try {
			$f !== null && $f($trainer);
			$res = new JSONResponse($this->coach->get($trainer));
		} catch (\InvalidArgumentException $e) {
			return $this->no($e->getMessage(), Http::STATUS_CONFLICT);
		}
		if ($d['renew']) {
			$res->addCookie(self::COOKIE, $this->token(), Door::expires(true), 'Strict');
		}
		return $res;
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 900, period: 300)]
	#[FrontpageRoute(verb: 'GET', url: '/mijn/api/trainer')]
	public function get(): JSONResponse {
		return $this->in();
	}

	/** @param array<string, ?string> $status player => status */
	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 900, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/trainer/presence')]
	public function presence(string $training, array $status): JSONResponse {
		return $this->in(fn (array $trainer) => $this->coach->presence($trainer, $training, $status));
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 300, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/trainer/training')]
	public function training(string $training, ?string $plan = null, ?string $report = null, ?bool $cancelled = null): JSONResponse {
		return $this->in(fn (array $trainer) => $this->coach->write($trainer, $training, $plan, $report, $cancelled));
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 300, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/trainer/trial')]
	public function trial(string $training, string $id, ?bool $came = null): JSONResponse {
		return $this->in(fn (array $trainer) => $this->coach->came($trainer, $training, $id, $came));
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/trainer/out')]
	public function out(): JSONResponse {
		if ($this->request->getHeader('X-Mijn') !== '1') {
			return $this->no('Ongeldige vraag.', Http::STATUS_BAD_REQUEST);
		}
		$this->door->leave($this->token());
		$res = new JSONResponse(['ok' => true]);
		$res->invalidateCookie(self::COOKIE);
		return $res;
	}

	// --- the board -------------------------------------------------------------------------------
	/** Only for who may change the list of trainers. */
	private function board(string $id, callable $f): JSONResponse {
		$p = $this->store->part('account');
		if ($p === null || $this->access->level($p) !== 'write') {
			return $this->no('Je mag dit onderdeel hier niet wijzigen.', Http::STATUS_FORBIDDEN);
		}
		try {
			$r = $this->kit->there('account', $id, 'Deze trainer bestaat niet meer.');
			return new JSONResponse(($f($r, $this->access->name()) ?? []) + $this->coach->choices());
		} catch (\InvalidArgumentException $e) {
			return $this->no($e->getMessage(), Http::STATUS_CONFLICT);
		}
	}

	/** @param list<string> $groups */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/trainer/{id}/groups')]
	public function groups(string $id, array $groups): JSONResponse {
		return $this->board($id, function (array $r, string $who) use ($groups) {
			$this->coach->set($r['uuid'], $groups, $who);
		});
	}

	/** Shown once: only a hash of it is kept. */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/trainer/{id}/code')]
	public function code(string $id): JSONResponse {
		return $this->board($id, function (array $r, string $who) {
			if ($this->door->trainer(Door::TRAINER . $r['uuid']) === null) {
				throw new \InvalidArgumentException($this->door->coaches() ? 'Deze trainer heeft geen toegang (meer). Wijzig dat eerst op de fiche.' : 'Zet eerst het onderdeel Trainingen aan.');
			}
			$code = $this->door->give(Door::TRAINER . $r['uuid']);
			$this->store->log('cloud', $who, 'codes', 'account', $r['uuid'], $r['data']['name']);
			return ['code' => $code, 'url' => $this->urls->linkToRouteAbsolute('ttcclub.mine.index')];
		});
	}

	/** All devices signed out, and the code no longer works. */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/trainer/{id}/close')]
	public function close(string $id): JSONResponse {
		return $this->board($id, function (array $r, string $who) {
			$this->door->close(Door::TRAINER . $r['uuid']);
			$this->store->log('cloud', $who, 'closed', 'account', $r['uuid'], $r['data']['name']);
		});
	}
}
