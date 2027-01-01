<?php
declare(strict_types=1);
namespace OCA\TtcClub\Controller;

use OCA\TtcClub\AppInfo\Application;
use OCA\TtcClub\Service\Door;
use OCA\TtcClub\Service\Mine;
use OCA\TtcClub\Service\Told;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\JSONResponse;
use OCP\AppFramework\Http\Response;

/** For the controllers of the page of members: who is asking, and what they get back. They have door, mine, chat, notes, push, extra and config. */
trait InsideMine {
	private const COOKIE = 'ttc_mijn';
	private const SHUT = 'De toegang voor leden staat nog niet open. Vraag het aan het bestuur.';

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
	private function in(callable $f): Response {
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
			$res = $f($people, $d['who']) ?? new Told($this->request, $this->all($people, $d['who']));
		} catch (\InvalidArgumentException $e) {
			return $this->no($e->getMessage(), Http::STATUS_CONFLICT);
		}
		if ($d['renew']) {
			$res->addCookie(self::COOKIE, $this->token(), Door::expires(), 'Strict');
		}
		return $res;
	}

	private function all(array $people, string $who): array {
		return ['club' => $this->club(), 'trainer' => $this->door->coachOf($who) !== null] + $this->mine->get($people, $who) + $this->extra->mine($people, $who) + ['chat' => $people !== [] && $this->chat->on() ? array_sum(array_column($this->chat->list(['who' => $who, 'people' => $people]), 'unread')) : null,
			'push' => ['key' => $this->push->key(), 'on' => $this->notes->has($this->door->id($this->token()))]];
	}

	/** What they see after a change, read again. */
	private function fresh(): JSONResponse {
		$d = $this->door->device($this->token());
		return new JSONResponse($this->all($d === null ? [] : $this->door->people($d['who']), $d['who'] ?? ''));
	}

	/** One of the members this visitor sees; $decides: only who decides for them. */
	private function one(array $people, string $player, bool $decides = false): array {
		$m = $this->mine->one($people, $player);
		return !$decides || Mine::decides($m) ? $m : throw new \InvalidArgumentException('Voor een minderjarig lid beslist een ouder of voogd.');
	}
}
