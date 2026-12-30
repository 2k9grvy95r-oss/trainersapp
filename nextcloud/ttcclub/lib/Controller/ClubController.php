<?php
declare(strict_types=1);
namespace OCA\TtcClub\Controller;

use OCA\TtcClub\AppInfo\Application;
use OCA\TtcClub\Service\Access;
use OCA\TtcClub\Service\Camps;
use OCA\TtcClub\Service\Kit;
use OCA\TtcClub\Service\Ladder;
use OCA\TtcClub\Service\Shop;
use OCA\TtcClub\Service\Store;
use OCA\TtcClub\Service\Surveys;
use OCA\TtcClub\Service\Tour;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\FrontpageRoute;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\JSONResponse;
use OCP\AppFramework\Http\Response;
use OCP\IRequest;

/** Running the shop, the ladder, tournaments, camps and surveys. The rules are in the service of each. */
class ClubController extends Controller {
	public function __construct(IRequest $request, private Store $store, private Access $access, private Kit $kit, private Shop $shop, private Ladder $ladder, private Tour $tour, private Camps $camps, private Surveys $surveys) {
		parent::__construct(Application::ID, $request);
	}

	private function level(string $part): string {
		$p = $this->store->part($part);
		return $p === null ? 'none' : $this->access->level($p);
	}

	/** $f runs when this user may read or write the part. */
	private function may(string $part, bool $write, callable $f): Response {
		$level = $this->level($part);
		if ($level !== 'write' && ($write || $level !== 'read')) {
			return new JSONResponse(['error' => $write ? 'Je mag dit onderdeel hier niet wijzigen.' : 'Je hebt geen toegang tot dit onderdeel.'], Http::STATUS_FORBIDDEN);
		}
		try {
			$got = $f($this->access->name());
			return $got instanceof Response ? $got : new JSONResponse($got ?? ['ok' => true]);
		} catch (\InvalidArgumentException $e) {
			return new JSONResponse(['error' => $e->getMessage()], Http::STATUS_CONFLICT);
		}
	}

	private function books(): bool {
		return $this->level('fin_category') === 'write';
	}

	private function member(string $id): array {
		return $this->kit->there('player', $id, 'Dit lid bestaat niet meer.');
	}

	// --- shop ----------------------------------------------------------------------------------
	/** @param array<string, list<string>> $lists */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/club/shop/item/{id}/combine')]
	public function combine(string $id, array $lists = []): Response {
		return $this->may('shop_item', true, fn (string $who) => ['new' => $this->shop->combine($id, $lists, $who)]);
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/club/shop/item/{id}/photo')]
	public function photoSet(string $id, ?string $file = null): Response {
		return $this->may('shop_item', true, function (string $who) use ($id, $file) {
			$this->shop->photo($id, $file, $who);
		});
	}

	#[NoAdminRequired]
	#[NoCSRFRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/club/shop/item/{id}/photo')]
	public function photo(string $id): Response {
		return $this->may('shop_item', false, fn () => MineMoreController::file($this->shop->picture($id, true)));
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/club/shop/stock/{id}')]
	public function stock(string $id, ?int $change = null, ?int $count = null, string $why = ''): Response {
		return $this->may('shop_item', true, function (string $who) use ($id, $change, $count, $why) {
			$this->shop->count($id, $change, $count, $why, $who);
		});
	}

	/** An order that someone gave to the board. */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/club/shop/order')]
	public function order(array $order, string $name): Response {
		return $this->may('shop_item', true, fn (string $who) => $this->shop->place($order, $name, '', $who));
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/club/shop/order/{id}/status')]
	public function orderStatus(string $id, string $status): Response {
		return $this->may('shop_item', true, function (string $who) use ($id, $status) {
			$status === 'cancelled' ? $this->shop->cancel($id, null, $who) : $this->shop->status($id, $status, $who);
		});
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/club/shop/order/{id}/pay')]
	public function orderPay(string $id, bool $paid, array $values = []): Response {
		return $this->may('shop_item', true, function (string $who) use ($id, $paid, $values) {
			$this->shop->pay($id, $paid, array_filter($values, 'is_string'), $this->books(), $who);
		});
	}

	// --- ladder --------------------------------------------------------------------------------
	/** @param list<string> $players */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/club/ladder/{id}/add')]
	public function ladderAdd(string $id, array $players): Response {
		return $this->may('ladder', true, function (string $who) use ($id, $players) {
			$this->ladder->add($id, $players, $who, true);
		});
	}

	/** @param list<string> $order */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/club/ladder/{id}/order')]
	public function ladderOrder(string $id, array $order): Response {
		return $this->may('ladder', true, function (string $who) use ($id, $order) {
			$this->ladder->order($id, $order, $who);
		});
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/club/ladder/match/{id}')]
	public function ladderResult(string $id, int $sa, int $sb): Response {
		return $this->may('ladder', true, function (string $who) use ($id, $sa, $sb) {
			$this->ladder->result($id, $sa, $sb, null, $who);
		});
	}

	// --- tournaments ---------------------------------------------------------------------------
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/club/tour/{id}')]
	public function tourView(string $id): Response {
		return $this->may('club_tour', false, fn () => $this->tour->view($id));
	}

	/** @param list<string> $players members; $name and $ranking: a guest */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/club/tour/{id}/enter')]
	public function tourEnter(string $id, array $players = [], string $name = '', string $ranking = ''): Response {
		return $this->may('club_tour', true, function (string $who) use ($id, $players, $name, $ranking) {
			foreach ($players as $p) {
				$this->tour->enter($id, $this->member(is_string($p) ? $p : ''), '', '', $who, true);
			}
			if ($players === []) {
				$this->tour->enter($id, null, $name, $ranking, $who, true);
			}
		});
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/club/tour/{id}/step')]
	public function tourStep(string $id, string $step, int $n = 0): Response {
		return $this->may('club_tour', true, function (string $who) use ($id, $step, $n) {
			match ($step) {
				'draw' => $this->tour->draw($id, $n, $who),
				'knockout' => $this->tour->knockout($id, $n, $who),
				'back' => $this->tour->back($id, $who),
				'finish' => $this->tour->finish($id, $who),
				default => throw new \InvalidArgumentException('Ongeldige vraag.'),
			};
			return $this->tour->view($id);
		});
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/club/tour/match/{id}')]
	public function tourResult(string $id, ?int $sa = null, ?int $sb = null): Response {
		return $this->may('club_tour', true, fn (string $who) => $this->tour->view($this->tour->result($id, $sa, $sb, null, $who)));
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/club/tour/entry/{id}/out')]
	public function tourOut(string $id): Response {
		return $this->may('club_tour', true, function (string $who) use ($id) {
			$this->tour->out($id, $who);
		});
	}

	// --- camps ---------------------------------------------------------------------------------
	/** @param list<string> $players members; $name: someone else */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/club/camp/{id}/enter')]
	public function campEnter(string $id, array $players = [], string $name = '', string $answer = ''): Response {
		return $this->may('camp', true, function (string $who) use ($id, $players, $name, $answer) {
			foreach ($players as $p) {
				$this->camps->enter($id, $this->member(is_string($p) ? $p : ''), '', $answer, '', $who, true);
			}
			if ($players === []) {
				$this->camps->enter($id, null, $name, $answer, '', $who, true);
			}
		});
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/club/camp/in/{id}/leave')]
	public function campLeave(string $id): Response {
		return $this->may('camp', true, function (string $who) use ($id) {
			$this->camps->leave($id, null, $who);
		});
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/club/camp/in/{id}/pay')]
	public function campPay(string $id, bool $paid, array $values = []): Response {
		return $this->may('camp', true, function (string $who) use ($id, $paid, $values) {
			$this->camps->pay($id, $paid, array_filter($values, 'is_string'), $this->books(), $who);
		});
	}

	// --- surveys -------------------------------------------------------------------------------
	/** @param list<array> $questions */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/club/survey/{id}/questions')]
	public function questions(string $id, array $questions): Response {
		return $this->may('survey', true, function (string $who) use ($id, $questions) {
			$this->surveys->ask($id, $questions, $who);
		});
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/club/survey/{id}')]
	public function results(string $id): Response {
		return $this->may('survey', false, fn () => $this->surveys->results($id));
	}
}
