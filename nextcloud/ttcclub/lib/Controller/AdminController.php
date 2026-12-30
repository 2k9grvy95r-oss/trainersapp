<?php
declare(strict_types=1);
namespace OCA\TtcClub\Controller;

use OCA\TtcClub\AppInfo\Application;
use OCA\TtcClub\Service\Access;
use OCA\TtcClub\Service\Own;
use OCA\TtcClub\Service\Remote;
use OCA\TtcClub\Service\RemoteException;
use OCA\TtcClub\Service\Store;
use OCA\TtcClub\Service\Sync;
use OCA\TtcClub\Service\Vttl;
use OCA\TtcClub\Service\VttlPlan;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\FrontpageRoute;
use OCP\AppFramework\Http\JSONResponse;
use OCP\IAppConfig;
use OCP\IGroupManager;
use OCP\IRequest;
use OCP\IURLGenerator;

/** Managing the link. No NoAdminRequired here: Nextcloud lets only administrators in. */
class AdminController extends Controller {
	public function __construct(
		IRequest $request,
		private Store $store,
		private Remote $remote,
		private Sync $sync,
		private Access $access,
		private IGroupManager $groups,
		private IAppConfig $config,
		private IURLGenerator $urls,
		private Vttl $vttl,
		private VttlPlan $plan,
	) {
		parent::__construct(Application::ID, $request);
	}

	private function no(string $text): JSONResponse {
		return new JSONResponse(['error' => $text], Http::STATUS_BAD_REQUEST);
	}

	#[FrontpageRoute(verb: 'GET', url: '/api/admin')]
	public function state(): JSONResponse {
		$parts = [];
		foreach ($this->store->parts() as $p) {
			$records = $this->store->records($p['part']);
			$live = array_filter($records, static fn (array $r) => $r['deleted_at'] === null);
			$parts[] = ['part' => $p['part'], 'parent' => $p['parent'], 'label' => $p['label'], 'enabled' => $p['enabled'] === 1, 'direction' => $p['direction'], 'lead' => !empty($p['rules']['lead']), 'led' => Store::led($p), 'readonly' => !empty($p['rules']['readonly']), 'own' => Own::has($p), 'strict' => !empty($p['rules']['strict']), 'status' => $p['status'], 'message' => $p['message'],
				'last_sync' => $p['last_sync'], 'count_app' => $p['remote_count'], 'count_cloud' => count($live), 'bin' => count($records) - count($live),
				'waiting' => count(array_filter($records, static fn (array $r) => $r['dirty'] === 1)), 'fields' => $p['fields'], 'new_fields' => $p['new_fields'] ?? [], 'access' => (object)($p['access'] ?? [])];
		}
		return new JSONResponse([
			'url' => $this->remote->url(), 'connected' => $this->remote->connected(), 'club' => $this->config->getValueString(Application::ID, 'club'), 'alone' => $this->store->alone(), 'vttl' => $this->vttl->state(),
			'parts' => $parts, 'issues' => $this->store->issues(), 'log' => $this->store->logs(100),
			'groups' => array_values(array_map(static fn ($g) => ['id' => $g->getGID(), 'name' => $g->getDisplayName()],
				array_filter($this->groups->search(''), static fn ($g) => $g->getGID() !== 'admin'))),
		]);
	}

	#[FrontpageRoute(verb: 'POST', url: '/api/admin/connect')]
	public function connect(string $url, string $key): JSONResponse {
		if ($this->store->alone()) {
			return $this->no('Deze club werkt zonder de Tafeltennis App.');
		}
		try {
			$about = $this->remote->connect($url, $key);
		} catch (\InvalidArgumentException|RemoteException $e) {
			return $this->no($e->getMessage());
		}
		$club = (string)($about['club']['id'] ?? '');
		$known = $this->config->getValueString(Application::ID, 'club_id');
		if ($known !== '' && $known !== $club) {
			$this->remote->disconnect();
			return $this->no('Deze sleutel is van een andere club. De verbinding is niet gemaakt.');
		}
		$this->config->setValueString(Application::ID, 'club_id', $club);
		$this->config->setValueString(Application::ID, 'club', (string)($about['club']['name'] ?? ''));
		$this->sync->describe($about);
		$this->store->log('cloud', $this->access->name(), 'connected');
		return $this->state();
	}

	#[FrontpageRoute(verb: 'POST', url: '/api/admin/disconnect')]
	public function disconnect(): JSONResponse {
		foreach (array_filter($this->store->parts(), Store::led(...)) as $p) {
			try {
				$this->lead($p, null);
			} catch (RemoteException) {
				// Without this key the app leads again by itself, once the key is withdrawn there.
			}
		}
		$this->remote->disconnect();
		$this->store->log('cloud', $this->access->name(), 'disconnected');
		return $this->state();
	}

	/**
	 * Goes on without the Tafeltennis App. $sure = false only looks whether everything is here. Nothing is changed or
	 * deleted there; the link is not taken up again afterwards, because both sides then go their own way.
	 */
	#[FrontpageRoute(verb: 'POST', url: '/api/admin/alone')]
	public function alone(bool $sure = false): JSONResponse {
		if ($this->store->alone()) {
			return $this->state();
		}
		$why = [];
		if (!$this->remote->connected() || !$this->sync->all()) {
			$why[] = 'De app is nu niet bereikbaar. Eerst moet alles nog één keer gelijk staan.';
		}
		$off = [];
		foreach ($this->store->parts() as $p) {
			if (Own::has($p)) {
				continue;
			}
			if ($p['enabled'] !== 1) {
				if (($p['remote_count'] ?? 0) > 0) {
					$off[] = $p['label'] . ' (' . $p['remote_count'] . ')';
				}
				continue;
			}
			if ($p['status'] !== 'ok') {
				$why[] = $p['label'] . ' is nog niet gelijk met de app.';
			}
			$n = count(array_filter($this->store->records($p['part']), static fn (array $r) => $r['dirty'] === 1));
			if ($n > 0) {
				$why[] = $p['label'] . ': ' . $n . ($n === 1 ? ' wijziging is' : ' wijzigingen zijn') . ' nog onderweg naar de app.';
			}
		}
		$n = count($this->store->issues());
		if ($n > 0) {
			$why[] = $n . ($n === 1 ? ' punt vraagt' : ' punten vragen') . ' nog aandacht.';
		}
		if (!$sure || $why !== []) {
			return $sure ? $this->no(implode(' ', $why)) : new JSONResponse(['ready' => $why === [], 'why' => $why, 'off' => $off]);
		}
		$this->config->setValueBool(Application::ID, 'alone', true);
		$this->remote->disconnect();
		foreach ($this->store->parts() as $p) {
			$this->store->setPart($p['part'], ['direction' => 'both']);
		}
		$this->sync->alone();
		$this->store->log('cloud', $this->access->name(), 'alone');
		return $this->state();
	}

	/** The number of the club at the federation; empty = nothing is read there. Reads everything at once, so that you see it works. */
	#[FrontpageRoute(verb: 'POST', url: '/api/admin/vttl')]
	public function vttl(string $club): JSONResponse {
		if ($club !== '' && empty($this->store->part('ic_team')['enabled'])) {
			return $this->no('Zet eerst Competitie aan.');
		}
		try {
			$this->vttl->set($club);
			$this->store->log('cloud', $this->access->name(), 'vttl');
			if ($this->vttl->club() !== '') {
				$this->vttl->all();
			}
		} catch (\InvalidArgumentException|\RuntimeException $e) {
			return $this->no($e->getMessage());
		}
		return $this->state();
	}

	/** When what is read there. */
	#[FrontpageRoute(verb: 'POST', url: '/api/admin/vttl/plan')]
	public function vttlPlan(array $plan): JSONResponse {
		try {
			$this->plan->set($plan);
		} catch (\InvalidArgumentException $e) {
			return $this->no($e->getMessage());
		}
		$this->store->log('cloud', $this->access->name(), 'vttl_plan');
		return $this->state();
	}

	#[FrontpageRoute(verb: 'POST', url: '/api/admin/sync')]
	public function sync(): JSONResponse {
		$this->sync->all();
		return $this->state();
	}

	/** Tells the app that it leaves this part to us (with the address to refer to), or no longer. */
	private function lead(array $p, ?string $url): void {
		$this->remote->call('lead', ['part' => $p['part'], 'url' => $url]);
		$this->store->setPart($p['part'], ['rules' => array_merge($this->store->part($p['part'])['rules'] ?? [], ['led' => $url])]);
	}

	/**
	 * @param string $direction both | in | lead (both, and only changed here)
	 * @param array<string, string> $access group => read | write
	 */
	#[FrontpageRoute(verb: 'POST', url: '/api/admin/part/{part}')]
	public function part(string $part, bool $enabled, string $direction, array $access = []): JSONResponse {
		$p = $this->store->part($part);
		if ($p === null || $p['parent'] !== null || !in_array($direction, ['both', 'in', ...(empty($p['rules']['lead']) ? [] : ['lead'])], true)) {
			return $this->no('Onbekend onderdeel.');
		}
		$clean = [];
		foreach ($access as $group => $level) {
			if (in_array($level, ['read', 'write'], true) && $this->groups->groupExists((string)$group)) {
				$clean[(string)$group] = $level;
			}
		}
		$lead = $enabled && $direction === 'lead';
		$was = Store::led($p) ? 'lead' : $p['direction'];
		if (Store::led($p) && !$lead) {
			try {
				$this->lead($p, null); // first, so there is always a side where it can be changed
			} catch (RemoteException $e) {
				return $this->no($e->getMessage() . ' Er is niets gewijzigd.');
			}
		}
		$this->store->setPart($part, ['enabled' => (int)$enabled, 'direction' => $direction === 'lead' ? 'both' : $direction, 'access' => $clean] + ($enabled && !$p['enabled'] && !Own::has($p) ? ['status' => 'waiting', 'message' => null] : []));
		$this->store->log('cloud', $this->access->name(), 'settings', $part, null, $p['label'], ['enabled' => [$p['enabled'] === 1, $enabled], 'direction' => [$was, $direction], 'access' => [$p['access'] ?? [], $clean]]);
		if ($lead && !Store::led($p)) {
			// Only when everything is here.
			$this->sync->part($part);
			foreach ([$this->store->part($part), ...$this->store->childParts($part)] as $one) {
				if ($one['status'] !== 'ok') {
					return $this->no($one['label'] . ' is nog niet gelijk met de app. De rest is bewaard. Kies daarna opnieuw "Alleen in Nextcloud".');
				}
			}
			try {
				$this->lead($p, $this->urls->linkToRouteAbsolute('ttcclub.page.index') . '#' . $part);
			} catch (RemoteException $e) {
				return $this->no($e->getMessage());
			}
		}
		return $this->state();
	}

	/** Starts using a field that the app added. */
	#[FrontpageRoute(verb: 'POST', url: '/api/admin/part/{part}/field')]
	public function field(string $part, string $name): JSONResponse {
		$p = $this->store->part($part);
		$new = array_column($p['new_fields'] ?? [], null, 'name');
		if (!isset($new[$name])) {
			return $this->no('Dit veld is er niet meer.');
		}
		$field = $new[$name];
		unset($new[$name]);
		// Everything is read again, to fill the field.
		$this->store->setPart($part, ['fields' => [...$p['fields'], $field], 'new_fields' => array_values($new), 'pull_cursor' => null]);
		$this->store->log('cloud', $this->access->name(), 'field', $part, null, $p['label'] . ': ' . $field['label']);
		$this->sync->all();
		return $this->state();
	}

	/** Goes on with the fields as the app offers them now, when one was taken away or became another kind. */
	#[FrontpageRoute(verb: 'POST', url: '/api/admin/part/{part}/adapt')]
	public function adapt(string $part): JSONResponse {
		$p = $this->store->part($part);
		try {
			$about = $this->remote->call('describe');
		} catch (RemoteException $e) {
			return $this->no($e->getMessage());
		}
		$offer = array_column($about['parts'] ?? [], null, 'part')[$part] ?? null;
		if ($p === null || $offer === null) {
			return $this->no('De app biedt dit onderdeel niet meer aan.');
		}
		$now = array_column($offer['fields'], null, 'name');
		$fields = array_values(array_filter(array_map(static fn (array $f) => $now[$f['name']] ?? null, $p['fields'])));
		$gone = array_values(array_diff(array_column($p['fields'], 'label'), array_column($fields, 'label')));
		$this->store->setPart($part, ['fields' => $fields, 'pull_cursor' => null, 'status' => 'waiting', 'message' => null]);
		$this->store->log('cloud', $this->access->name(), 'adapt', $part, null, $p['label'] . ($gone === [] ? '' : ': zonder ' . implode(', ', $gone)));
		$this->sync->all();
		return $this->state();
	}

	/** Compares every record again (after a restored back-up of the app). */
	#[FrontpageRoute(verb: 'POST', url: '/api/admin/part/{part}/compare')]
	public function compare(string $part): JSONResponse {
		$p = $this->store->part($part);
		if ($p === null) {
			return $this->no('Onbekend onderdeel.');
		}
		foreach ([$p, ...$this->store->childParts($part)] as $one) {
			$this->store->setPart($one['part'], ['pull_cursor' => null]);
		}
		$this->store->log('cloud', $this->access->name(), 'compare', $part, null, $p['label']);
		$this->sync->all();
		return $this->state();
	}
}
