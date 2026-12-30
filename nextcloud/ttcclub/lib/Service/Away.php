<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

/**
 * When a member is not there: one day or a period, for matches, trainings or both, with days in it on which they can come after all.
 * It counts as "no" for every match and training in it, until they answer for that one itself: that answer goes first.
 */
class Away {
	/** What it can be about. A new kind is a line here and one in js/away.js. */
	public const KINDS = ['match', 'training'];
	private const KEPT = '-120 days';

	/** @var ?list<array> */
	private ?array $all = null;

	public function __construct(private Kit $kit, private Store $store, private Lineup $lineup) {
	}

	/** @return list<array{id: string, player: string, from: string, until: string, for: list<string>, except: list<string>, note: ?string}> the first one first */
	public function all(): array {
		if ($this->all === null) {
			$this->all = array_map(static fn (array $r) => ['id' => $r['uuid'], 'player' => $r['data']['player'], 'from' => $r['data']['from_on'], 'until' => $r['data']['until_on'],
				'for' => self::split($r['data']['kinds']), 'except' => self::split($r['data']['except']), 'note' => $r['data']['note'] ?? null], $this->kit->live('away'));
			usort($this->all, static fn (array $a, array $b) => [$a['from'], $a['until']] <=> [$b['from'], $b['until']]);
		}
		return $this->all;
	}

	/** @param list<string> $ids @return list<array> what is not over yet */
	public function of(array $ids): array {
		return array_values(array_filter($this->all(), static fn (array $a) => in_array($a['player'], $ids, true) && $a['until'] >= Books::today()));
	}

	private static function split(?string $v): array {
		return $v === null || $v === '' ? [] : explode(',', $v);
	}

	private static function covers(array $a, string $day, string $kind): bool {
		return $a['from'] <= $day && $day <= $a['until'] && in_array($kind, $a['for'], true) && !in_array($day, $a['except'], true);
	}

	/** Why this member is not there on that day, or null when they said nothing. */
	public function on(string $player, string $day, string $kind): ?array {
		foreach ($this->all() as $a) {
			if ($a['player'] === $player && self::covers($a, $day, $kind)) {
				return $a;
			}
		}
		return null;
	}

	/**
	 * @param array{r: array, is?: string} $m the member
	 * @param array<string, mixed> $in from, until, for, except, note
	 */
	public function save(array $m, string $id, array $in, string $who): void {
		$player = $m['r']['uuid'];
		$day = static function (mixed $v): ?string {
			$d = is_string($v) ? \DateTimeImmutable::createFromFormat('!Y-m-d', $v) : false;
			return $d !== false && $d->format('Y-m-d') === $v ? $v : null;
		};
		$from = $day($in['from'] ?? null) ?? throw new \InvalidArgumentException('Kies de eerste dag.');
		$until = $day($in['until'] ?? null) ?? $from;
		$for = array_values(array_intersect(self::KINDS, is_array($in['for'] ?? null) ? $in['for'] : []));
		if ($until < $from) {
			throw new \InvalidArgumentException('De laatste dag kan niet voor de eerste liggen.');
		}
		if ($until < Books::today()) {
			throw new \InvalidArgumentException('Deze dagen zijn al voorbij.');
		}
		if ($until > (new \DateTimeImmutable($from))->modify('+366 days')->format('Y-m-d') || $from > (new \DateTimeImmutable(Books::today()))->modify('+800 days')->format('Y-m-d')) {
			throw new \InvalidArgumentException('Een periode duurt hoogstens een jaar.');
		}
		if ($for === []) {
			throw new \InvalidArgumentException('Vink Wedstrijd of Training aan, of allebei.');
		}
		$except = array_values(array_unique(array_filter(array_map($day, is_array($in['except'] ?? null) ? array_slice($in['except'], 0, 100) : []), static fn (?string $d) => $d !== null && $d >= $from && $d <= $until)));
		sort($except);
		if ($except !== [] && count($except) > (new \DateTimeImmutable($from))->diff(new \DateTimeImmutable($until))->days) {
			throw new \InvalidArgumentException('Je bent dan op alle dagen beschikbaar. Wis de afwezigheid in plaats daarvan.');
		}
		$note = Kit::text((string)($in['note'] ?? ''), 200, 'het bericht');
		if ($id !== '' && $this->kit->there('away', $id, 'Deze afwezigheid is er niet meer.')['data']['player'] !== $player) {
			throw new \InvalidArgumentException('Deze afwezigheid is er niet meer.');
		}
		if ($id === '' && count($this->of([$player])) >= 60) {
			throw new \InvalidArgumentException('Er staan al veel afwezigheden. Wis eerst wat niet meer nodig is.');
		}
		$was = array_values(array_filter($this->all(), static fn (array $a) => $a['id'] === $id))[0] ?? null;
		$this->kit->write('away', $id === '' ? Kit::uuid() : $id, static fn () => ['player' => $player, 'from_on' => $from, 'until_on' => $until, 'kinds' => implode(',', $for), 'except' => implode(',', $except) ?: null, 'note' => $note], $who);
		$this->all = null;
		$this->answers($m, ['from' => $from, 'until' => $until, 'for' => $for, 'except' => $except, 'note' => $note], $was, $who);
	}

	public function delete(string $player, string $id): void {
		$r = $this->kit->there('away', $id, 'Deze afwezigheid is er niet meer.');
		if ($r['data']['player'] !== $player) {
			throw new \InvalidArgumentException('Deze afwezigheid is er niet meer.');
		}
		$this->store->forget($r);
		$this->all = null;
	}

	/** Who said yes before for a day that is now in it, no longer does. In a line-up that was made known, the trainer and the captain hear it. */
	private function answers(array $m, array $a, ?array $was, string $who): void {
		$player = $m['r']['uuid'];
		$new = static fn (string $day, string $kind): bool => $day >= Books::today() && self::covers($a, $day, $kind) && ($was === null || !self::covers($was, $day, $kind));
		$matches = $this->kit->byId('ic_match');
		$picks = [];
		foreach ($this->kit->live('ic_pick') as $r) {
			if ($r['data']['player'] === $player) {
				$picks[$r['data']['match']] = $r;
			}
		}
		foreach ($matches as $id => $x) {
			if ($x['data']['score_home'] !== null || !$new($x['data']['date'], 'match')) {
				continue;
			}
			if (in_array($player, Lineup::published($x['data']), true)) {
				if (($picks[$id]['data']['answer'] ?? null) !== 'no') {
					$this->lineup->confirm($id, $m, false, $a['note'] ?? 'Afwezig', $who);
				}
			} elseif (in_array($picks[$id]['data']['reply'] ?? null, ['yes', 'maybe'], true)) {
				$this->kit->write('ic_pick', $picks[$id]['uuid'], static fn () => ['reply' => null, 'note' => null], $who);
			}
		}
		$trainings = $this->kit->byId('training');
		foreach ($this->kit->live('training_presence') as $r) {
			$t = $trainings[$r['data']['training']]['data'] ?? null;
			if ($t !== null && $r['data']['player'] === $player && ($r['data']['reply'] ?? null) === 'yes' && $new($t['date'], 'training')) {
				$this->kit->write('training_presence', $r['uuid'], static fn () => ['reply' => null, 'reason' => null], $who);
			}
		}
	}

	public function purge(): void {
		$old = (new \DateTimeImmutable(Books::today()))->modify(self::KEPT)->format('Y-m-d');
		foreach ($this->kit->live('away') as $r) {
			if ($r['data']['until_on'] < $old) {
				$this->store->forget($r);
			}
		}
	}
}
