<?php
declare(strict_types=1);
namespace OCA\TtcClub\Controller;

use OCA\TtcClub\AppInfo\Application;
use OCA\TtcClub\Service\Access;
use OCA\TtcClub\Service\Advice;
use OCA\TtcClub\Service\Drills;
use OCA\TtcClub\Service\Kit;
use OCA\TtcClub\Service\Rating;
use OCA\TtcClub\Service\Store;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\FrontpageRoute;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\DataDisplayResponse;
use OCP\AppFramework\Http\JSONResponse;
use OCP\AppFramework\Http\Response;
use OCP\IRequest;
use OCP\IUserSession;

/** The exercises, and preparing a training with them. */
class DrillController extends Controller {
	public function __construct(IRequest $request, private Store $store, private Access $access, private Drills $drills, private Rating $rating, private Advice $advice, private Kit $kit, private IUserSession $session) {
		parent::__construct(Application::ID, $request);
	}

	private function may(string $part, bool $write, callable $f): Response {
		$p = $this->store->part($part);
		$level = $p === null ? 'none' : $this->access->level($p);
		if ($level !== 'write' && ($write || $level !== 'read')) {
			return new JSONResponse(['error' => $write ? 'Je mag dit onderdeel hier niet wijzigen.' : 'Je hebt geen toegang tot dit onderdeel.'], Http::STATUS_FORBIDDEN);
		}
		try {
			$got = $f();
			return $got instanceof Response ? $got : new JSONResponse($got ?? ['ok' => true]);
		} catch (\InvalidArgumentException $e) {
			return new JSONResponse(['error' => $e->getMessage()], Http::STATUS_CONFLICT);
		}
	}

	/** These come with a version of the app and never change in it: the address holds the version. */
	public static function fixed(string $data, string $type): Response {
		return new DataDisplayResponse($data, Http::STATUS_OK, ['Content-Type' => $type, 'Cache-Control' => 'private, max-age=2592000, immutable', 'X-Content-Type-Options' => 'nosniff']);
	}

	private function uid(): string {
		return (string)$this->session->getUser()?->getUID();
	}

	#[NoAdminRequired]
	#[NoCSRFRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/drill/cards')]
	public function cards(): Response {
		return $this->may('drill', false, fn () => self::fixed($this->drills->cards(), 'application/json; charset=utf-8'));
	}

	#[NoAdminRequired]
	#[NoCSRFRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/drill/drawing/{name}')]
	public function drawing(string $name): Response {
		// Also for who does not see the bank itself but a training or a player with exercises.
		foreach (['training_group', 'assessment', 'drill'] as $part) {
			$p = $this->store->part($part);
			if ($p !== null && $this->access->level($p) !== 'none') {
				break;
			}
		}
		return $this->may($part, false, fn () => self::fixed($this->drills->drawing($name), 'image/webp'));
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/drill/stars')]
	public function stars(): Response {
		return $this->may('drill', false, fn () => ['stars' => $this->drills->stars($this->uid())]);
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/drill/star')]
	public function star(string $card, bool $on): Response {
		return $this->may('drill', false, fn () => ['stars' => $this->drills->star($this->uid(), $card, $on)]);
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/drill/program/{id}')]
	public function program(string $id): Response {
		return $this->may('training_group', false, fn () => $this->drills->program('training', $id));
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/drill/program/{id}')]
	public function save(string $id, array $blocks, string $rev = ''): Response {
		return $this->may('training_group', true, fn () => $this->drills->save($id, $blocks, $rev, $this->access->name()));
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/drill/program/{id}/keep')]
	public function keep(string $id, string $name): Response {
		return $this->may('training_group', true, fn () => $this->drills->keep($id, $name, $this->access->name()));
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/drill/form/{id}')]
	public function form(string $id): Response {
		return $this->may('training_group', false, fn () => $this->drills->program('training_form', $id));
	}

	private function training(string $id): array {
		return $this->kit->there('training', $id, 'Deze training bestaat niet meer.');
	}

	/** How a training went: only for who may see the follow-up of players. */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/drill/rate/{id}')]
	public function rates(string $id): Response {
		return $this->may('assessment', true, fn () => $this->rating->get($this->training($id)));
	}

	/** @param array<string, mixed> $values see Rating::set */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/drill/rate/{id}')]
	public function rate(string $id, array $values): Response {
		return $this->may('assessment', true, fn () => $this->rating->set($this->training($id), $values, $this->access->name()));
	}

	/** A training for the players who come. Whose point it is and what is in the assessments: only with the rights to the follow-up. */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/drill/propose/{id}')]
	public function propose(string $id, int $seed = 0): Response {
		$p = $this->store->part('assessment');
		$all = $p !== null && $this->access->level($p) !== 'none';
		return $this->may('training_group', true, fn () => $this->advice->training($this->training($id), $all ? 'all' : 'coach', $all, $seed));
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/drill/player/{id}')]
	public function player(string $id): Response {
		return $this->may('assessment', false, fn () => $this->advice->player($this->kit->there('player', $id, 'Dit lid bestaat niet meer.')['uuid'], 'all'));
	}
}
