<?php
declare(strict_types=1);
namespace OCA\TtcClub\Controller;

use OCA\TtcClub\AppInfo\Application;
use OCA\TtcClub\Service\Access;
use OCA\TtcClub\Service\People;
use OCA\TtcClub\Service\Store;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\FrontpageRoute;
use OCP\AppFramework\Http\JSONResponse;
use OCP\IRequest;

/** Persons, groups and what they may do. Nothing here is open to anyone but an administrator of Nextcloud: whoever could change this, could give themselves everything. */
class PeopleController extends Controller {
	public function __construct(IRequest $request, private People $people, private Store $store, private Access $access) {
		parent::__construct(Application::ID, $request);
	}

	private function did(string $action, callable $f): JSONResponse {
		try {
			$x = $f();
		} catch (\InvalidArgumentException $e) {
			return new JSONResponse(['error' => $e->getMessage()], Http::STATUS_CONFLICT);
		}
		[$title, $detail] = is_array($x) ? $x : [$x, null];
		$this->store->log('cloud', $this->access->name(), $action, null, null, mb_substr($title, 0, 200), $detail);
		return $this->show();
	}

	#[FrontpageRoute(verb: 'GET', url: '/api/people')]
	public function show(): JSONResponse {
		return new JSONResponse($this->people->get());
	}

	#[FrontpageRoute(verb: 'POST', url: '/api/people/link')]
	public function link(string $id, string $uid): JSONResponse {
		return $this->did('linked', fn () => $this->people->link($id, $uid));
	}

	#[FrontpageRoute(verb: 'POST', url: '/api/people/unlink')]
	public function unlink(string $id): JSONResponse {
		return $this->did('unlinked', fn () => $this->people->unlink($id));
	}

	#[FrontpageRoute(verb: 'POST', url: '/api/people/member')]
	public function member(string $id, array $groups): JSONResponse {
		return $this->did('member', fn () => $this->people->member($id, array_values(array_unique(array_map('strval', array_filter($groups, 'is_string'))))));
	}

	#[FrontpageRoute(verb: 'POST', url: '/api/people/fill')]
	public function fill(string $id, array $people): JSONResponse {
		return $this->did('filled', fn () => $this->people->fill($id, array_values(array_unique(array_filter($people, 'is_string')))));
	}

	#[FrontpageRoute(verb: 'POST', url: '/api/people/group')]
	public function group(string $name, bool $cloud = false): JSONResponse {
		return $this->did('group', fn () => $this->people->add($name, $cloud));
	}

	#[FrontpageRoute(verb: 'POST', url: '/api/people/bind')]
	public function bind(string $id, ?string $gid = null): JSONResponse {
		return $this->did('bound', fn () => $this->people->bind($id, $gid));
	}

	#[FrontpageRoute(verb: 'POST', url: '/api/people/remove')]
	public function remove(string $id): JSONResponse {
		return $this->did('ungroup', fn () => $this->people->remove($id));
	}

	#[FrontpageRoute(verb: 'POST', url: '/api/people/rights')]
	public function rights(string $id, array $rights): JSONResponse {
		return $this->did('rights', fn () => $this->people->rights($id, $rights));
	}
}
