<?php
declare(strict_types=1);
namespace OCA\TtcClub\Controller;

use OCA\TtcClub\AppInfo\Application;
use OCA\TtcClub\Service\Access;
use OCA\TtcClub\Service\Attest;
use OCA\TtcClub\Service\Away;
use OCA\TtcClub\Service\Calls;
use OCA\TtcClub\Service\Claims;
use OCA\TtcClub\Service\Lineup;
use OCA\TtcClub\Service\Orders;
use OCA\TtcClub\Service\Store;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\FrontpageRoute;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\JSONResponse;
use OCP\AppFramework\Http\Response;
use OCP\IRequest;
use OCP\IURLGenerator;

/** The other side of what members do: the treasurer, who runs an event, who calls a meeting, and who sets up the teams. */
class MoreController extends Controller {
	public function __construct(IRequest $request, private Store $store, private Access $access, private Claims $claims, private Orders $orders, private Calls $calls, private Lineup $lineup, private Attest $attest, private IURLGenerator $urls, private Away $away) {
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

	// --- expense notes -------------------------------------------------------------------------
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/more/claims')]
	public function claimsOpen(): Response {
		return $this->may('fin_category', false, fn () => ['open' => $this->claims->open()]);
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/more/claims')]
	public function claimsSet(bool $open): Response {
		return $this->may('fin_category', true, function () use ($open) {
			$this->claims->set($open);
			return ['open' => $this->claims->open()];
		});
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/more/claim/{id}')]
	public function claim(string $id, string $status, array $values = []): Response {
		return $this->may('fin_category', true, function (string $who) use ($id, $status, $values) {
			$this->claims->settle($id, $status, array_filter($values, 'is_string'), $who);
		});
	}

	/** Opened as a picture or pdf in a new tab. It can hold nothing that runs. */
	#[NoAdminRequired]
	#[NoCSRFRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/more/claim/{id}/file')]
	public function claimFile(string $id): Response {
		return $this->may('fin_category', false, function () use ($id) {
			$f = $this->claims->photo($id);
			return MineMoreController::file($f, $f[1] === 'application/pdf' ? 'ticket.pdf' : '');
		});
	}

	// --- orders --------------------------------------------------------------------------------
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/more/order/{id}')]
	public function order(string $id, string $status, array $values = []): Response {
		return $this->may('volunteer_event', true, function (string $who) use ($id, $status, $values) {
			$this->orders->settle($id, $status, array_filter($values, 'is_string'), $this->level('fin_category') === 'write', $who);
		});
	}

	/** An order that came by phone or on paper. */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/more/orders/{token}')]
	public function orderAdd(string $token, array $order): Response {
		return $this->may('volunteer_event', true, fn (string $who) => $this->orders->place($token, $order, '', $who));
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/more/orders/{token}')]
	public function orderLink(string $token): Response {
		return $this->may('volunteer_event', false, fn () => ['url' => $this->urls->linkToRouteAbsolute('ttcclub.order.index', ['token' => $token]), 'menu' => $this->orders->look($token)]);
	}

	// --- calls and invitations -----------------------------------------------------------------
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/more/call/{event}')]
	public function callWho(string $event): Response {
		return $this->may('volunteer_event', true, fn () => $this->calls->choices($event, $this->level('player') !== 'none') + ['url' => $this->urls->linkToRouteAbsolute('ttcclub.mine.index')]);
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/more/call/{event}')]
	public function call(string $event, string $to, string $text): Response {
		return $this->may('volunteer_event', true, fn (string $who) => ['people' => $this->calls->send($event, $to, $text, $who)]);
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/more/meeting')]
	public function guests(): Response {
		return $this->may('board_meeting', false, fn () => ['me' => $this->access->uid(), 'people' => array_map(static fn (string|int $id, string $name) => ['id' => (string)$id, 'name' => $name], array_keys($this->calls->guests()), $this->calls->guests())]);
	}

	/** @param list<string> $who */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/more/meeting/{id}/invite')]
	public function invite(string $id, array $who): Response {
		return $this->may('board_meeting', true, fn (string $by) => ['people' => $this->calls->invite($id, $who, $by)]);
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/more/meeting/{id}/reply')]
	public function coming(string $id, string $reply, string $note = ''): Response {
		return $this->may('board_meeting', false, function () use ($id, $reply, $note) {
			$this->calls->coming($id, $this->access->uid(), $reply, $note);
		});
	}

	// --- line-up -------------------------------------------------------------------------------
	/** @param list<string> $players */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/more/lineup/{match}')]
	public function lineup(string $match, array $players): Response {
		return $this->may('ic_team', true, function (string $who) use ($match, $players) {
			$this->lineup->set($match, $players, $who);
		});
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/more/lineup/{match}/publish')]
	public function publish(string $match): Response {
		return $this->may('ic_team', true, fn (string $who) => $this->lineup->publish($match, $who));
	}

	/** By a trainer, for a member who told it. @param array<string, mixed> $values see Away::save */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/more/away/{player}')]
	public function away(string $player, array $values = [], string $id = '', bool $delete = false): Response {
		return $this->may($this->level('ic_team') === 'write' ? 'ic_team' : 'training_group', true, function (string $who) use ($player, $values, $id, $delete) {
			if ($delete) {
				$this->away->delete($player, $id);
			} else {
				$r = $this->store->record('player', $player);
				if ($r === null || $r['deleted_at'] !== null) {
					throw new \InvalidArgumentException('Dit lid bestaat niet meer.');
				}
				$this->away->save(['r' => $r], $id, $values, $who);
			}
			return ['away' => $this->away->all()];
		});
	}

	/** @param list<int> $days */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/more/wish/{player}')]
	public function wish(string $player, array $days, string $note = ''): Response {
		return $this->may('ic_team', true, function (string $who) use ($player, $days, $note) {
			$this->lineup->wish($player, $days, $note, $who);
		});
	}

	// --- certificate ---------------------------------------------------------------------------
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/more/attest')]
	public function attest(): Response {
		return $this->may('player', true, fn () => $this->attest->get() + ['ready' => $this->attest->ready()]);
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/more/attest')]
	public function attestSet(array $values): Response {
		return $this->may('player', true, function () use ($values) {
			$this->attest->set($values);
			return $this->attest->get() + ['ready' => $this->attest->ready()];
		});
	}

	#[NoAdminRequired]
	#[NoCSRFRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/more/attest/{fee}')]
	public function attestMake(string $fee): Response {
		return $this->may('player', false, function () use ($fee) {
			[$pdf, $name] = $this->attest->make($fee);
			return MineMoreController::file([$pdf, 'application/pdf'], $name);
		});
	}
}
