<?php
declare(strict_types=1);
namespace OCA\TtcClub\Controller;

use OCA\TtcClub\AppInfo\Application;
use OCA\TtcClub\Service\Camps;
use OCA\TtcClub\Service\Chat;
use OCA\TtcClub\Service\Door;
use OCA\TtcClub\Service\Extra;
use OCA\TtcClub\Service\Fields;
use OCA\TtcClub\Service\Ladder;
use OCA\TtcClub\Service\Mine;
use OCA\TtcClub\Service\Notes;
use OCA\TtcClub\Service\Shop;
use OCA\TtcClub\Service\Surveys;
use OCA\TtcClub\Service\Tour;
use OCA\TtcClub\Service\WebPush;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http\Attribute\AnonRateLimit;
use OCP\AppFramework\Http\Attribute\FrontpageRoute;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\Attribute\PublicPage;
use OCP\AppFramework\Http\JSONResponse;
use OCP\AppFramework\Http\Response;
use OCP\IAppConfig;
use OCP\IRequest;

/** What members and parents do in the shop, on the ladder, in tournaments, for camps and with surveys. See MineController. */
class MineClubController extends Controller {
	use InsideMine;

	public function __construct(IRequest $request, private Door $door, private Mine $mine, private Chat $chat, private Notes $notes, private WebPush $push, private Extra $extra, private IAppConfig $config,
		private Shop $shop, private Ladder $ladder, private Tour $tour, private Camps $camps, private Surveys $surveys) {
		parent::__construct(Application::ID, $request);
	}

	/** @return list<string> the members this visitor speaks for */
	private function ids(array $people): array {
		return Mine::ids(array_values(array_filter($people, static fn (array $m) => $m['is'] === 'self' || Mine::minor($m))));
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 600, period: 300)]
	#[FrontpageRoute(verb: 'GET', url: '/mijn/api/club/shop/{id}/photo')]
	public function photo(string $id): Response {
		return $this->in(function () use ($id) {
			$res = MineMoreController::file($this->shop->picture($id));
			$res->addHeader('Cache-Control', 'private, max-age=86400');
			return $res;
		});
	}

	/** @param array<string, mixed> $order see Shop::place */
	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 60, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/club/shop')]
	public function order(string $player, array $order): Response {
		return $this->in(function (array $people, string $who) use ($player, $order) {
			$m = $this->one($people, $player, true);
			$placed = $this->shop->place($order, Mine::name($m), $who, $this->mine->actor($m));
			return new JSONResponse(['placed' => $placed, 'me' => $this->all($people, $who)]);
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 120, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/club/shop/{id}/cancel')]
	public function cancel(string $id): Response {
		return $this->in(function (array $people, string $who) use ($id) {
			$this->shop->cancel($id, $who, $this->mine->actor($people[0]));
			return null;
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 120, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/club/ladder/{id}/join')]
	public function join(string $id, string $player): Response {
		return $this->in(function (array $people, string $who) use ($id, $player) {
			$m = $this->one($people, $player, true);
			$this->ladder->add($id, [$player], $this->mine->actor($m));
			return null;
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 120, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/club/ladder/row/{row}')]
	public function row(string $row, string $do): Response {
		return $this->in(function (array $people, string $who) use ($row, $do) {
			$m = $this->one($people, $this->ladder->player($row), $do === 'leave');
			match ($do) {
				'leave' => $this->ladder->leave($row),
				'pause', 'back' => $this->ladder->pause($row, $do === 'pause', $this->mine->actor($m)),
				default => throw new \InvalidArgumentException('Ongeldige vraag.'),
			};
			return null;
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 120, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/club/ladder/row/{row}/challenge')]
	public function challenge(string $row, string $other): Response {
		return $this->in(function (array $people, string $who) use ($row, $other) {
			$m = $this->one($people, $this->ladder->player($row));
			$this->ladder->challenge($row, $other, $this->mine->actor($m));
			return null;
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 120, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/club/ladder/match/{id}')]
	public function ladderResult(string $id, int $sa, int $sb): Response {
		return $this->in(function (array $people, string $who) use ($id, $sa, $sb) {
			$this->ladder->result($id, $sa, $sb, $this->ids($people), $this->mine->actor($people[0]));
			return null;
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 120, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/club/tour/{id}/enter')]
	public function tourEnter(string $id, string $player, bool $in): Response {
		return $this->in(function (array $people, string $who) use ($id, $player, $in) {
			$m = $this->one($people, $player, true);
			$in ? $this->tour->enter($id, $m['r'], '', '', $this->mine->actor($m)) : $this->tour->withdraw($id, $player);
			return null;
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 120, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/club/tour/match/{id}')]
	public function tourResult(string $id, int $sa, int $sb): Response {
		return $this->in(function (array $people, string $who) use ($id, $sa, $sb) {
			$this->tour->result($id, $sa, $sb, $this->ids($people), $this->mine->actor($people[0]));
			return null;
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 120, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/club/camp/{id}/enter')]
	public function campEnter(string $id, string $player, string $answer = ''): Response {
		return $this->in(function (array $people, string $who) use ($id, $player, $answer) {
			$m = $this->one($people, $player, true);
			$this->camps->enter($id, $m['r'], '', $answer, $who, $this->mine->actor($m));
			return null;
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 120, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/club/camp/{id}/leave')]
	public function campLeave(string $id, string $player): Response {
		return $this->in(function (array $people, string $who) use ($id, $player) {
			$m = $this->one($people, $player, true);
			$this->camps->leave(Fields::keyId(['camp', 'player'], ['camp' => $id, 'player' => $player]), [$player], $this->mine->actor($m));
			return null;
		});
	}

	/** @param array<string, mixed> $answers see Surveys::answer */
	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 120, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/club/survey/{id}')]
	public function survey(string $id, array $answers): Response {
		return $this->in(function (array $people, string $who) use ($id, $answers) {
			$name = implode(' en ', array_unique(array_map(static fn (array $m) => $m['is'] === 'self' ? Mine::name($m) : 'Ouder van ' . Mine::name($m), $people)));
			$this->surveys->answer($id, $answers, $who, mb_substr($name, 0, 200));
			return null;
		});
	}
}
