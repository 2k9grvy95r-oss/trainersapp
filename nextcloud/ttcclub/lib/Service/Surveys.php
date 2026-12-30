<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

use OCP\IConfig;

/**
 * Asking all members and parents something. With an anonymous survey nothing of who answered is kept with the answer: no name, no time,
 * and that someone answered is one of a sorted list of marks, so that it cannot be laid beside the answers. Results only show from three answers.
 */
class Surveys {
	public const FEW = 3;
	private const KINDS = ['one', 'many', 'scale', 'text'];

	public function __construct(private Kit $kit, private Store $store, private IConfig $config) {
	}

	/** @return list<array{id: string, text: string, kind: string, options: list<string>, needed: bool}> */
	private static function questions(array $d): array {
		return json_decode((string)($d['questions'] ?? ''), true) ?: [];
	}

	private function answers(string $id): array {
		return array_values(array_filter($this->kit->live('survey_answer'), static fn (array $r) => $r['data']['survey'] === $id));
	}

	/** The board writes the questions. After the first answer they stay as they are. */
	public function ask(string $id, array $questions, string $by): void {
		$this->kit->there('survey', $id, 'Deze enquête bestaat niet meer.');
		if ($this->answers($id) !== []) {
			throw new \InvalidArgumentException('Er zijn al antwoorden. De vragen liggen nu vast.');
		}
		if (count($questions) > 40) {
			throw new \InvalidArgumentException('Stel hoogstens 40 vragen.');
		}
		$out = [];
		foreach (array_values($questions) as $n => $q) {
			$kind = is_array($q) ? $q['kind'] ?? '' : '';
			if (!in_array($kind, self::KINDS, true) || !is_string($q['text'] ?? null)) {
				throw new \InvalidArgumentException('Ongeldige vraag.');
			}
			$options = [];
			foreach (in_array($kind, ['one', 'many'], true) && is_array($q['options'] ?? null) ? $q['options'] : [] as $o) {
				$o = is_string($o) ? Kit::text($o, 150, 'een antwoord') : null;
				if ($o !== null && !in_array($o, $options, true)) {
					$options[] = $o;
				}
			}
			if (in_array($kind, ['one', 'many'], true) && (count($options) < 2 || count($options) > 20)) {
				throw new \InvalidArgumentException('Geef bij vraag ' . ($n + 1) . ' minstens twee en hoogstens twintig antwoorden.');
			}
			$out[] = ['id' => 'q' . ($n + 1), 'text' => Kit::text($q['text'], 300, 'vraag ' . ($n + 1), true), 'kind' => $kind, 'options' => $options, 'needed' => !empty($q['needed'])];
		}
		$this->kit->write('survey', $id, static fn () => ['questions' => json_encode($out, JSON_UNESCAPED_UNICODE)], $by);
	}

	private static function open(array $d): bool {
		return !empty($d['open']) && self::questions($d) !== [] && ($d['until'] ?? '9999') >= Books::today();
	}

	/** Nobody can work back from this mark who it is without the secret of this Nextcloud. */
	private function mark(string $id, string $who): string {
		return substr(hash_hmac('sha256', "$id|$who", $this->config->getSystemValueString('secret', 'ttcclub')), 0, 24);
	}

	private static function seen(array $d): array {
		return array_filter(explode(' ', (string)($d['seen'] ?? '')));
	}

	public function mine(string $who): array {
		$out = [];
		foreach ($this->kit->live('survey') as $r) {
			if (self::open($r['data'])) {
				$done = in_array($this->mark($r['uuid'], $who), self::seen($r['data']), true);
				$out[] = ['id' => $r['uuid'], 'title' => $r['data']['title'], 'info' => $r['data']['info'] ?? null, 'until' => $r['data']['until'] ?? null, 'anonymous' => !empty($r['data']['anonymous']), 'done' => $done, 'questions' => $done ? [] : self::questions($r['data'])];
			}
		}
		return $out;
	}

	/** @param array<string, mixed> $given by the id of the question: the number(s) of the chosen answer, a figure from 1 to 5, or a text */
	public function answer(string $id, array $given, string $who, string $name): void {
		$d = $this->kit->there('survey', $id, 'Deze enquête bestaat niet meer.')['data'];
		if (!self::open($d)) {
			throw new \InvalidArgumentException('Deze enquête is afgesloten.');
		}
		$out = [];
		foreach (self::questions($d) as $n => $q) {
			$v = $given[$q['id']] ?? null;
			$most = count($q['options']) - 1;
			$v = match ($q['kind']) {
				'one' => is_int($v) && $v >= 0 && $v <= $most ? $v : null,
				'many' => is_array($v) ? array_values(array_unique(array_filter($v, static fn (mixed $x) => is_int($x) && $x >= 0 && $x <= $most))) ?: null : null,
				'scale' => is_int($v) && $v >= 1 && $v <= 5 ? $v : null,
				default => is_string($v) ? Kit::text($v, 1500, 'je antwoord') : null,
			};
			if ($v === null && $q['needed']) {
				throw new \InvalidArgumentException('Beantwoord ook vraag ' . ($n + 1) . '.');
			}
			if ($v !== null) {
				$out[$q['id']] = $v;
			}
		}
		if ($out === []) {
			throw new \InvalidArgumentException('Beantwoord minstens één vraag.');
		}
		$mark = $this->mark($id, $who);
		$this->store->atomic(function () use ($id, $d, $out, $mark, $name): void {
			$ok = false;
			for ($try = 0; $try < 8 && !$ok; $try++) {
				$r = $this->store->record('survey', $id) ?? throw new \InvalidArgumentException('Deze enquête bestaat niet meer.');
				$seen = self::seen($r['data']);
				if (in_array($mark, $seen, true)) {
					throw new \InvalidArgumentException('Met dit e-mailadres is al geantwoord.');
				}
				$seen[] = $mark;
				sort($seen);
				$ok = $this->store->setRecord($r, ['data' => ['seen' => implode(' ', $seen)] + $r['data']]);
			}
			if (!$ok) {
				throw new \InvalidArgumentException('Iemand anders antwoordt nu ook. Probeer opnieuw.');
			}
			$hidden = !empty($d['anonymous']);
			$this->store->addRecord(['part' => 'survey_answer', 'uuid' => Kit::uuid(), 'data' => ['survey' => $id, 'name' => $hidden ? null : $name, 'answers' => json_encode($out, JSON_UNESCAPED_UNICODE)], 'times' => [], 'dirty' => 0,
				'changed_at' => $hidden ? strtotime(Books::today()) * 1000 : Store::now(), 'changed_by' => $hidden ? '' : $name]);
		});
	}

	/** Together, and with names the separate answers too. */
	public function results(string $id): array {
		$d = $this->kit->there('survey', $id, 'Deze enquête bestaat niet meer.')['data'];
		$all = $this->answers($id);
		$hidden = !empty($d['anonymous']);
		$count = count($all);
		usort($all, static fn (array $a, array $b) => $hidden ? $a['uuid'] <=> $b['uuid'] : $a['data']['name'] <=> $b['data']['name']);
		$out = ['count' => $count, 'few' => $hidden && $count < self::FEW, 'questions' => []];
		foreach ($out['few'] ? [] : self::questions($d) as $q) {
			$got = [];
			foreach ($all as $r) {
				$v = (json_decode($r['data']['answers'], true) ?: [])[$q['id']] ?? null;
				if ($v !== null) {
					$got[] = [$r['data']['name'] ?? null, $v];
				}
			}
			$options = $q['kind'] === 'scale' ? ['1', '2', '3', '4', '5'] : $q['options'];
			$of = static fn (int $n): array => array_values(array_filter($got, static fn (array $g) => $q['kind'] === 'scale' ? $g[1] === $n + 1 : in_array($n, (array)$g[1], true)));
			if ($hidden && $q['kind'] === 'text') {
				sort($got);
			}
			$out['questions'][] = ['text' => $q['text'], 'kind' => $q['kind'], 'count' => count($got), 'mean' => $q['kind'] === 'scale' && $got !== [] ? round(array_sum(array_column($got, 1)) / count($got), 1) : null,
				'options' => $q['kind'] === 'text' ? [] : array_map(static fn (string $o, int $n) => ['text' => $o, 'n' => count($of($n)), 'names' => $hidden ? [] : array_column($of($n), 0)], $options, array_keys($options)),
				'texts' => $q['kind'] !== 'text' ? [] : array_map(static fn (array $g) => ['name' => $g[0], 'text' => $g[1]], $got)];
		}
		return $out;
	}

	public function check(string $part, string $id, ?array $old, ?array $new): void {
		if ($part === 'survey' && $old !== null && $new !== null && ($old['anonymous'] ?? null) !== ($new['anonymous'] ?? null) && $this->answers($id) !== []) {
			throw new \InvalidArgumentException('Er zijn al antwoorden. Anoniem of niet ligt nu vast.');
		}
		if ($part === 'survey' && $new !== null && !empty($new['open']) && self::questions($new) === []) {
			throw new \InvalidArgumentException('Schrijf eerst de vragen. Zet de enquête daarna open.');
		}
	}
}
