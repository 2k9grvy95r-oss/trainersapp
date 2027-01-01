<?php
declare(strict_types=1);
namespace OCA\TtcClub\Controller;

use OCA\TtcClub\AppInfo\Application;
use OCA\TtcClub\Service\Access;
use OCA\TtcClub\Service\Chat;
use OCA\TtcClub\Service\Door;
use OCA\TtcClub\Service\Extra;
use OCA\TtcClub\Service\Mine;
use OCA\TtcClub\Service\Notes;
use OCA\TtcClub\Service\Store;
use OCA\TtcClub\Service\Words;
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
use OCP\AppFramework\Http\Response;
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
	use InsideMine;

	public function __construct(IRequest $request, private Words $words, private Door $door, private Mine $mine, private Chat $chat, private Notes $notes, private WebPush $push, private Extra $extra, private IAppConfig $config, private IURLGenerator $urls, private IMailer $mailer, private LoggerInterface $logger, private Access $access, private Store $store) {
		parent::__construct(Application::ID, $request);
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[FrontpageRoute(verb: 'GET', url: '/mijn')]
	public function index(): TemplateResponse {
		$res = new TemplateResponse(Application::ID, 'mine', ['lang' => $this->words->lang(), 'club' => $this->club(), 'open' => $this->door->open(), 'mails' => $this->door->mails(), 'base' => $this->urls->linkToRoute('ttcclub.mine.index'),
			'board' => $this->urls->linkToRoute('ttcclub.page.index'), 'coaches' => $this->door->coaches(), 'trainer' => $this->door->isTrainer((string)($this->request->getCookie(TrainerController::COOKIE) ?? '')),
			'account' => $this->door->linked($this->access->uid()) !== [],
			// Who is signed in to Nextcloud and works with some part: this page only shows the way to it, what they may do is looked up there.
			'staff' => $this->access->uid() !== '' && array_filter($this->store->parts(), fn (array $p) => $this->access->level($p) !== 'none') !== []], TemplateResponse::RENDER_AS_BLANK);
		$csp = new ContentSecurityPolicy();
		$csp->addAllowedWorkerSrcDomain("'self'");
		$res->setContentSecurityPolicy($csp);
		return $res;
	}

	/** So that a phone can put it on the home screen as an app of its own: one for members, trainers and board, so the pages of the board are part of it. */
	#[PublicPage]
	#[NoCSRFRequired]
	#[FrontpageRoute(verb: 'GET', url: '/mijn/manifest.json')]
	public function manifest(): JSONResponse {
		$page = $this->urls->linkToRoute('ttcclub.mine.index');
		return new JSONResponse(['id' => $page, 'name' => $this->club(), 'short_name' => $this->words->in('Mijn club', $this->words->lang()), 'lang' => $this->words->lang(), 'start_url' => $page, 'scope' => $this->urls->getWebroot() . '/', 'display' => 'standalone', 'background_color' => '#07142f', 'theme_color' => '#07142f',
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
					$lang = $this->words->lang();
					$m->setSubject($this->words->in('Je code voor ' . $this->club(), $lang));
					$m->setPlainBody($this->words->in("Dag,\n\nJe code om je aan te melden bij " . $this->club() . ":\n\n$code\n\nDe code werkt 30 minuten, voor één toestel.\nHeb je dit niet gevraagd? Dan hoef je niets te doen.", $lang) . "\n\n" . $this->club());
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
		if (!$this->door->open() && !$this->door->coaches()) {
			return $this->no(self::SHUT, Http::STATUS_SERVICE_UNAVAILABLE);
		}
		$agent = $this->request->getHeader('User-Agent');
		$in = $this->door->enter($code, preg_match('/iPhone|iPad|Android|Windows|Macintosh|Linux/', $agent, $x) ? $x[0] : 'Toestel');
		if ($in === null) {
			return $this->no('Deze code werkt niet (meer). Kijk ze na of vraag een nieuwe.', Http::STATUS_FORBIDDEN);
		}
		$res = new JSONResponse(['ok' => true, 'trainer' => $in['trainer']]);
		$res->addCookie($in['trainer'] ? TrainerController::COOKIE : self::COOKIE, $in['token'], Door::expires($in['trainer']), 'Strict');
		return $res;
	}

	/** Without a code, for who is signed in to Nextcloud with the account that the club linked to them. */
	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 60, period: 300)]
	#[UserRateLimit(limit: 60, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/account')]
	public function account(): JSONResponse {
		if ($this->request->getHeader('X-Mijn') !== '1') {
			return $this->no('Ongeldige vraag.', Http::STATUS_BAD_REQUEST);
		}
		// Who is in on this device already, stays that way.
		$here = $this->door->device($this->token());
		$here = $here !== null && $this->door->people($here['who']) !== [];
		$coach = $this->door->isTrainer((string)($this->request->getCookie(TrainerController::COOKIE) ?? ''));
		$in = $this->door->enterAs($this->access->uid(), !$here, !$coach);
		if (!$here && !$coach && $in['me'] === null && $in['trainer'] === null) {
			return $this->no('Dit account is niet gekoppeld aan een lid, ouder of trainer.', Http::STATUS_FORBIDDEN);
		}
		$res = new JSONResponse(['me' => $here || $in['me'] !== null, 'trainer' => $coach || $in['trainer'] !== null]);
		$in['me'] !== null && $res->addCookie(self::COOKIE, $in['me'], null, 'Strict');
		$in['trainer'] !== null && $res->addCookie(TrainerController::COOKIE, $in['trainer'], null, 'Strict');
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
	public function me(): Response {
		return $this->in(static fn () => null);
	}

	/** A code for a second device, shown on this one. */
	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 10, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/again')]
	public function again(): Response {
		return $this->in(fn (array $people, string $who) => new JSONResponse(['code' => $this->door->quick($who, 30) ?? throw new \InvalidArgumentException('Wacht een minuut en probeer opnieuw.')]));
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 300, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/card')]
	public function card(string $player, array $values): Response {
		return $this->in(function (array $people) use ($player, $values) {
			$this->mine->card($people, $player, $values);
			return $this->fresh();
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 300, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/consent')]
	public function consent(string $player, string $name, string $value): Response {
		return $this->in(function (array $people) use ($player, $name, $value) {
			$this->mine->consent($people, $player, $name, $value);
			return $this->fresh();
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 300, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/activity')]
	public function activity(string $activity, string $player, int $people, string $answer = ''): Response {
		return $this->in(function (array $all) use ($activity, $player, $people, $answer) {
			$this->mine->activity($all, $activity, $player, $people, $answer);
			return $this->fresh();
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 300, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/help')]
	public function help(string $need, string $player, bool $on): Response {
		return $this->in(function (array $people) use ($need, $player, $on) {
			$this->mine->helper($people, $need, $player, $on);
			return $this->fresh();
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 300, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/training')]
	public function training(string $training, string $player, bool $coming, string $reason = ''): Response {
		return $this->in(function (array $people) use ($training, $player, $coming, $reason) {
			$this->mine->training($people, $training, $player, $coming, $reason);
			return $this->fresh();
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 300, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/available')]
	public function available(string $match, string $player, string $reply, string $note = ''): Response {
		return $this->in(function (array $people) use ($match, $player, $reply, $note) {
			$this->mine->available($people, $match, $player, $reply, $note);
			return $this->fresh();
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 900, period: 300)]
	#[FrontpageRoute(verb: 'GET', url: '/mijn/api/match/{id}')]
	public function match(string $id): Response {
		return $this->in(fn (array $people) => new JSONResponse($this->mine->match($people, $id)));
	}

	/** Phones that follow a match ask this every quarter of a minute, and a whole hall can share one address. */
	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 3000, period: 300)]
	#[FrontpageRoute(verb: 'GET', url: '/mijn/api/live')]
	public function live(): Response {
		return $this->in(fn (array $people) => new JSONResponse($this->mine->today($people)));
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 3000, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/live')]
	public function count(string $match, int $number, ?string $was = null, ?string $points = null, string $ours = '', string $theirs = '', int $best = 5): Response {
		return $this->in(function (array $people) use ($match, $number, $was, $points, $ours, $theirs, $best) {
			$this->mine->count($people, $match, $number, $was, $points, $ours, $theirs, $best);
			return new JSONResponse($this->mine->today($people));
		});
	}

	// --- chat ----------------------------------------------------------------------------------
	/** As in(), for who may use the chat. */
	private function chatting(callable $f): Response {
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
	public function chats(): Response {
		return $this->chatting(fn (array $me) => ['chats' => $this->chat->list($me)]);
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 300, period: 300)]
	#[FrontpageRoute(verb: 'GET', url: '/mijn/api/chat/start')]
	public function chatStart(): Response {
		return $this->chatting(fn (array $me) => ['with' => $this->chat->start($me)]);
	}

	/** An open chat asks this every few seconds. */
	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 6000, period: 300)]
	#[FrontpageRoute(verb: 'GET', url: '/mijn/api/chat/read')]
	public function chatRead(string $chat, int $before = 0): Response {
		return $this->chatting(fn (array $me) => $this->chat->read($me, $chat, $before));
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 300, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/chat')]
	public function chatSay(string $chat, string $text, ?array $poll = null): Response {
		return $this->chatting(function (array $me) use ($chat, $text, $poll) {
			$this->chat->say($me, $chat, $text, $poll);
			return $this->chat->read($me, $chat);
		});
	}

	/** @param ?list<int> $picks null: the question is closed */
	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 300, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/chat/vote')]
	public function chatVote(int $message, ?array $picks = null): Response {
		return $this->chatting(fn (array $me) => $this->chat->read($me, $picks === null ? $this->chat->close($me, $message) : $this->chat->vote($me, $message, $picks)));
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 300, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/chat/set')]
	public function chatSet(string $chat, ?bool $muted = null, ?bool $stopped = null): Response {
		return $this->chatting(fn (array $me) => $this->chat->set($me, $chat, $muted, $stopped));
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 60, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/chat/report')]
	public function chatReport(int $message): Response {
		return $this->chatting(fn (array $me) => $this->chat->report($me, $message));
	}

	// --- messages on the phone -----------------------------------------------------------------
	/** What runs on the phone when a message comes in, also when the page is closed. */
	#[PublicPage]
	#[NoCSRFRequired]
	#[FrontpageRoute(verb: 'GET', url: '/mijn/sw.js')]
	public function worker(): DataDisplayResponse {
		$res = new DataDisplayResponse(str_replace('%ICON%', $this->urls->imagePath(Application::ID, 'mijn-192.png'), (string)file_get_contents(dirname(__DIR__, 2) . '/js/mine-sw.js')), Http::STATUS_OK, ['Content-Type' => 'text/javascript; charset=utf-8', 'Service-Worker-Allowed' => $this->urls->linkToRoute('ttcclub.mine.index'), 'Cache-Control' => 'no-cache']);
		// What the worker fetches itself, for use without internet, falls under its own policy: without this it may fetch nothing.
		$res->setContentSecurityPolicy(new ContentSecurityPolicy());
		return $res;
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 300, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/push')]
	public function push(string $endpoint, string $p256dh, string $auth): Response {
		return $this->in(function (array $people, string $who) use ($endpoint, $p256dh, $auth) {
			$this->notes->on($who, $this->door->id($this->token()), $endpoint, $p256dh, $auth, $this->words->lang());
			return null;
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 300, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/mijn/api/push/off')]
	public function pushOff(): Response {
		return $this->in(function () {
			$this->notes->forget($this->door->id($this->token()));
			return null;
		});
	}
}
