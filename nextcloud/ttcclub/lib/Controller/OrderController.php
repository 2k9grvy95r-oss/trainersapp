<?php
declare(strict_types=1);
namespace OCA\TtcClub\Controller;

use OCA\TtcClub\AppInfo\Application;
use OCA\TtcClub\Service\Orders;
use OCA\TtcClub\Service\Words;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\AnonRateLimit;
use OCP\AppFramework\Http\Attribute\FrontpageRoute;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\Attribute\PublicPage;
use OCP\AppFramework\Http\Attribute\UserRateLimit;
use OCP\AppFramework\Http\ContentSecurityPolicy;
use OCP\AppFramework\Http\JSONResponse;
use OCP\AppFramework\Http\TemplateResponse;
use OCP\IAppConfig;
use OCP\IRequest;
use OCP\IURLGenerator;

/** Ordering a meal without signing in, for who has the link of the event. */
class OrderController extends Controller {
	public function __construct(IRequest $request, private Words $words, private Orders $orders, private IAppConfig $config, private IURLGenerator $urls) {
		parent::__construct(Application::ID, $request);
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 600, period: 300)]
	#[FrontpageRoute(verb: 'GET', url: '/bestellen/{token}')]
	public function index(string $token): TemplateResponse {
		$res = new TemplateResponse(Application::ID, 'order', ['lang' => $this->words->lang(), 'title' => $this->words->in('Bestellen', $this->words->lang()), 'club' => $this->config->getValueString(Application::ID, 'club') ?: 'Club', 'at' => $this->urls->linkToRoute('ttcclub.order.index', ['token' => $token])], TemplateResponse::RENDER_AS_BLANK);
		$res->setContentSecurityPolicy(new ContentSecurityPolicy());
		return $res;
	}

	private function answer(callable $f): JSONResponse {
		if ($this->request->getHeader('X-Bestellen') !== '1') { // another website cannot send this along
			return new JSONResponse(['error' => 'Ongeldige vraag.'], Http::STATUS_BAD_REQUEST);
		}
		try {
			return new JSONResponse($f());
		} catch (\InvalidArgumentException $e) {
			return new JSONResponse(['error' => $e->getMessage()], Http::STATUS_CONFLICT);
		}
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 600, period: 300)]
	#[FrontpageRoute(verb: 'GET', url: '/bestellen/{token}/menu')]
	public function menu(string $token): JSONResponse {
		return $this->answer(fn () => $this->orders->look($token));
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 40, period: 300)]
	#[UserRateLimit(limit: 40, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/bestellen/{token}')]
	public function place(string $token, array $order): JSONResponse {
		return $this->answer(fn () => $this->orders->place($token, $order));
	}
}
