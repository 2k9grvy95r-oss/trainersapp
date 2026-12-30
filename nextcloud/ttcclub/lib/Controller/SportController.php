<?php
declare(strict_types=1);
namespace OCA\TtcClub\Controller;

use OCA\TtcClub\AppInfo\Application;
use OCA\TtcClub\Service\Access;
use OCA\TtcClub\Service\Sport;
use OCA\TtcClub\Service\Store;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\FrontpageRoute;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\JSONResponse;
use OCP\IRequest;

/** What trainers and captains do in Club with more than one record at once. The rest goes through RecordController. */
class SportController extends Controller {
	public function __construct(IRequest $request, private Store $store, private Access $access, private Sport $sport) {
		parent::__construct(Application::ID, $request);
	}

	/** $f runs when this user may read or write the part. */
	private function may(string $part, bool $write, callable $f): JSONResponse {
		$p = $this->store->part($part);
		$level = $p === null ? 'none' : $this->access->level($p);
		if ($level !== 'write' && ($write || $level !== 'read')) {
			return new JSONResponse(['error' => $write ? 'Je mag dit onderdeel hier niet wijzigen.' : 'Je hebt geen toegang tot dit onderdeel.'], Http::STATUS_FORBIDDEN);
		}
		try {
			return new JSONResponse($f($this->access->name(), $level === 'write') ?? ['ok' => true]);
		} catch (\InvalidArgumentException $e) {
			return new JSONResponse(['error' => $e->getMessage()], Http::STATUS_CONFLICT);
		}
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/sport/plan')]
	public function plan(string $group, string $from, string $until): JSONResponse {
		return $this->may('training_group', true, fn (string $who) => $this->sport->plan($group, $from, $until, $who));
	}

	/** @param array<string, ?string> $status player => status */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/sport/presence')]
	public function presence(string $training, array $status): JSONResponse {
		return $this->may('training_group', true, fn (string $who) => $this->sport->presence($training, $status, $who));
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/sport/pick')]
	public function pick(string $match, string $player, bool $picked): JSONResponse {
		return $this->may('ic_team', true, fn (string $who) => $this->sport->pick($match, $player, $picked, $who));
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/sport/match/{id}')]
	public function match(string $id): JSONResponse {
		return $this->may('ic_team', false, fn () => ['lines' => json_decode((string)($this->sport->match($id)['data']['lines'] ?? 'null'), true)]);
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/sport/live')]
	public function live(): JSONResponse {
		return $this->may('ic_team', false, fn (string $who, bool $write) => ['matches' => $this->sport->today(static fn () => $write)]);
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/sport/live')]
	public function count(string $match, int $number, ?string $was = null, ?string $points = null, string $ours = '', string $theirs = '', int $best = 5): JSONResponse {
		return $this->may('ic_team', true, function (string $who) use ($match, $number, $was, $points, $ours, $theirs, $best) {
			$this->sport->count($match, $number, $was, $points, $ours, $theirs, $best, $who);
			return ['matches' => $this->sport->today(static fn () => true)];
		});
	}
}
