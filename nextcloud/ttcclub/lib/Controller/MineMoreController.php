<?php
declare(strict_types=1);
namespace OCA\TtcClub\Controller;

use OCA\TtcClub\AppInfo\Application;
use OCA\TtcClub\Service\Attest;
use OCA\TtcClub\Service\Away;
use OCA\TtcClub\Service\Calls;
use OCA\TtcClub\Service\Chat;
use OCA\TtcClub\Service\Claims;
use OCA\TtcClub\Service\Door;
use OCA\TtcClub\Service\Extra;
use OCA\TtcClub\Service\Figures;
use OCA\TtcClub\Service\Kit;
use OCA\TtcClub\Service\Lineup;
use OCA\TtcClub\Service\Mine;
use OCA\TtcClub\Service\Notes;
use OCA\TtcClub\Service\Orders;
use OCA\TtcClub\Service\WebPush;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\AnonRateLimit;
use OCP\AppFramework\Http\Attribute\FrontpageRoute;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\Attribute\PublicPage;
use OCP\AppFramework\Http\DataDisplayResponse;
use OCP\AppFramework\Http\JSONResponse;
use OCP\AppFramework\Http\Response;
use OCP\IAppConfig;
use OCP\IRequest;

/** What members and parents do beside their card: expense notes, orders, helping, transport and the certificate. See MineController. */
class MineMoreController extends Controller {
	use InsideMine;

	public function __construct(IRequest $request, private Door $door, private Mine $mine, private Chat $chat, private Notes $notes, private WebPush $push, private Extra $extra, private IAppConfig $config,
		private Claims $claims, private Orders $orders, private Calls $calls, private Lineup $lineup, private Attest $attest, private Figures $figures, private Away $away) {
		parent::__construct(Application::ID, $request);
	}

	/** A file for this page only: it asks for it with its header, so it never opens by a link. */
	public static function file(array $f, string $name = ''): Response {
		return new DataDisplayResponse($f[0], Http::STATUS_OK, ['Content-Type' => $f[1], 'Cache-Control' => 'private, no-store', 'X-Content-Type-Options' => 'nosniff', 'Content-Security-Policy' => "default-src 'none'; sandbox"] + ($name === '' ? [] : ['Content-Disposition' => 'attachment; filename="' . $name . '"']));
	}

	/** Only of who they see: themselves, or their child. */
	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 120, period: 300)]
	#[FrontpageRoute(verb: 'GET', url: '/mijn/api/figures/{player}')]
	public function figures(string $player): Response {
		return $this->in(function (array $people) use ($player) {
			$m = $this->one($people, $player);
			if (!$this->figures->open()) {
				throw new \InvalidArgumentException('De cijfers staan niet aan.');
			}
			return new JSONResponse($this->figures->player($m['r']['uuid']));
		});
	}

	/** @param array<string, mixed> $note see Claims::hand */
	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 60, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/claim')]
	public function claim(string $player, array $note): Response {
		return $this->in(function (array $people, string $who) use ($player, $note) {
			$m = $this->one($people, $player);
			if (Mine::minor($m) && $m['is'] === 'self') {
				throw new \InvalidArgumentException('Vraag aan een ouder om de nota in te dienen.');
			}
			$this->claims->hand($who, $m['is'] === 'parent' ? $this->mine->actor($m) : Mine::name($m), $note);
			return null;
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 60, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/claim/{id}/back')]
	public function claimBack(string $id): Response {
		return $this->in(function (array $people, string $who) use ($id) {
			$this->claims->back($who, $id, $this->mine->actor($people[0]));
			return null;
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 300, period: 300)]
	#[FrontpageRoute(verb: 'GET', url: '/mijn/api/claim/{id}/file')]
	public function claimFile(string $id): Response {
		return $this->in(fn (array $people, string $who) => self::file($this->claims->photo($id, $who)));
	}

	/** @param array<string, mixed> $order see Orders::place */
	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 120, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/order')]
	public function order(string $token, array $order): Response {
		return $this->in(function (array $people, string $who) use ($token, $order) {
			$placed = $this->orders->place($token, $order, $who);
			return new JSONResponse(['placed' => $placed, 'me' => $this->all($people, $who)]);
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 300, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/call')]
	public function call(string $event, string $player, string $reply, string $note = ''): Response {
		return $this->in(function (array $people) use ($event, $player, $reply, $note) {
			$m = $this->one($people, $player);
			$this->calls->reply($event, $m, $reply, $note, $this->mine->actor($m));
			return null;
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 300, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/confirm')]
	public function confirm(string $match, string $player, bool $ok, string $note = ''): Response {
		return $this->in(function (array $people) use ($match, $player, $ok, $note) {
			$m = $this->one($people, $player);
			$this->lineup->confirm($match, $m, $ok, $note, $this->mine->actor($m));
			return null;
		});
	}

	/** @param array<string, mixed> $values see Away::save */
	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 200, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/away')]
	public function away(string $player, array $values, string $id = ''): Response {
		return $this->in(function (array $people) use ($player, $values, $id) {
			$m = $this->one($people, $player);
			$this->away->save($m, $id, $values, $this->mine->actor($m));
			return null;
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 200, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/away/{id}/delete')]
	public function awayDelete(string $id, string $player): Response {
		return $this->in(function (array $people) use ($player, $id) {
			$this->one($people, $player);
			$this->away->delete($player, $id);
			return null;
		});
	}

	/** @param list<int> $days */
	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 300, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/wish')]
	public function wish(string $player, array $days, string $note = ''): Response {
		return $this->in(function (array $people) use ($player, $days, $note) {
			$m = $this->one($people, $player);
			$this->lineup->wish($player, $days, $note, $this->mine->actor($m));
			return null;
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 300, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/ride')]
	public function ride(string $match, string $player, string $kind, int $seats = 0, string $note = ''): Response {
		return $this->in(function (array $people) use ($match, $player, $kind, $seats, $note) {
			$m = $this->one($people, $player, true);
			$this->lineup->ride($match, $player, $kind, $seats, $note, $this->mine->actor($m));
			return new JSONResponse($this->mine->match($people, $match));
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 300, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/seat')]
	public function seat(string $match, string $player, string $driver = ''): Response {
		return $this->in(function (array $people) use ($match, $player, $driver) {
			$m = $this->one($people, $player, true);
			$this->lineup->seat($match, $player, $driver, $this->mine->actor($m));
			return new JSONResponse($this->mine->match($people, $match));
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 60, period: 300)]
	#[FrontpageRoute(verb: 'GET', url: '/mijn/api/attest/{fee}')]
	public function attest(string $fee): Response {
		return $this->in(function (array $people) use ($fee) {
			$mine = array_merge([], ...array_map(fn (array $p) => array_column($p['fees'], 'id'), $this->mine->get($people, '')['people']));
			if (!in_array($fee, $mine, true)) {
				throw new \InvalidArgumentException('Dit lidgeld bestaat niet meer.');
			}
			[$pdf, $name] = $this->attest->make($fee);
			return self::file([$pdf, 'application/pdf'], $name);
		});
	}
}
