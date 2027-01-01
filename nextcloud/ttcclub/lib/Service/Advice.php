<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

/**
 * What a player can work on, and exercises for it. It follows fixed rules, no outside service: the scores after a training (Rating), what
 * trainers and the player wrote, and the stars in the follow-up. Each exercise is looked at stroke by stroke, so what is hard for someone
 * points to the cards that train exactly that. The rules come from the Tafeltennis App.
 */
class Advice {
	private const DAYS = 90;
	/** What someone can work on: words in what was written, how it shows in a stroke on a card, and for some the kind of exercise. */
	private const FOCUS = [
		'serve' => ['words' => 'opslag|opslagen|service|serve|serveren|servir', 'stroke' => 'opslag', 'kind' => 'tactical'],
		'return' => ['words' => 'return|terugslag|terugslaan|retour|remise', 'kind' => 'tactical'],
		'backhand' => ['words' => 'rughand|backhand|bh|rh|revers', 'stroke' => 'rughand'],
		'forehand' => ['words' => 'voorhand|forehand|fh|vh|coup droit', 'stroke' => 'voorhand'],
		'topspin' => ['words' => 'topspin|topspins|overspin|spin|lift', 'stroke' => 'topspin|overspin'],
		'block' => ['words' => 'block|blok|blokken|blocken|bloc|blocage|blocks', 'stroke' => 'block'],
		'push' => ['words' => 'push|snijden|snijbal|onderspin|poussette|backspin', 'stroke' => 'snijden|push|onderspin'],
		'flip' => ['words' => 'flip|flippen|flick', 'stroke' => 'flip'],
		'counter' => ['words' => 'contra|counter|contre', 'stroke' => 'contra'],
		'short_game' => ['words' => 'kort spel|kort leggen|korte bal|korte ballen|stopbal|jeu court|short game', 'stroke' => 'stopbal|kort leggen|korte opslag'],
		'footwork' => ['words' => 'voetenwerk|verplaatsing|verplaatsen|benen|footwork|jambes|déplacement|déplacements|legs', 'kind' => 'footwork'],
		'control' => ['words' => 'controle|regelmaat|regelmatig|fouten|constant|consistency|control|régularité|contrôle', 'kind' => 'control'],
		'tactics' => ['words' => 'tactiek|tactisch|tactische|plaatsing|keuze|keuzes|tactic|tactics|tactique|placement', 'kind' => 'tactical'],
		'attack' => ['words' => 'aanval|aanvallen|aanvallend|afmaken|smash|smashen|attack|attaque', 'side' => 'attack'],
		'defense' => ['words' => 'verdediging|verdedigen|lob|defense|defence|défense', 'side' => 'defense'],
		'match_play' => ['words' => 'wedstrijd|wedstrijden|mentaal|druk|spanning|stress|concentratie|match|matchs|mental|concentration|pressure', 'free' => true],
	];
	private const PRAISE = '/(?<!\p{L})(mooi|mooie|goed|goede|knap|prima|vlot|sterk|sterke|super|top|bravo|proficiat|uitstekend|bien|belle|beau|excellent|good|great|nice|well)(?!\p{L})/iu';
	private const BUT = '/(?<!\p{L})(niet|geen|nog|meer|minder|maar|moet|kan|let op|werken aan|oefenen|pas|plus|moins|mais|encore|not|more|less|but|still|needs?)(?!\p{L})/iu';
	/** A low star in the follow-up points to one of them. */
	private const ASPECT = ['technique' => 'control', 'physical' => 'footwork', 'mental' => 'match_play'];
	/** The parts of a training: warm-up, at the table, control, footwork, tactical, a match, the end. See SLOTS in js/rate.js. */
	private const SHORT = [6, 6, 12, 12, 10, 8, 6];
	private const LONG = [10, 8, 22, 22, 18, 5, 5];
	private const MAIN = [2 => 'control', 3 => 'footwork', 4 => 'tactical'];

	/** @var ?array<string, list<array>> */
	private ?array $scores = null;
	/** @var array<string, array{array<string, float>, int}> */
	private array $about = [];

	public function __construct(private Kit $kit, private Drills $drills, private Rating $rating) {
	}

	private static function ago(int $days): string {
		return (new \DateTimeImmutable(Books::today()))->modify("-$days days")->format('Y-m-d');
	}

	/** @return array{array<string, float>, int} how much of each thing is in a card (0 to 1), and how hard it is (1 to 5) */
	private function card(string $key, array $c): array {
		if (isset($this->about[$key])) {
			return $this->about[$key];
		}
		$kind = $c['t'] ?? '';
		$steps = [];
		foreach (preg_split('/\R/u', mb_strtolower($c['p'] ?? '')) as $line) {
			if (str_contains($line, '→') || !empty($c['own'])) {
				$steps[] = explode('→', $line)[0];
			}
		}
		$in = [];
		foreach (self::FOCUS as $code => $f) {
			$n = !isset($f['stroke']) ? 0 : count(array_filter($steps, static fn (string $s) => preg_match('/' . $f['stroke'] . '/u', $s) === 1));
			$share = match (true) {
				$code === 'serve' => $kind === 'tactical' && $n > 0 ? 1.0 : 0.0, // elsewhere the serve only starts the rally
				isset($f['kind']) => $kind === $f['kind'] ? ($code === 'tactics' || $code === 'return' ? .8 : .5) : 0.0,
				isset($f['side']) => ($c['a'] ?? '') === $f['side'] ? .3 : 0.0,
				isset($f['free']) => $kind === 'tactical' && (str_contains($c['p'] ?? '', 'vrij spel') || $steps === []) ? .6 : 0.0,
				default => $n < 2 && count($steps) > 3 ? $n * .15 : min(1.0, 1.6 * $n / max(1, count($steps))),
			};
			if ($share > 0) {
				$in[$code] = $share;
			}
		}
		$level = match ($kind) {
			'control' => ($c['r'] ?? '') === 'irregular' ? 3 : (($c['f'] ?? '') === 'combined' ? 2 : 1),
			'footwork' => ($c['r'] ?? '') === 'irregular' ? 4 : (($c['f'] ?? '') === 'combined' ? 3 : 2),
			'tactical' => str_contains($c['i'] ?? '', 'Alternatieve oefening') || $steps === [] ? 4 : 3,
			default => 2,
		} + (in_array(substr($key, -1), ['c', 'd'], true) && isset($c['w']) ? 1 : 0);
		return $this->about[$key] = [$in, empty($c['own']) ? min(5, $level) : 2];
	}

	/** @return list<array> the scores of one player since a day */
	private function of(string $player, string $since): array {
		$this->scores ??= $this->rating->scores(self::ago(2 * self::DAYS));
		return array_values(array_filter($this->scores[$player] ?? [], static fn (array $s) => $s['day'] >= $since));
	}

	private static function mean(array $n): ?float {
		return $n === [] ? null : array_sum($n) / count($n);
	}

	/**
	 * What is known of a player. $see: "all" for trainers with the rights to the follow-up, "coach" for a trainer from outside (what is
	 * said at trainings, not the assessments), "player" for the player and the parents (only what trainers share).
	 */
	private function know(string $player, string $see): array {
		$now = self::ago(self::DAYS);
		$then = self::ago(2 * self::DAYS);
		$mine = fn (string $part): array => array_values(array_filter(array_column($this->kit->live($part), 'data'), static fn (array $d) => $d['player'] === $player));
		$seen = $see === 'coach' ? [] : array_filter($mine('assessment'), static fn (array $d) => $d['day'] >= $then && ($see === 'all' || !empty($d['shared'])));
		$views = array_filter($mine('training_view'), static fn (array $d) => $d['day'] >= $then);
		$stars = [];
		foreach ([...$seen, ...$views] as $d) {
			foreach (['technique', 'physical', 'mental', 'behaviour'] as $a) {
				isset($d[$a]) && $stars[$a][$d['day'] >= $now ? 'now' : 'before'][] = $d[$a];
			}
		}
		foreach ($this->of($player, $then) as $s) {
			$stars['technique'][$s['day'] >= $now ? 'now' : 'before'][] = $s['stars'];
		}
		$aspects = [];
		foreach ($stars as $a => $x) {
			isset($x['now']) && $aspects[] = ['aspect' => $a, 'now' => round(self::mean($x['now']), 1), 'before' => isset($x['before']) ? round(self::mean($x['before']), 1) : null, 'n' => count($x['now'])];
		}
		$words = [];
		foreach ($views as $d) {
			isset($d['note']) && $d['day'] >= $now && $words[] = ['from' => 'training', 'day' => $d['day'], 'text' => $d['note']];
			$see !== 'player' && isset($d['internal']) && $d['day'] >= $now && $words[] = ['from' => 'internal', 'day' => $d['day'], 'text' => $d['internal']];
		}
		foreach ($seen as $d) {
			isset($d['next']) && $d['day'] >= $now && $words[] = ['from' => 'assessment', 'day' => $d['day'], 'text' => $d['next']];
		}
		foreach ($see === 'coach' ? [] : $mine('goal') as $d) {
			$d['status'] === 'open' && ($see === 'all' || !empty($d['shared'])) && $words[] = ['from' => 'goal', 'day' => null, 'text' => $d['title']];
		}
		$self = $mine('self_view');
		usort($self, static fn (array $a, array $b) => $b['day'] <=> $a['day']);
		isset($self[0]['note']) && $self[0]['day'] >= $then && $words[] = ['from' => 'self', 'day' => $self[0]['day'], 'text' => $self[0]['note']];
		usort($words, static fn (array $a, array $b) => ($b['day'] ?? '9') <=> ($a['day'] ?? '9'));
		return ['aspects' => $aspects, 'words' => $words, 'scores' => $this->of($player, $now)];
	}

	/** @return array{array<string, array{weight: float, why: list<array>}>, list<string>} what to work on, the heaviest first, and what goes well */
	private function focus(array $know): array {
		$out = [];
		$add = static function (string $code, float $weight, string $why, mixed $what) use (&$out): void {
			$out[$code] ??= ['weight' => 0.0, 'why' => []];
			$out[$code]['weight'] += $weight;
			$out[$code]['why'][] = [$why, $what];
		};
		foreach ($know['words'] as $w) {
			// A compliment is no work point: "mooi gewerkt aan je topspin", but not "goed, maar let op je rughand".
			if (preg_match(self::PRAISE, $w['text']) && !preg_match(self::BUT, $w['text'])) {
				continue;
			}
			foreach (self::FOCUS as $code => $f) {
				if (preg_match('/(?<![\p{L}\p{N}])(' . $f['words'] . ')(?![\p{L}\p{N}])/iu', $w['text'])) {
					$add($code, $w['from'] === 'self' ? 2 : 3, $w['from'], mb_substr($w['text'], 0, 160));
				}
			}
		}
		foreach ($know['aspects'] as $a) {
			if ($a['now'] < 3.5 && $a['aspect'] !== 'technique' && isset(self::ASPECT[$a['aspect']])) {
				$add(self::ASPECT[$a['aspect']], (3.5 - $a['now']) * 2, 'aspect', $a['aspect']);
			}
		}
		$bank = $know['scores'] === [] ? [] : $this->drills->bank();
		$got = [];
		foreach ($know['scores'] as $s) {
			foreach ($this->card((string)$s['card'], $bank[$s['card']] ?? ['t' => $s['kind']])[0] as $code => $share) {
				if ($share >= .3 && $code !== 'attack' && $code !== 'match_play') {
					$got[$code]['sum'] = ($got[$code]['sum'] ?? 0) + $share * $s['stars'];
					$got[$code]['of'] = ($got[$code]['of'] ?? 0) + $share;
					$got[$code]['n'] = ($got[$code]['n'] ?? 0) + 1;
				}
			}
		}
		$good = [];
		foreach ($got as $code => $x) {
			$mean = $x['sum'] / $x['of'];
			if ($mean < 2.9 && ($x['n'] > 1 || in_array($code, ['control', 'footwork', 'tactics'], true))) { // one exercise says something about its kind, not yet about each stroke in it
				$add($code, (3.4 - $mean) * 1.6 * min(1.5, .7 + .2 * $x['n']), 'scores', round($mean, 1));
			} elseif ($mean >= 3.8 && $x['n'] >= 2) {
				$good[$code] = $mean;
			}
		}
		uasort($out, static fn (array $a, array $b) => $b['weight'] <=> $a['weight']);
		arsort($good);
		return [$out, array_slice(array_values(array_diff(array_keys($good), array_keys($out))), 0, 4)];
	}

	/** Exercises by how they went, for the cards alone. @return array<string, float> card => mean */
	private static function cards(array $scores): array {
		$all = [];
		foreach ($scores as $s) {
			$s['card'] !== null && $all[$s['card']][] = $s['stars'];
		}
		return array_map(self::mean(...), $all);
	}

	/** Roughly what a player can handle, by the ranking. */
	private function level(string $player): int {
		$r = strtoupper($this->kit->byId('player')[$player]['data']['ranking'] ?? '');
		return match (true) { $r === '' || $r[0] === 'N' || in_array($r, ['E6', 'E4'], true) => 2, $r[0] === 'E' || $r[0] === 'D' => 3, $r[0] === 'C' => 4, $r[0] === 'A' || $r[0] === 'B' => 5, default => 2 };
	}

	/**
	 * The cards that fit best. @param array<string, float> $want weight per thing to work on @param array<string, float> $minus cards that count for less
	 * @param array<string, float> $plus cards that count for more @return list<array{string, list<string>}> card and what it trains
	 */
	private function pick(array $want, int $level, array $minus, array $plus, string $seed, int $n, ?string $kind = null): array {
		$top = array_sum(array_slice($want, 0, 3)) ?: 1.0;
		$list = [];
		foreach ($this->drills->bank() as $key => $c) {
			$key = (string)$key;
			if (($kind !== null && ($c['t'] ?? '') !== $kind) || !in_array($c['t'] ?? '', self::MAIN, true) || empty($c['p'])) {
				continue;
			}
			[$in, $hard] = $this->card($key, $c);
			if ($hard > $level + 1) {
				continue;
			}
			// A little chance in it, the same all day for the same question, so that not everyone gets the same ten cards.
			$list[$key] = [$in, ($plus[$key] ?? 0) - ($minus[$key] ?? 0) - .12 * abs($hard - $level) + .25 * hexdec(substr(md5($key . $seed), 0, 6)) / 0xffffff, $c['of'] ?? $key];
		}
		$out = [];
		while (count($out) < $n && $list !== []) {
			$best = null;
			$most = -INF;
			foreach ($list as $key => [$in, $own]) {
				$score = $own;
				foreach ($in as $code => $share) {
					$score += ($want[$code] ?? 0) / $top * $share;
				}
				if ($score > $most) {
					[$best, $most] = [$key, $score];
				}
			}
			$fit = array_intersect_key($list[$best][0], array_filter($want, static fn (float $w) => $w > 0));
			uksort($fit, static fn (string $a, string $b) => $want[$b] * $fit[$b] <=> $want[$a] * $fit[$a]);
			$out[] = [(string)$best, array_slice(array_keys($fit), 0, 2)];
			foreach (array_slice(array_keys($fit), 0, 2) as $code) { // the next one trains something else
				$want[$code] *= .45;
			}
			$list = array_filter($list, static fn (array $x) => $x[2] !== $list[$best][2]); // no other variant of the same card
		}
		return $out;
	}

	/** What went badly comes back easier: the card itself, or another variant that is not harder. @return array<string, float> */
	private function easier(array $hard): array {
		$out = [];
		$bank = $this->drills->bank();
		foreach ($hard as $key) {
			$c = $bank[$key] ?? null;
			if ($c === null || !empty($c['own'])) {
				continue;
			}
			$of = $c['of'] ?? (string)$key;
			foreach ([$of, "{$of}a", "{$of}b"] as $k) {
				if ($k !== (string)$key && isset($bank[$k]) && $this->card($k, $bank[$k])[1] <= $this->card((string)$key, $c)[1]) {
					$out[$k] = .35;
					break;
				}
			}
		}
		return $out;
	}

	/** One player: what goes well, what is hard, what to work on and exercises for that. $see: see know(). */
	public function player(string $player, string $see): array {
		$know = $this->know($player, $see);
		[$focus, $good] = $this->focus($know);
		$cards = self::cards($know['scores']);
		$titles = array_column(array_filter($know['scores'], static fn (array $s) => $s['card'] !== null), 'title', 'card');
		$list = static fn (array $x): array => array_map(static fn (string|int $k) => ['card' => (string)$k, 'title' => $titles[$k], 'mean' => round($x[$k], 1)], array_slice(array_keys($x), 0, 5));
		$hard = array_filter($cards, static fn (float $m) => $m <= 2.5);
		$easy = array_filter($cards, static fn (float $m) => $m >= 4);
		asort($hard);
		arsort($easy);
		$focus = array_slice($focus, 0, $see === 'player' ? 3 : 5);
		$skip = array_map(static fn (float $m) => $m >= 4.5 || $m <= 2.5 ? 9.0 : .3, $cards);
		$picked = $focus === [] && $hard === [] ? [] : $this->pick(array_map(static fn (array $f) => $f['weight'], $focus), $this->level($player), $skip, $this->easier(array_keys($hard)), $player . substr(Books::today(), 0, 7), $see === 'player' ? 4 : 6);
		$told = $picked === [] ? [] : $this->drills->tell([['items' => array_map(static fn (array $x) => ['card' => $x[0]], $picked)]])[0]['items'];
		foreach ($told as $i => &$t) {
			$t += ['id' => $picked[$i][0], 'for' => $picked[$i][1]];
		}
		unset($t);
		return ['aspects' => $see === 'player' ? [] : $know['aspects'], 'focus' => array_map(static fn (string $code, array $f) => ['code' => $code, 'why' => array_slice(array_map(static fn (array $w) => $w[0] === 'scores' && $see === 'player' ? ['scores', null] : $w, $f['why']), 0, 3)], array_keys($focus), array_values($focus)),
			'good' => $good, 'hard' => $see === 'player' ? [] : $list($hard), 'strong' => $see === 'player' ? [] : $list($easy), 'words' => array_slice(array_values(array_filter($know['words'], static fn (array $w) => $w['from'] !== 'self' && ($see === 'all' ? in_array($w['from'], ['training', 'internal'], true) : $w['from'] !== 'goal' && $w['from'] !== 'assessment'))), 0, 8),
			'n' => count($know['scores']), 'exercises' => $told];
	}

	/**
	 * A whole training for who comes: the usual parts, with exercises for what these players find hard. Nothing is written.
	 * @param string $see see know() @param bool $names whether the reader may know whose point it is
	 */
	public function training(array $training, string $see, bool $names, int $seed): array {
		$t = $training['data'];
		$long = !empty($t['end_time']) ? (int)((strtotime('2000-01-01 ' . $t['end_time'] . ' UTC') - strtotime('2000-01-01 ' . $t['start_time'] . ' UTC')) / 60) : 0;
		$long = $long >= 30 && $long <= 240 ? $long : 60;
		$players = $this->rating->coming($training);
		$want = [];
		$who = [];
		$skip = [];
		$hard = [];
		$levels = [];
		$known = 0;
		foreach ($players as $p) {
			$know = $this->know($p, $see);
			[$focus] = $this->focus($know);
			$known += $focus !== [] || $know['scores'] !== [] ? 1 : 0;
			$levels[] = $this->level($p);
			$sum = array_sum(array_column($focus, 'weight')) ?: 1.0;
			foreach ($focus as $code => $f) { // everyone counts as much, also who has more written about them
				$want[$code] = ($want[$code] ?? 0) + $f['weight'] / $sum * min(1.0, .5 + $sum / 10);
				$who[$code][] = $p;
			}
			foreach (self::cards($know['scores']) as $card => $mean) {
				$mean >= 4.5 && $skip[$card] = ($skip[$card] ?? 0) + 1 / count($players);
				$mean <= 2.5 && $hard[$card] = ($hard[$card] ?? 0) + 1;
			}
		}
		arsort($want);
		// What this group did lately is left alone, and whether it was too easy or too hard counts.
		$shift = 0;
		$since = self::ago(28);
		foreach ($this->kit->live('training') as $r) {
			if ($r['data']['group'] === $t['group'] && $r['uuid'] !== $training['uuid'] && $r['data']['date'] >= $since && $r['data']['date'] < $t['date']) {
				foreach (json_decode($r['data']['program'] ?? '[]', true) ?: [] as $b) {
					foreach ($b['items'] as $i) {
						isset($i['card']) && $skip[$i['card']] = 1.5;
					}
				}
				$done[$r['uuid']] = true;
			}
		}
		foreach ($this->kit->live('drill_rating') as $r) {
			isset($done[$r['data']['training']]) && $shift += ['easy' => 1, 'hard' => -1][$r['data']['hard'] ?? ''] ?? 0;
		}
		sort($levels);
		$level = max(1, min(5, ($levels[intdiv(count($levels), 2)] ?? 2) + max(-1, min(1, intdiv($shift, 2)))));

		$base = $long >= 80 ? self::LONG : self::SHORT;
		$minutes = array_map(static fn (int $m) => max(3, (int)round($m * $long / array_sum($base))), $base);
		$need = ['control' => 0.0, 'footwork' => 0.0, 'tactical' => 0.0];
		foreach ($want as $code => $w) {
			$k = self::FOCUS[$code]['kind'] ?? null;
			$k !== null && $need[$k] += $w;
		}
		arsort($need);
		$order = array_keys($need);
		if ($need[$order[0]] > 0 && $need[$order[0]] > 1.3 * $need[$order[2]]) { // more time for the kind they need most
			$from = array_search($order[2], self::MAIN, true);
			$move = (int)round($minutes[$from] / 4);
			$minutes[$from] -= $move;
			$minutes[array_search($order[0], self::MAIN, true)] += $move;
		}
		$minutes[2] += $long - array_sum($minutes);
		$parts = [];
		$give = $want;
		$plus = $this->easier(array_keys($hard));
		foreach ($minutes as $slot => $m) {
			$items = [];
			if (isset(self::MAIN[$slot])) {
				$n = max(1, min(4, (int)round($m / 10)));
				foreach ($this->pick($give, $level, $skip, $plus, $training['uuid'] . $seed . $slot, $n, self::MAIN[$slot]) as $i => [$card, $for]) {
					$items[] = ['card' => $card, 'minutes' => intdiv($m, $n) + ($i < $m % $n ? 1 : 0), 'for' => $for];
					foreach ($for as $code) {
						$give[$code] *= .6;
					}
				}
			}
			$parts[] = ['slot' => $slot, 'minutes' => $m, 'items' => $items];
		}
		foreach ($this->drills->tell($parts) as $n => $p) {
			foreach ($p['items'] as $i => $told) {
				$parts[$n]['items'][$i]['told'] = $told;
			}
		}
		return ['parts' => $parts, 'minutes' => $long, 'players' => count($players), 'known' => $known, 'rev' => $this->drills->program('training', $training['uuid'])['rev'],
			'focus' => array_map(fn (string $code) => ['code' => $code, 'n' => count($who[$code]), 'who' => $names ? array_map($this->kit->name(...), $who[$code]) : []], array_slice(array_keys($want), 0, 5))];
	}
}
