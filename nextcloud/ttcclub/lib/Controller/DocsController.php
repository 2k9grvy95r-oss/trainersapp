<?php
declare(strict_types=1);
namespace OCA\TtcClub\Controller;

use OCA\TtcClub\AppInfo\Application;
use OCA\TtcClub\Service\Access;
use OCA\TtcClub\Service\Documents;
use OCA\TtcClub\Service\Store;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\FrontpageRoute;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\JSONResponse;
use OCP\IRequest;

/** Documents of an event or a meeting, kept in Bestanden. */
class DocsController extends Controller {
	private const KINDS = ['kind' => 'event|meeting', 'id' => '[0-9a-f-]{36}'];

	public function __construct(IRequest $request, private Store $store, private Access $access, private Documents $docs) {
		parent::__construct(Application::ID, $request);
	}

	private function may(string $part, bool $write, callable $f): JSONResponse {
		$p = $this->store->part($part);
		$level = $p === null ? 'none' : $this->access->level($p);
		if ($level !== 'write' && ($write || $level !== 'read')) {
			return new JSONResponse(['error' => $write ? 'Je mag dit onderdeel hier niet wijzigen.' : 'Je hebt geen toegang tot dit onderdeel.'], Http::STATUS_FORBIDDEN);
		}
		try {
			return new JSONResponse($f($this->access->name()) ?? ['ok' => true]);
		} catch (\InvalidArgumentException $e) {
			return new JSONResponse(['error' => $e->getMessage()], Http::STATUS_CONFLICT);
		}
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/docs/{kind}/{id}', requirements: self::KINDS)]
	public function look(string $kind, string $id): JSONResponse {
		return $this->may(Documents::part($kind), false, fn () => $this->docs->look($kind, $id));
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/docs/{kind}/in/{folder}', requirements: self::KINDS + ['folder' => '\d+'])]
	public function browse(string $kind, int $folder): JSONResponse {
		return $this->may(Documents::part($kind), true, fn () => $this->docs->browse($folder));
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/docs/{kind}/{id}/folder', requirements: self::KINDS)]
	public function choose(string $kind, string $id, int $folder, string $make = ''): JSONResponse {
		return $this->may(Documents::part($kind), true, fn (string $who) => $this->docs->choose($kind, $id, $folder, trim($make), $who));
	}

	/** 'templates' is checked for an administrator in the service. */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/docs/{kind}/templates', requirements: self::KINDS)]
	public function setTemplates(string $kind, int $folder): JSONResponse {
		return $this->may(Documents::part($kind), true, fn () => $this->docs->setTemplates($folder));
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/docs/{kind}/templates', requirements: self::KINDS, postfix: 'list')]
	public function templates(string $kind): JSONResponse {
		return $this->may(Documents::part($kind), true, fn () => ['templates' => $this->docs->templates()]);
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/docs/{kind}/{id}/ask/{template}', requirements: self::KINDS + ['template' => '\d+'])]
	public function questions(string $kind, string $id, int $template): JSONResponse {
		return $this->may(Documents::part($kind), true, fn () => ['questions' => $this->docs->questions($kind, $id, $template)]);
	}

	/** @param list<string> $answers */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/docs/{kind}/{id}/make', requirements: self::KINDS)]
	public function make(string $kind, string $id, int $template, string $name, array $answers = []): JSONResponse {
		return $this->may(Documents::part($kind), true, fn () => $this->docs->make($kind, $id, $template, $name, array_values($answers)));
	}
}
