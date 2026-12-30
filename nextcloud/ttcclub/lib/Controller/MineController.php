<?php
declare(strict_types=1);
namespace OCA\TtcClub\Controller;

use OCA\TtcClub\AppInfo\Application;
use OCA\TtcClub\Service\Chat;
use OCA\TtcClub\Service\Door;
use OCA\TtcClub\Service\Mine;
use OCA\TtcClub\Service\Notes;
use OCA\TtcClub\Service\WebPush;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\AnonRateLimit;
use OCP\AppFramework\Http\Attribute\FrontpageRoute;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\Attribute\PublicPage;
use OCP\AppFramework\Http\Attribute\UserRateLimit;
use OCP\AppFramework\Http\ContentSecurityPolicy;
use OCP\AppFramework\Http\DataDisplayResponse;
use OCP\AppFramework\Http\JSONResponse;
use OCP\AppFramework\Http\TemplateResponse;
use OCP\IAppConfig;
use OCP\IRequest;
use OCP\IURLGenerator;
use OCP\Mail\IMailer;
use Psr\Log\LoggerInterface;

/**
 * The club for members and parents: a page of its own, without an account of Nextcloud. See Door for who gets in and Mine for what
 * they see. Every request but the page itself needs the header X-Mijn: another website cannot send that along.
 */
class MineController extends Controller {
	private const COOKIE = 'ttc_mijn';
	private const SHUT = 'De toegang voor leden staat nog niet open. Vraag het aan het bestuur.';

	public function __construct(IRequest $request, private Door $door, private Mine $mine, private Chat $chat, private Notes $notes, private WebPush $push, private IAppConfig $config, private IURLGenerator $urls, private IMailer $mailer, private LoggerInterface $logger) {
		parent::__construct(Application::ID, $request);
	}

	private function no(string $text, int $status): JSONResponse {
		return new JSONResponse(['error' => $text], $status);
	}

	private function club(): string {
		return $this->config->getValueString(Application::ID, 'club') ?: 'Club';
	}

	private function token(): string {
		return (string)($this->request->getCookie(self::COOKIE) ?? '');
	}

	/** For who is in: $f gets the members they see. */
	private function in(callable $f): JSONResponse {
		if ($this->request->getHeader('X-Mijn') !== '1') {
			return $this->no('Ongeldige vraag.', Http::STATUS_BAD_REQUEST);
		}
		if (!$this->door->open()) {
			return $this->no(self::SHUT, Http::STATUS_SERVICE_UNAVAILABLE);
		}
		$d = $this->door->device($this->token());
		$people = $d === null ? [] : $this->door->people($d['who']);
		if ($people === []) {
			return $this->no('Meld je aan.', Http::STATUS_UNAUTHORIZED);
		}
		try {
			$res = $f($people, $d['who']) ?? new JSONResponse($this->all($people, $d['who']));
		} catch (\InvalidArgumentException $e) {
			return $this->no($e->getMessage(), Http::STATUS_CONFLICT);
		}
		if ($d['renew']) {
			$res->addCookie(self::COOKIE, $this->token(), Door::expires(), 'Strict');
		}
		return $res;
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[FrontpageRoute(verb: 'GET', url: '/mijn')]
	public function index(): TemplateResponse {
		$res = new TemplateResponse(Application::ID, 'mine', ['club' => $this->club(), 'open' => $this->door->open(), 'mails' => $this->door->mails(), 'base' => $this->urls->linkToRoute('ttcclub.mine.index'),
			'board' => $this->urls->linkToRoute('ttcclub.page.index')], TemplateResponse::RENDER_AS_BLANK);
		$csp = new ContentSecurityPolicy();
		$csp->addAllowedWorkerSrcDomain("'self'");
		$res->setContentSecurityPolicy($csp);
		return $res;
	}

	/** So that a phone can put it on the home screen as an app of its own. */
	#[PublicPage]
	#[NoCSRFRequired]
	#[FrontpageRoute(verb: 'GET', url: '/mijn/manifest.json')]
	public function manifest(): JSONResponse {
		$page = $this->urls->linkToRoute('ttcclub.mine.index');
		return new JSONResponse(['id' => $page, 'name' => $this->club(), 'short_name' => 'Mijn club', 'lang' => 'nl', 'start_url' => $page, 'scope' => $page, 'display' => 'standalone', 'background_color' => '#07142f', 'theme_color' => '#07142f',
			'icons' => array_map(fn (int $n) => ['src' => $this->urls->imagePath(Application::ID, "mijn-$n.png"), 'sizes' => "{$n}x$n", 'type' => 'image/png', 'purpose' => 'any'], [192, 512])]);
	}

	/** Mails a code. The answer is the same for an address the club does not know. */
	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 30, period: 600)]
	#[UserRateLimit(limit: 30, period: 600)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/code')]
	public function code(string $email): JSONResponse {
		if ($this->request->getHeader('X-Mijn') !== '1') {
			return $this->no('Ongeldige vraag.', Http::STATUS_BAD_REQUEST);
		}
		if (!$this->door->open() || !$this->door->mails()) {
			return $this->no($this->door->open() ? 'Vraag je code aan het bestuur.' : self::SHUT, Http::STATUS_SERVICE_UNAVAILABLE);
		}
		$end = microtime(true) + 3;
		$email = Door::mail($email);
		if (filter_var($email, FILTER_VALIDATE_EMAIL) && $this->door->people($email) !== []) {
			$code = $this->door->quick($email, 30);
			try {
				if ($code !== null) {
					$m = $this->mailer->createMessage();
					$m->setTo([$email]);
					$m->setSubject('Je code voor ' . $this->club());
					$m->setPlainBody("Dag,\n\nJe code om je aan te melden bij " . $this->club() . ":\n\n$code\n\nDe code werkt 30 minuten, voor één toestel.\nHeb je dit niet gevraagd? Dan hoef je niets te doen.\n\n" . $this->club());
					$this->mailer->send($m);
				}
			} catch (\Throwable $e) {
				$this->logger->error('Code not mailed', ['app' => Application::ID, 'exception' => $e]);
			}
		}
		usleep((int)max(0, ($end - microtime(true)) * 1000000)); // the time it takes tells nothing either
		return new JSONResponse(['ok' => true]);
	}

	#[PublicPage]
	#[NoCSRFRequired]
	// Many can share one address on a club evening, so not the brute force protection of Nextcloud: ten typing errors would shut out
	// everybody there. With 30^8 codes this many tries find nothing.
	#[AnonRateLimit(limit: 60, period: 300)]
	#[UserRateLimit(limit: 60, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/enter')]
	public function enter(string $code): JSONResponse {
		if ($this->request->getHeader('X-Mijn') !== '1') {
			return $this->no('Ongeldige vraag.', Http::STATUS_BAD_REQUEST);
		}
		if (!$this->door->open()) {
			return $this->no(self::SHUT, Http::STATUS_SERVICE_UNAVAILABLE);
		}
		$agent = $this->request->getHeader('User-Agent');
		$token = $this->door->enter($code, preg_match('/iPhone|iPad|Android|Windows|Macintosh|Linux/', $agent, $x) ? $x[0] : 'Toestel');
		if ($token === null) {
			return $this->no('Deze code werkt niet (meer). Kijk ze na of vraag een nieuwe.', Http::STATUS_FORBIDDEN);
		}
		$res = new JSONResponse(['ok' => true]);
		$res->addCookie(self::COOKIE, $token, Door::expires(), 'Strict');
		return $res;
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/out')]
	public function out(): JSONResponse {
		if ($this->request->getHeader('X-Mijn') !== '1') {
			return $this->no('Ongeldige vraag.', Http::STATUS_BAD_REQUEST);
		}
		$this->notes->forget($this->door->id($this->token()));
		$this->door->leave($this->token());
		$res = new JSONResponse(['ok' => true]);
		$res->invalidateCookie(self::COOKIE);
		return $res;
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 900, period: 300)]
	#[FrontpageRoute(verb: 'GET', url: '/mijn/api/me')]
	public function me(): JSONResponse {
		return $this->in(static fn () => null);
	}

	/** A code for a second device, shown on this one. */
	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 10, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/again')]
	public function again(): JSONResponse {
		return $this->in(fn (array $people, string $who) => new JSONResponse(['code' => $this->door->quick($who, 30) ?? throw new \InvalidArgumentException('Wacht een minuut en probeer opnieuw.')]));
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 300, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/card')]
	public function card(string $player, array $values): JSONResponse {
		return $this->in(function (array $people) use ($player, $values) {
			$this->mine->card($people, $player, $values);
			return $this->fresh();
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 300, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/consent')]
	public function consent(string $player, string $name, string $value): JSONResponse {
		return $this->in(function (array $people) use ($player, $name, $value) {
			$this->mine->consent($people, $player, $name, $value);
			return $this->fresh();
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 300, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/activity')]
	public function activity(string $activity, string $player, int $people, string $answer = ''): JSONResponse {
		return $this->in(function (array $all) use ($activity, $player, $people, $answer) {
			$this->mine->activity($all, $activity, $player, $people, $answer);
			return $this->fresh();
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 300, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/help')]
	public function help(string $need, string $player, bool $on): JSONResponse {
		return $this->in(function (array $people) use ($need, $player, $on) {
			$this->mine->helper($people, $need, $player, $on);
			return $this->fresh();
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 300, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/training')]
	public function training(string $training, string $player, bool $coming, string $reason = ''): JSONResponse {
		return $this->in(function (array $people) use ($training, $player, $coming, $reason) {
			$this->mine->training($people, $training, $player, $coming, $reason);
			return $this->fresh();
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 300, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/available')]
	public function available(string $match, string $player, string $reply, string $note = ''): JSONResponse {
		return $this->in(function (array $people) use ($match, $player, $reply, $note) {
			$this->mine->available($people, $match, $player, $reply, $note);
			return $this->fresh();
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 900, period: 300)]
	#[FrontpageRoute(verb: 'GET', url: '/mijn/api/match/{id}')]
	public function match(string $id): JSONResponse {
		return $this->in(fn (array $people) => new JSONResponse($this->mine->match($people, $id)));
	}

	/** Phones that follow a match ask this every quarter of a minute, and a whole hall can share one address. */
	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 3000, period: 300)]
	#[FrontpageRoute(verb: 'GET', url: '/mijn/api/live')]
	public function live(): JSONResponse {
		return $this->in(fn (array $people) => new JSONResponse($this->mine->today($people)));
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 3000, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/live')]
	public function count(string $match, int $number, ?string $was = null, ?string $points = null, string $ours = '', string $theirs = '', int $best = 5): JSONResponse {
		return $this->in(function (array $people) use ($match, $number, $was, $points, $ours, $theirs, $best) {
			$this->mine->count($people, $match, $number, $was, $points, $ours, $theirs, $best);
			return new JSONResponse($this->mine->today($people));
		});
	}

	// --- chat ----------------------------------------------------------------------------------
	/** As in(), for who may use the chat. */
	private function chatting(callable $f): JSONResponse {
		return $this->in(function (array $people, string $who) use ($f) {
			if (!$this->chat->on()) {
				throw new \InvalidArgumentException('De chat staat uit.');
			}
			return new JSONResponse($f(['who' => $who, 'people' => $people]) ?? ['ok' => true]);
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 3000, period: 300)]
	#[FrontpageRoute(verb: 'GET', url: '/mijn/api/chat')]
	public function chats(): JSONResponse {
		return $this->chatting(fn (array $me) => ['chats' => $this->chat->list($me)]);
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 300, period: 300)]
	#[FrontpageRoute(verb: 'GET', url: '/mijn/api/chat/start')]
	public function chatStart(): JSONResponse {
		return $this->chatting(fn (array $me) => ['with' => $this->chat->start($me)]);
	}

	/** An open chat asks this every few seconds. */
	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 6000, period: 300)]
	#[FrontpageRoute(verb: 'GET', url: '/mijn/api/chat/read')]
	public function chatRead(string $chat, int $before = 0): JSONResponse {
		return $this->chatting(fn (array $me) => $this->chat->read($me, $chat, $before));
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 300, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/chat')]
	public function chatSay(string $chat, string $text): JSONResponse {
		return $this->chatting(function (array $me) use ($chat, $text) {
			$this->chat->say($me, $chat, $text);
			return $this->chat->read($me, $chat);
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 300, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/chat/set')]
	public function chatSet(string $chat, ?bool $muted = null, ?bool $stopped = null): JSONResponse {
		return $this->chatting(fn (array $me) => $this->chat->set($me, $chat, $muted, $stopped));
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 60, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/chat/report')]
	public function chatReport(int $message): JSONResponse {
		return $this->chatting(fn (array $me) => $this->chat->report($me, $message));
	}

	// --- messages on the phone -----------------------------------------------------------------
	/** What runs on the phone when a message comes in, also when the page is closed. */
	#[PublicPage]
	#[NoCSRFRequired]
	#[FrontpageRoute(verb: 'GET', url: '/mijn/sw.js')]
	public function worker(): DataDisplayResponse {
		return new DataDisplayResponse(str_replace('%ICON%', $this->urls->imagePath(Application::ID, 'mijn-192.png'), (string)file_get_contents(dirname(__DIR__, 2) . '/js/mine-sw.js')), Http::STATUS_OK, ['Content-Type' => 'text/javascript; charset=utf-8', 'Service-Worker-Allowed' => $this->urls->linkToRoute('ttcclub.mine.index'), 'Cache-Control' => 'no-cache']);
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 300, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/push')]
	public function push(string $endpoint, string $p256dh, string $auth): JSONResponse {
		return $this->in(function (array $people, string $who) use ($endpoint, $p256dh, $auth) {
			$this->notes->on($who, $this->door->id($this->token()), $endpoint, $p256dh, $auth);
			return null;
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 300, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/push/off')]
	public function pushOff(): JSONResponse {
		return $this->in(function () {
			$this->notes->forget($this->door->id($this->token()));
			return null;
		});
	}

	private function all(array $people, string $who): array {
		return ['club' => $this->club()] + $this->mine->get($people, $who) + ['chat' => $people !== [] && $this->chat->on() ? array_sum(array_column($this->chat->list(['who' => $who, 'people' => $people]), 'unread')) : null,
			'push' => ['key' => $this->push->key(), 'on' => $this->notes->has($this->door->id($this->token()))]];
	}

	/** What they see after a change, read again. */
	private function fresh(): JSONResponse {
		$d = $this->door->device($this->token());
		return new JSONResponse($this->all($d === null ? [] : $this->door->people($d['who']), $d['who'] ?? ''));
	}
}
