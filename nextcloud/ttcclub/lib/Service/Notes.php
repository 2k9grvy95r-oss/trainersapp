<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

use OCA\TtcClub\AppInfo\Application;
use OCP\DB\QueryBuilder\IQueryBuilder;
use OCP\Http\Client\IClientService;
use OCP\IDBConnection;
use OCP\IURLGenerator;
use OCP\Notification\IManager;
use Psr\Log\LoggerInterface;

/**
 * Tells people something at once. Members and parents get it on a phone where they turned that on; who has an account here gets it
 * as a notification of Nextcloud, so also in its app. What cannot be sent now goes with the next run of the background job.
 */
class Notes {
	private bool $later = false;

	public function __construct(private IDBConnection $db, private Door $door, private WebPush $push, private IClientService $clients, private IManager $manager, private IURLGenerator $urls, private LoggerInterface $logger, private Words $words) {
	}

	private function rows(IQueryBuilder $q): array {
		$res = $q->executeQuery();
		$rows = $res->fetchAll();
		$res->closeCursor();
		return $rows;
	}

	// --- the phones ----------------------------------------------------------------------------
	/** @throws \InvalidArgumentException */
	public function on(string $who, string $device, string $endpoint, string $p256dh, string $auth, string $lang = 'nl'): void {
		if (!$this->push->known($endpoint)) {
			throw new \InvalidArgumentException('Deze browser kan geen meldingen van de club krijgen.');
		}
		WebPush::check($p256dh, $auth);
		$this->off($endpoint);
		$this->forget($device); // one per device
		$q = $this->db->getQueryBuilder();
		$q->insert('ttcclub_push');
		foreach (['hash' => hash('sha256', $endpoint), 'who' => $who, 'device' => $device, 'data' => json_encode(['endpoint' => $endpoint, 'p256dh' => $p256dh, 'auth' => $auth, 'lang' => $lang], JSON_UNESCAPED_SLASHES)] as $k => $v) {
			$q->setValue($k, $q->createNamedParameter($v));
		}
		$q->setValue('created_at', $q->createNamedParameter(Store::now(), IQueryBuilder::PARAM_INT));
		$q->executeStatement();
	}

	public function off(string $endpoint): void {
		$q = $this->db->getQueryBuilder();
		$q->delete('ttcclub_push')->where($q->expr()->eq('hash', $q->createNamedParameter(hash('sha256', $endpoint))))->executeStatement();
	}

	public function forget(string $device): void {
		$q = $this->db->getQueryBuilder();
		$q->delete('ttcclub_push')->where($q->expr()->eq('device', $q->createNamedParameter($device)))->executeStatement();
	}

	/** Does this device get messages? */
	public function has(string $device): bool {
		$q = $this->db->getQueryBuilder();
		return $this->rows($q->select('id')->from('ttcclub_push')->where($q->expr()->eq('device', $q->createNamedParameter($device)))) !== [];
	}

	/** @return list<string> everyone, as in Door, who has messages on at some phone */
	public function reach(): array {
		$there = array_flip($this->door->devices());
		return array_values(array_unique(array_column(array_filter($this->rows($this->db->getQueryBuilder()->select('who', 'device')->from('ttcclub_push')), static fn (array $p) => isset($there[$p['device']])), 'who')));
	}

	// --- telling -------------------------------------------------------------------------------
	/** @param list<string> $who as in Door; $at = where a tap goes, behind the # of Mijn; $tag: a newer one with the same tag takes its place */
	public function tell(array $who, string $title, string $text, string $at, string $tag): void {
		$who = array_values(array_unique($who));
		if ($who === [] || !$this->door->open()) {
			return;
		}
		$there = array_flip($this->door->devices());
		$data = json_encode(['title' => $title, 'body' => mb_strlen($text) > 180 ? mb_substr($text, 0, 178) . '…' : $text, 'at' => $at, 'tag' => $tag], JSON_UNESCAPED_UNICODE);
		foreach (array_chunk($who, 500) as $some) {
			$q = $this->db->getQueryBuilder();
			foreach ($this->rows($q->select('id', 'device')->from('ttcclub_push')->where($q->expr()->in('who', $q->createNamedParameter($some, IQueryBuilder::PARAM_STR_ARRAY)))) as $p) {
				if (isset($there[$p['device']])) {
					$i = $this->db->getQueryBuilder();
					$i->insert('ttcclub_note')->values(['push' => $i->createNamedParameter((int)$p['id'], IQueryBuilder::PARAM_INT), 'data' => $i->createNamedParameter($data), 'created_at' => $i->createNamedParameter(Store::now(), IQueryBuilder::PARAM_INT)])->executeStatement();
					$this->soon();
				}
			}
		}
	}

	/** Sends when the answer is out, so nobody waits for it. */
	private function soon(): void {
		if ($this->later || PHP_SAPI === 'cli') {
			return; // the background job sends at its end
		}
		$this->later = true;
		register_shutdown_function(function (): void {
			ignore_user_abort(true);
			foreach (['fastcgi_finish_request', 'litespeed_finish_request'] as $f) {
				if (function_exists($f)) {
					$f();
					break;
				}
			}
			try {
				$this->send();
			} catch (\Throwable $e) {
				$this->logger->warning('Messages not sent', ['app' => Application::ID, 'exception' => $e]);
			}
		});
	}

	/** Sends what waits: twenty at a time, and no longer than half a minute. */
	public function send(): void {
		$end = time() + 30;
		while (time() < $end) {
			$q = $this->db->getQueryBuilder();
			$old = $q->createNamedParameter(Store::now() - 240000, IQueryBuilder::PARAM_INT);
			$some = $this->rows($q->select('n.id', 'n.data', 'n.tries', 'n.claimed_at')->selectAlias('p.data', 'to')->selectAlias('p.id', 'phone')->from('ttcclub_note', 'n')->leftJoin('n', 'ttcclub_push', 'p', $q->expr()->eq('p.id', 'n.push'))
				->where($q->expr()->lt('n.claimed_at', $old))->orderBy('n.id')->setMaxResults(20));
			if ($some === []) {
				return;
			}
			$wait = [];
			foreach ($some as $n) {
				$u = $this->db->getQueryBuilder();
				$mine = $u->update('ttcclub_note')->set('claimed_at', $u->createNamedParameter(Store::now(), IQueryBuilder::PARAM_INT))->set('tries', $u->createNamedParameter((int)$n['tries'] + 1, IQueryBuilder::PARAM_INT))
					->where($u->expr()->eq('id', $u->createNamedParameter((int)$n['id'], IQueryBuilder::PARAM_INT)))->andWhere($u->expr()->eq('claimed_at', $u->createNamedParameter((int)$n['claimed_at'], IQueryBuilder::PARAM_INT)))->executeStatement() === 1;
				if (!$mine) {
					continue; // another request took it
				}
				if ($n['to'] === null) {
					$this->done((int)$n['id']);
					continue;
				}
				try {
					$to = json_decode($n['to'], true);
					$wait[] = [$n, $to, $this->clients->newClient()->postAsync($to['endpoint'], $this->push->request($to, $this->said(json_decode($n['data'], true), $to['lang'] ?? 'nl')))];
				} catch (\Throwable $e) {
					$this->failed($n, 0, $e->getMessage());
				}
			}
			foreach ($wait as [$n, $to, $promise]) {
				try {
					$code = $promise->wait()->getStatusCode();
				} catch (\Throwable $e) {
					$this->failed($n, 0, $e->getMessage());
					continue;
				}
				if ($code >= 200 && $code < 300) {
					$this->done((int)$n['id']);
				} elseif ($code === 404 || $code === 410) { // turned off on the phone itself
					$this->off($to['endpoint']);
					$this->done((int)$n['id']);
				} else {
					$this->failed($n, $code, '');
				}
			}
		}
	}

	/** In the language of that phone; what someone wrote in the chat stays as it is. */
	private function said(array $d, string $lang): array {
		return $lang === 'nl' || str_starts_with((string)($d['tag'] ?? ''), 'chat-') ? $d : ['title' => $this->words->in($d['title'], $lang), 'body' => $this->words->in($d['body'], $lang)] + $d;
	}

	private function done(int $id): void {
		$q = $this->db->getQueryBuilder();
		$q->delete('ttcclub_note')->where($q->expr()->eq('id', $q->createNamedParameter($id, IQueryBuilder::PARAM_INT)))->executeStatement();
	}

	/** Tried again a few minutes later, three times in all. */
	private function failed(array $n, int $code, string $why): void {
		if ((int)$n['tries'] >= 2 || in_array($code, [400, 401, 403, 413], true)) {
			$this->logger->warning("A message to a phone was refused ($code) $why", ['app' => Application::ID]);
			$this->done((int)$n['id']);
		}
	}

	/** For who has an account here. @param list<string> $uids */
	public function account(array $uids, string $subject, array $values, string $hash, string $object): void {
		foreach (array_unique($uids) as $uid) {
			$n = $this->manager->createNotification();
			$n->setApp(Application::ID)->setUser($uid)->setObject('club', $object);
			$this->manager->markProcessed($n); // the newer one takes its place
			$n->setDateTime(new \DateTime())->setSubject($subject, $values)->setLink($this->urls->linkToRouteAbsolute('ttcclub.page.index') . '#' . $hash);
			$this->manager->notify($n);
		}
	}

	public function read(string $uid, string $object): void {
		$this->manager->markProcessed($this->manager->createNotification()->setApp(Application::ID)->setUser($uid)->setObject('club', $object));
	}

	/** Phones that are signed out, and messages that nobody waits for any more. */
	public function purge(): void {
		$there = array_flip($this->door->devices());
		foreach ($this->rows($this->db->getQueryBuilder()->select('device')->from('ttcclub_push')) as $p) {
			if (!isset($there[$p['device']])) {
				$this->forget($p['device']);
			}
		}
		$q = $this->db->getQueryBuilder();
		$q->delete('ttcclub_note')->where($q->expr()->lt('created_at', $q->createNamedParameter(Store::now() - 86400000, IQueryBuilder::PARAM_INT)))->executeStatement();
	}
}
