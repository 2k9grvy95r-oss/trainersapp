<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

/**
 * How a training went, part by part: one score for everyone who was there, and only for who stood out a score of their own. Beside that per
 * player how it went that day, with a note for the player and the parents and one that only trainers read. Advice makes proposals of it.
 */
class Rating {
	public function __construct(private Kit $kit, private Store $store, private Drills $drills, private Away $away) {
	}

	public function on(): bool {
		return $this->kit->on('drill_rating') && $this->kit->on('training_group');
	}

	/** What can be rated: each exercise, or the part itself when it has none; a warm-up is not. @return list<array{key: string, part: ?int, title: string, card: ?string, kind: ?string}> */
	private function items(array $training): array {
		$blocks = json_decode($training['data']['program'] ?? '[]', true) ?: [];
		$bank = array_filter(array_column(array_merge([], ...array_column($blocks, 'items')), 'card')) === [] ? [] : $this->drills->bank();
		$out = [];
		foreach ($blocks as $n => $b) {
			$type = $b['type'] ?? null;
			foreach ($b['items'] as $i) {
				$card = $i['card'] ?? null;
				$kind = $card === null ? $type : $bank[$card]['t'] ?? $type;
				if ($kind === 'warmup' || $type === 'warmup') {
					continue;
				}
				$key = $card === null ? 't-' . substr(sha1($i['text'] ?? ''), 0, 16) : 'k-' . $card;
				$out[$key] ??= ['key' => $key, 'part' => $n, 'title' => mb_substr($card === null ? $i['text'] ?? '' : $bank[$card]['h'] ?? $i['name'] ?? $card, 0, 160), 'card' => $card, 'kind' => $kind];
			}
			if ($b['items'] === [] && in_array($type, ['control', 'footwork', 'tactical'], true)) {
				$key = 'b-' . substr(sha1($b['name']), 0, 16);
				$out[$key] ??= ['key' => $key, 'part' => $n, 'title' => $b['name'], 'card' => null, 'kind' => $type];
			}
		}
		return $out === [] ? [['key' => 'all', 'part' => null, 'title' => '', 'card' => null, 'kind' => null]] : array_values($out);
	}

	/** @return array<string, array> what is known of who comes, by player */
	private function rows(string $training): array {
		return array_column(array_filter(array_column($this->kit->live('training_presence'), 'data'), static fn (array $d) => $d['training'] === $training), null, 'player');
	}

	/** Whether someone was there: what was ticked off, and else whether nobody said no. */
	private function there(array $training, string $player, ?array $row): bool {
		return isset($row['status']) ? in_array($row['status'], ['present', 'late'], true) : (isset($row['reply']) ? $row['reply'] === 'yes' : $this->away->on($player, $training['data']['date'], 'training') === null);
	}

	/** The players of a training: those of the group, and whoever trained along. @return list<string> */
	public function players(array $training): array {
		$active = $this->kit->byId('player');
		$free = !empty($this->store->record('training_group', $training['data']['group'])['data']['free']);
		$rows = $this->rows($training['uuid']);
		$ids = $free ? [] : array_column(array_filter(array_column($this->kit->live('training_member'), 'data'), static fn (array $m) => $m['group'] === $training['data']['group'] && !empty($active[$m['player']]['data']['active'])), 'player');
		return array_values(array_filter(array_unique([...$ids, ...array_keys(array_filter($rows, static fn (array $r) => isset($r['status']) || $free && ($r['reply'] ?? null) === 'yes'))]), static fn (string $p) => isset($active[$p])));
	}

	/** Who comes to a training, as far as is known. @return list<string> */
	public function coming(array $training): array {
		$rows = $this->rows($training['uuid']);
		return array_values(array_filter($this->players($training), fn (string $p) => $this->there($training, $p, $rows[$p] ?? null)));
	}

	private function open(array $training): void {
		if (!$this->on()) {
			throw new \InvalidArgumentException('Zet eerst Opvolging aan bij de onderdelen.');
		}
		if ($training['data']['date'] > Books::today() || !empty($training['data']['cancelled'])) {
			throw new \InvalidArgumentException('Beoordelen kan vanaf de dag van de training.');
		}
	}

	/** Everything to fill in the sheet of one training. */
	public function get(array $training): array {
		if (!$this->on()) { // to look at it may be before the day: a phone keeps it for a hall without internet
			throw new \InvalidArgumentException('Zet eerst Opvolging aan bij de onderdelen.');
		}
		$id = $training['uuid'];
		$of = fn (string $part): array => array_filter(array_column($this->kit->live($part), 'data'), static fn (array $d) => $d['training'] === $id);
		$rows = $this->rows($id);
		$scores = [];
		foreach ($of('drill_rating') as $d) {
			$scores[$d['item']] = ['score' => $d['score'], 'hard' => $d['hard'], 'note' => $d['note'], 'own' => []];
		}
		foreach ($of('drill_score') as $d) {
			$scores[$d['item']] ??= ['score' => null, 'hard' => null, 'note' => null, 'own' => []];
			$scores[$d['item']]['own'][$d['player']] = $d['score'];
		}
		foreach ($scores as &$s) {
			$s['own'] = (object)$s['own'];
		}
		unset($s);
		$views = [];
		foreach ($of('training_view') as $d) {
			$views[$d['player']] = array_intersect_key($d, array_flip(['physical', 'mental', 'behaviour', 'note', 'internal']));
		}
		$people = array_map(fn (string $p): array => ['id' => $p, 'name' => $this->kit->name($p), 'there' => $this->there($training, $p, $rows[$p] ?? null)], $this->players($training));
		usort($people, static fn (array $a, array $b) => strcasecmp($a['name'], $b['name']));
		return ['items' => $this->items($training), 'players' => $people, 'scores' => (object)$scores, 'views' => (object)$views];
	}

	private static function stars(mixed $v): ?int {
		return $v === null || $v === 0 ? null : (is_int($v) && $v >= 1 && $v <= 5 ? $v : throw new \InvalidArgumentException('Kies 1 tot 5.'));
	}

	/**
	 * Writes one thing that was filled in: only what is in $v changes.
	 * @param array<string, mixed> $v item with score, hard, note, own (player => score or null), or player with physical, mental, behaviour, note, internal
	 */
	public function set(array $training, array $v, string $who): array {
		$this->open($training);
		$who = mb_substr($who, 0, 90);
		$id = $training['uuid'];
		$day = $training['data']['date'];
		$line = static fn (string $n, int $max, string $what): array => array_key_exists($n, $v) ? [$n => Kit::text(is_string($v[$n]) ? $v[$n] : '', $max, $what)] : [];
		$players = $this->players($training);
		if (is_string($v['player'] ?? null)) {
			if (!in_array($v['player'], $players, true)) {
				throw new \InvalidArgumentException('Deze speler was niet op deze training.');
			}
			$set = array_map(self::stars(...), array_intersect_key($v, array_flip(['physical', 'mental', 'behaviour']))) + $line('note', 1000, 'de nota') + $line('internal', 1000, 'de nota');
			$key = ['training' => $id, 'player' => $v['player']];
			$this->kit->write('training_view', Fields::keyId(['training', 'player'], $key), static fn () => $key + ['day' => $day, 'author' => $who] + $set, $who);
			return $this->get($training);
		}
		$item = array_column($this->items($training), null, 'key')[is_string($v['item'] ?? null) ? $v['item'] : ''] ?? throw new \InvalidArgumentException('Dit onderdeel staat niet meer in de voorbereiding. Open de training opnieuw.');
		$key = ['training' => $id, 'item' => $item['key']];
		$own = is_array($v['own'] ?? null) ? array_intersect_key($v['own'], array_flip($players)) : [];
		$rows = $this->rows($id);
		$there = array_values(array_filter($players, fn (string $p) => $this->there($training, $p, $rows[$p] ?? null)));
		$set = (array_key_exists('score', $v) ? ['score' => self::stars($v['score'])] : []) + (array_key_exists('hard', $v) ? ['hard' => in_array($v['hard'], ['easy', 'ok', 'hard'], true) ? $v['hard'] : null] : []) + $line('note', 500, 'de opmerking');
		$own = array_map(self::stars(...), $own);
		$this->kit->write('drill_rating', Fields::keyId(['training', 'item'], $key), static fn () => $key + ['day' => $day, 'title' => $item['title'], 'card' => $item['card'], 'kind' => $item['kind'], 'there' => mb_strlen($t = implode(' ', $there)) <= 8000 ? $t : null, 'author' => $who] + $set, $who);
		foreach ($own as $p => $score) {
			$one = $key + ['player' => (string)$p];
			$at = Fields::keyId(['training', 'item', 'player'], $one);
			if ($score !== null) {
				$this->kit->write('drill_score', $at, static fn () => $one + ['score' => $score], $who);
			} elseif (($r = $this->store->record('drill_score', $at)) !== null) {
				$this->store->forget($r);
			}
		}
		return $this->get($training);
	}

	/** Every score since a day: that of the group for who was there, unless someone has one of their own. @return array<string, list<array>> player => day, card, title, kind, stars, training */
	public function scores(string $since): array {
		if (!$this->on()) {
			return [];
		}
		$rows = [];
		foreach ($this->kit->live('training_presence') as $r) {
			isset($r['data']['status']) && $rows[$r['data']['training']][$r['data']['player']] = in_array($r['data']['status'], ['present', 'late'], true);
		}
		$own = [];
		foreach ($this->kit->live('drill_score') as $r) {
			$own[$r['data']['training']][$r['data']['item']][$r['data']['player']] = $r['data']['score'];
		}
		$out = [];
		foreach ($this->kit->live('drill_rating') as $r) {
			$d = $r['data'];
			if (($d['day'] ?? '') < $since) {
				continue;
			}
			$known = $rows[$d['training']] ?? [];
			$all = $d['score'] === null ? [] : array_fill_keys(array_filter([...array_filter(explode(' ', $d['there'] ?? ''), static fn (string $p) => $known[$p] ?? true), ...array_keys(array_filter($known))]), $d['score']);
			foreach (array_filter($own[$d['training']][$d['item']] ?? [], static fn (string $p) => $known[$p] ?? true, ARRAY_FILTER_USE_KEY) + $all as $p => $stars) {
				$out[$p][] = ['day' => $d['day'], 'training' => $d['training'], 'card' => $d['card'], 'title' => $d['title'], 'kind' => $d['kind'], 'stars' => $stars];
			}
		}
		return $out;
	}
}
