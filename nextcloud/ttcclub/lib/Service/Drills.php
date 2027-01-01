<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

use OCA\TtcClub\AppInfo\Application;
use OCP\IConfig;

/** The exercises: the cards that come with the app (data/oefenkaarten.zip, only to read), those the club adds, and a training made of them. */
class Drills {
	private const PACK = __DIR__ . '/../../data/oefenkaarten.zip';
	/** @var ?array<string, true> */
	private ?array $keys = null;
	/** @var ?array<string, array> */
	private ?array $bank = null;

	public function __construct(private Store $store, private Kit $kit, private IConfig $config) {
	}

	private function pack(string $name): string {
		$z = new \ZipArchive();
		$got = $z->open(self::PACK, \ZipArchive::RDONLY) === true ? $z->getFromName($name) : false;
		return $got === false ? throw new \InvalidArgumentException('Deze oefening is er niet.') : $got;
	}

	public function cards(): string {
		return $this->pack('cards.json');
	}

	public function drawing(string $name): string {
		return preg_match('/^[\w-]{1,20}$/D', $name) ? $this->pack($name . '.webp') : throw new \InvalidArgumentException('Deze tekening is er niet.');
	}

	private function known(string $key): bool {
		$this->keys ??= array_fill_keys(array_column(json_decode($this->cards(), true), 'k'), true);
		return isset($this->keys[$key]);
	}

	// --- what someone likes: for that person alone ---------------------------------------------
	/** @return list<string> */
	public function stars(string $uid): array {
		return json_decode($this->config->getUserValue($uid, Application::ID, 'drills', '[]'), true) ?: [];
	}

	/** @return list<string> */
	public function star(string $uid, string $key, bool $on): array {
		if ($on && !$this->known($key) && $this->own($key) === null) {
			throw new \InvalidArgumentException('Deze oefening is er niet meer.');
		}
		$now = array_values(array_diff($this->stars($uid), [$key]));
		if ($on) {
			$now = array_slice([...$now, $key], -500);
		}
		$this->config->setUserValue($uid, Application::ID, 'drills', json_encode($now));
		return $now;
	}

	private function own(string $id): ?array {
		return $this->kit->on('drill') && preg_match('/^[0-9a-f-]{36}$/D', $id) ? (($r = $this->store->record('drill', $id)) !== null && $r['deleted_at'] === null ? $r['data'] : null) : null;
	}

	// --- a training ----------------------------------------------------------------------------
	private static function shown(array $d): array {
		$text = $d['program'] ?? null;
		return ['blocks' => json_decode($text ?? '[]', true) ?: [], 'rev' => self::rev($text)];
	}

	private static function rev(?string $text): string {
		return $text === null ? '' : substr(sha1($text), 0, 16);
	}

	/** @param string $part training, or training_form for one that is kept to use again */
	public function program(string $part, string $id): array {
		return self::shown($this->kit->there($part, $id, 'Deze training bestaat niet meer.')['data']);
	}

	/** @return array<string, array> all cards by number, and those of the club. A variant (45a) has what its card (45) has, unless it says otherwise. */
	public function bank(): array {
		if ($this->bank !== null) {
			return $this->bank;
		}
		$cards = array_column(json_decode($this->cards(), true), null, 'k');
		foreach ($cards as $key => &$c) {
			if (isset($c['w'])) {
				$c['of'] = substr((string)$key, 0, -1);
				$c += array_diff_key($cards[$c['of']] ?? [], ['p' => 1]);
			}
		}
		unset($c);
		foreach ($this->kit->live('drill') as $r) {
			$cards[$r['uuid']] = ['k' => $r['uuid'], 'h' => $r['data']['title'], 't' => $r['data']['kind'] ?? null, 'p' => $r['data']['steps'] ?? null, 'i' => $r['data']['info'] ?? null, 'min' => $r['data']['minutes'] ?? null, 'own' => true];
		}
		return $this->bank = $cards;
	}

	/** A training to give it, with what is on the cards. @return list<array> */
	public function told(string $training): array {
		return $this->tell($this->program('training', $training)['blocks']);
	}

	/** @return list<array> the same for parts that are not kept yet */
	public function tell(array $blocks): array {
		$bank = array_filter(array_column(array_merge([], ...array_column($blocks, 'items')), 'card')) === [] ? [] : $this->bank();
		foreach ($blocks as &$b) {
			foreach ($b['items'] as &$i) {
				$key = $i['card'] ?? null;
				$c = $key === null ? null : $bank[$key] ?? null;
				$i = array_filter(['title' => $c['h'] ?? $i['name'] ?? ($key === null ? $i['text'] ?? null : null), 'card' => $c === null || !empty($c['own']) ? null : $key, 'variant' => $c['w'] ?? null, 'text' => $c['p'] ?? null, 'info' => $c['i'] ?? null,
					'repeat' => $c['b'] ?? null, 'draw' => $c['d'] ?? null, 'minutes' => $i['minutes'] ?? null, 'note' => $i['note'] ?? null], static fn ($v) => $v !== null && $v !== '');
			}
			unset($i);
		}
		unset($b);
		return $blocks;
	}

	/** @param string $rev what the writer started from; when someone else wrote meanwhile, nothing is lost and the writer hears so */
	public function save(string $training, array $blocks, string $rev, string $by): array {
		[$text, $n] = $this->clean($blocks);
		$this->kit->there('training', $training, 'Deze training bestaat niet meer.');
		$this->kit->write('training', $training, static function (?array $now) use ($text, $n, $rev): array {
			if ($now === null) {
				throw new \InvalidArgumentException('Deze training bestaat niet meer.');
			}
			if (self::rev($now['program'] ?? null) !== $rev && ($now['program'] ?? null) !== $text) {
				throw new \InvalidArgumentException('Iemand anders wijzigde deze voorbereiding intussen. Herlaad de pagina.');
			}
			return ['program' => $text, 'prepared' => $n];
		}, $by);
		return ['rev' => self::rev($text)];
	}

	/** Keeps the preparation of a training under a name. */
	public function keep(string $training, string $name, string $by): void {
		$text = $this->kit->there('training', $training, 'Deze training bestaat niet meer.')['data']['program'] ?? null;
		if ($text === null) {
			throw new \InvalidArgumentException('Deze training is nog niet voorbereid.');
		}
		$name = Kit::text($name, 80, 'een naam', true);
		foreach ($this->kit->live('training_form') as $r) {
			if (mb_strtolower($r['data']['name']) === mb_strtolower($name)) {
				throw new \InvalidArgumentException('Er is al een sjabloon met deze naam.');
			}
		}
		$this->kit->write('training_form', Kit::uuid(), static fn () => ['name' => $name, 'program' => $text], $by);
	}

	/** @return array{?string, int} the text to keep, and how many exercises are in it */
	private function clean(array $blocks): array {
		if (count($blocks) > 20) {
			throw new \InvalidArgumentException('Maak hoogstens 20 delen.');
		}
		$minutes = static fn (mixed $v): ?int => $v === null || $v === '' ? null : (is_int($v) && $v >= 1 && $v <= 300 ? $v : throw new \InvalidArgumentException('Vul de minuten in als een getal van 1 tot 300.'));
		$line = static fn (mixed $v, int $max, string $what, bool $needed = false): ?string => Kit::text(is_string($v) ? $v : '', $max, $what, $needed);
		$n = 0;
		$out = [];
		foreach ($blocks as $b) {
			$items = is_array($b) && is_array($b['items'] ?? null) ? $b['items'] : [];
			if (!is_array($b) || count($items) > 30) {
				throw new \InvalidArgumentException('Zet hoogstens 30 oefeningen in een deel.');
			}
			$list = [];
			foreach ($items as $i) {
				$card = is_array($i) && is_string($i['card'] ?? null) && $i['card'] !== '' ? $i['card'] : null;
				$own = $card === null ? null : $this->own($card);
				// What was deleted later stays in the preparation, with the name it had.
				$name = $own !== null ? $own['title'] : ($card === null || $this->known($card) ? null : $line($i['name'] ?? null, 120, 'de oefening', true));
				$list[] = array_filter(['card' => $card, 'name' => $name, 'text' => $line($i['text'] ?? null, 1000, 'de tekst', $card === null), 'minutes' => $minutes($i['minutes'] ?? null), 'note' => $line($i['note'] ?? null, 500, 'de nota')], static fn ($v) => $v !== null);
				$n++;
			}
			$out[] = array_filter(['name' => $line($b['name'] ?? null, 80, 'de naam van elk deel', true), 'info' => $line($b['info'] ?? null, 500, 'de uitleg'), 'minutes' => $minutes($b['minutes'] ?? null), 'type' => in_array($b['type'] ?? null, ['control', 'footwork', 'tactical', 'warmup'], true) ? $b['type'] : null], static fn ($v) => $v !== null) + ['items' => $list];
		}
		$text = $out === [] ? null : json_encode($out, JSON_UNESCAPED_UNICODE);
		return $text === null || strlen($text) <= 60000 ? [$text, $n] : throw new \InvalidArgumentException('Deze voorbereiding is te lang.');
	}
}
