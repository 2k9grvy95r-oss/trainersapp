<?php
declare(strict_types=1);
namespace OCA\TtcClub\Controller;

use OCA\TtcClub\AppInfo\Application;
use OCA\TtcClub\Service\Access;
use OCA\TtcClub\Service\Chat;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\FrontpageRoute;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\UserRateLimit;
use OCP\AppFramework\Http\JSONResponse;
use OCP\IRequest;

/** Chat for trainers, and what was reported for who deals with that. Members and parents: MineController. */
class ChatController extends Controller {
	public function __construct(IRequest $request, private Access $access, private Chat $chat) {
		parent::__construct(Application::ID, $request);
	}

	private function is(string $level): bool {
		return $this->chat->on() && isset($this->chat->staff($level)[$this->access->uid()]);
	}

	private function may(bool $ok, callable $f): JSONResponse {
		if (!$ok) {
			return new JSONResponse(['error' => 'Je hebt geen toegang tot de chat.'], Http::STATUS_FORBIDDEN);
		}
		try {
			return new JSONResponse($f(['who' => 'nc:' . $this->access->uid(), 'name' => $this->access->name()]) ?? ['ok' => true]);
		} catch (\InvalidArgumentException $e) {
			return new JSONResponse(['error' => $e->getMessage()], Http::STATUS_CONFLICT);
		}
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/chat')]
	public function index(): JSONResponse {
		[$trainer, $care] = [$this->is('write'), $this->is('read')];
		return $this->may($trainer || $care, fn (array $me) => ['trainer' => $trainer, 'chats' => $trainer ? $this->chat->list($me) : [], 'reports' => $care ? $this->chat->reports() : null]);
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/chat/start')]
	public function start(): JSONResponse {
		return $this->may($this->is('write'), fn (array $me) => ['with' => $this->chat->start($me)]);
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/chat/read')]
	public function read(string $chat, int $before = 0): JSONResponse {
		return $this->may($this->is('write'), fn (array $me) => $this->chat->read($me, $chat, $before));
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 60, period: 60)]
	#[FrontpageRoute(verb: 'POST', url: '/api/chat')]
	public function say(string $chat, string $text, ?array $poll = null): JSONResponse {
		return $this->may($this->is('write'), function (array $me) use ($chat, $text, $poll) {
			$this->chat->say($me, $chat, $text, $poll);
			return $this->chat->read($me, $chat);
		});
	}

	/** @param ?list<int> $picks null: the question is closed */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/chat/vote')]
	public function vote(int $message, ?array $picks = null): JSONResponse {
		return $this->may($this->is('write'), fn (array $me) => $this->chat->read($me, $picks === null ? $this->chat->close($me, $message) : $this->chat->vote($me, $message, $picks)));
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/chat/set')]
	public function set(string $chat, ?bool $muted = null): JSONResponse {
		return $this->may($this->is('write'), fn (array $me) => $this->chat->set($me, $chat, $muted, null));
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/chat/report')]
	public function report(int $message): JSONResponse {
		return $this->may($this->is('write'), fn (array $me) => $this->chat->report($me, $message));
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/chat/hide')]
	public function hide(int $message): JSONResponse {
		[$trainer, $care] = [$this->is('write'), $this->is('read')];
		return $this->may($trainer || $care, fn (array $me) => $this->chat->hide($message, $me['name'], $trainer, $care));
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/chat/settle')]
	public function settle(int $message): JSONResponse {
		return $this->may($this->is('read'), fn () => $this->chat->settle($message));
	}
}
