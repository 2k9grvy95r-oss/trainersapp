<?php
declare(strict_types=1);
namespace OCA\TtcClub\Controller;

use OCA\TtcClub\AppInfo\Application;
use OCA\TtcClub\Service\Access;
use OCA\TtcClub\Service\Entry;
use OCA\TtcClub\Service\Feed;
use OCA\TtcClub\Service\Guests;
use OCA\TtcClub\Service\Join;
use OCA\TtcClub\Service\Store;
use OCA\TtcClub\Service\Words;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\AnonRateLimit;
use OCP\AppFramework\Http\Attribute\FrontpageRoute;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\Attribute\PublicPage;
use OCP\AppFramework\Http\Attribute\UserRateLimit;
use OCP\AppFramework\Http\ContentSecurityPolicy;
use OCP\AppFramework\Http\DataDisplayResponse;
use OCP\AppFramework\Http\JSONResponse;
use OCP\AppFramework\Http\Response;
use OCP\AppFramework\Http\TemplateResponse;
use OCP\IAppConfig;
use OCP\IRequest;
use OCP\IURLGenerator;

/** Two forms for people without any access: who wants to become a member, and who wants to help at an event. And the agenda for a calendar. */
class JoinController extends Controller {
	public function __construct(IRequest $request, private Words $words, private Join $join, private Guests $guests, private Feed $feed, private Store $store, private Entry $entry, private Access $access, private IAppConfig $config, private IURLGenerator $urls) {
		parent::__construct(Application::ID, $request);
	}

	private function page(string $kind, string $token): TemplateResponse {
		$res = new TemplateResponse(Application::ID, 'visit', ['kind' => $kind, 'lang' => $this->words->lang(), 'title' => $this->words->in($kind === 'help' ? 'Helpen' : 'Lid worden', $this->words->lang()), 'club' => $this->config->getValueString(Application::ID, 'club') ?: 'Club', 'at' => $this->urls->linkToRoute('ttcclub.join.' . ($kind === 'help' ? 'help' : 'index'), ['token' => $token])], TemplateResponse::RENDER_AS_BLANK);
		$res->setContentSecurityPolicy(new ContentSecurityPolicy());
		return $res;
	}

	private function answer(callable $f): JSONResponse {
		if ($this->request->getHeader('X-Bestellen') !== '1') { // another website cannot send this along
			return new JSONResponse(['error' => 'Ongeldige vraag.'], Http::STATUS_BAD_REQUEST);
		}
		try {
			return new JSONResponse($f() ?? ['ok' => true]);
		} catch (\InvalidArgumentException $e) {
			return new JSONResponse(['error' => $e->getMessage()], Http::STATUS_CONFLICT);
		}
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 600, period: 300)]
	#[FrontpageRoute(verb: 'GET', url: '/lid-worden/{token}')]
	public function index(string $token): TemplateResponse {
		return $this->page('join', $token);
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 600, period: 300)]
	#[FrontpageRoute(verb: 'GET', url: '/lid-worden/{token}/form')]
	public function form(string $token): JSONResponse {
		return $this->answer(fn () => $this->join->look($token));
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 20, period: 300)]
	#[UserRateLimit(limit: 20, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/lid-worden/{token}')]
	public function send(string $token, array $form): JSONResponse {
		return $this->answer(fn () => $this->join->send($token, $form));
	}

	/** The empty form of the federation, to read before signing. */
	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 60, period: 300)]
	#[FrontpageRoute(verb: 'GET', url: '/lid-worden/{token}/formulier')]
	public function paper(string $token): Response {
		try {
			return MineMoreController::file([$this->join->paper($token), 'application/pdf'], 'aansluitingsformulier.pdf');
		} catch (\InvalidArgumentException $e) {
			return new JSONResponse(['error' => $e->getMessage()], Http::STATUS_NOT_FOUND);
		}
	}

	/** The same page, for who came to try and fills in the rest. */
	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 60, period: 300)]
	#[FrontpageRoute(verb: 'GET', url: '/lid-worden/{token}/verder/{id}')]
	public function later(string $token, string $id): TemplateResponse {
		$res = $this->page('rest', $token);
		$res->setParams(['at' => $this->urls->linkToRoute('ttcclub.join.later', ['token' => $token, 'id' => $id])] + $res->getParams());
		return $res;
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 60, period: 300)]
	#[FrontpageRoute(verb: 'GET', url: '/lid-worden/{token}/verder/{id}/form')]
	public function rest(string $token, string $id): JSONResponse {
		return $this->answer(fn () => $this->join->rest($token, $id));
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 20, period: 300)]
	#[UserRateLimit(limit: 20, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/lid-worden/{token}/verder/{id}')]
	public function complete(string $token, string $id, array $form): JSONResponse {
		return $this->answer(fn () => $this->join->complete($token, $id, $form));
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 600, period: 300)]
	#[FrontpageRoute(verb: 'GET', url: '/helpen/{token}')]
	public function help(string $token): TemplateResponse {
		return $this->page('help', $token);
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 600, period: 300)]
	#[FrontpageRoute(verb: 'GET', url: '/helpen/{token}/form')]
	public function tasks(string $token): JSONResponse {
		return $this->answer(fn () => $this->guests->look($token));
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 40, period: 300)]
	#[UserRateLimit(limit: 40, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/helpen/{token}')]
	public function take(string $token, array $form): JSONResponse {
		return $this->answer(fn () => $this->guests->take($token, $form));
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 40, period: 300)]
	#[UserRateLimit(limit: 40, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/helpen/{token}/{id}/off')]
	public function off(string $token, string $id): JSONResponse {
		return $this->answer(function () use ($token, $id) {
			$this->guests->off($token, $id);
		});
	}

	/** The agenda of one member or parent, asked for by a calendar that cannot sign in. */
	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 300, period: 300)]
	#[FrontpageRoute(verb: 'GET', url: '/mijn/kalender/{token}.ics')]
	public function calendar(string $token): DataDisplayResponse {
		$text = $this->feed->make($token, $this->config->getValueString(Application::ID, 'club') ?: 'Club');
		$res = new DataDisplayResponse($text ?? 'Deze kalender bestaat niet meer.', $text === null ? Http::STATUS_NOT_FOUND : Http::STATUS_OK, ['Content-Type' => ($text === null ? 'text/plain' : 'text/calendar') . '; charset=utf-8']);
		$res->addHeader('Cache-Control', 'private, no-cache');
		return $res;
	}

	// --- for the board -------------------------------------------------------------------------
	private function board(callable $f, string $part = 'applicant'): JSONResponse {
		$p = $this->store->part($part);
		if ($p === null || $this->access->level($p) !== 'write') {
			return new JSONResponse(['error' => 'Je mag dit onderdeel hier niet wijzigen.'], Http::STATUS_FORBIDDEN);
		}
		try {
			return new JSONResponse($f() ?? ['ok' => true]);
		} catch (\InvalidArgumentException $e) {
			return new JSONResponse(['error' => $e->getMessage()], Http::STATUS_CONFLICT);
		}
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/join/form')]
	public function set(bool $open, string $intro = '', string $thanks = ''): JSONResponse {
		return $this->board(fn () => $this->join->set($open, $intro, $thanks));
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/join/{id}/signs')]
	public function signs(string $id): JSONResponse {
		return $this->board(fn () => $this->join->signed($id));
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/join/{id}/member')]
	public function member(string $id, string $player): JSONResponse {
		return $this->board(function () use ($id, $player) {
			$this->join->member($id, $player, $this->access->name());
		});
	}

	// --- the form of the federation, for who manages the members --------------------------------
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/entry')]
	public function entry(): JSONResponse {
		return $this->board(fn () => $this->entry->get() + ['signers' => $this->entry->signers()], 'player');
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/entry')]
	public function entrySet(array $values): JSONResponse {
		return $this->board(fn () => $this->entry->set($values) + ['signers' => $this->entry->signers()], 'player');
	}

	/** The empty document, as text, for the browser fills it in. */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/entry/pdf')]
	public function entryFile(): JSONResponse {
		return $this->board(fn () => $this->entry->all(), 'player');
	}

	/** Everyone who works with Club puts in their own signature, and sees only that one. */
	private function mine(callable $f): JSONResponse {
		if (!array_filter($this->store->parts(), fn (array $p) => $this->access->level($p) !== 'none')) {
			return new JSONResponse(['error' => 'Je hebt geen toegang tot Club.'], Http::STATUS_FORBIDDEN);
		}
		try {
			$f();
			return new JSONResponse(['sign' => $this->entry->own($this->access->uid())]);
		} catch (\InvalidArgumentException $e) {
			return new JSONResponse(['error' => $e->getMessage()], Http::STATUS_CONFLICT);
		}
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/mysign')]
	public function mySign(): JSONResponse {
		return $this->mine(static fn () => null);
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/mysign')]
	public function mySignSet(string $sign): JSONResponse {
		return $this->mine(fn () => $this->entry->sign($this->access->uid(), $sign));
	}
}
