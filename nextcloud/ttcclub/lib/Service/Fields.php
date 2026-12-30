<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

/** Values of a record, checked against the fields the app describes. */
class Fields {
	/** The first field that is no link to another record. */
	public static function title(array $fields, array $data): string {
		foreach ($fields as $f) {
			if ($f['type'] !== 'ref') {
				$v = $data[$f['name']] ?? '';
				return (string)($f['type'] === 'choice' ? (array_column($f['options'] ?? [], 1, 0)[$v] ?? $v) : $v);
			}
		}
		return '';
	}

	/** @return array<string, string> field => part: the records this one cannot do without */
	public static function owners(array $part): array {
		$out = [];
		foreach ($part['parent'] === null && empty($part['rules']['strict']) ? [] : $part['fields'] as $f) {
			if ($f['type'] === 'ref' && !empty($f['required'])) {
				$out[$f['name']] = $f['part'];
			}
		}
		return $out;
	}

	/** @return array<string, string> field => part: a record this one points to stays while this one is there */
	public static function holds(array $part): array {
		return array_column(array_filter($part['fields'], static fn (array $f) => $f['type'] === 'ref' && !empty($f['holds'])), 'part', 'name');
	}

	/** @throws \InvalidArgumentException when a value changes that has to stay as it is */
	public static function locked(array $fields, array $before, array $changes): void {
		foreach ($fields as $f) {
			if (isset($changes[$f['name']]) && !empty($f['once'])) {
				throw new \InvalidArgumentException($f['label'] . ' ligt vast. Wis dit en maak het opnieuw.');
			}
			if (isset($changes[$f['name']]) && !empty($before[$f['unless'] ?? ''])) {
				throw new \InvalidArgumentException($f['label'] . ' is automatisch ingevuld en ligt vast.');
			}
		}
	}

	/** @throws \InvalidArgumentException when two fields do not fit together */
	public static function compare(array $fields, array $data): void {
		$labels = array_column($fields, 'label', 'name');
		foreach ($fields as $f) {
			$v = $data[$f['name']] ?? null;
			$after = $data[$f['after'] ?? ''] ?? null;
			if ($v !== null && $after !== null && $v < $after) {
				throw new \InvalidArgumentException($f['label'] . ' mag niet vroeger zijn dan ' . $labels[$f['after']] . '.');
			}
			if ($v !== null && $v === ($data[$f['differs'] ?? ''] ?? null)) {
				throw new \InvalidArgumentException($f['label'] . ' mag niet gelijk zijn aan ' . $labels[$f['differs']] . '.');
			}
		}
	}

	/** The id of a record of a part with key fields: the same on both sides. */
	public static function keyId(array $keys, array $data): string {
		$h = md5(implode('|', array_map(static fn (string $k) => (string)($data[$k] ?? ''), $keys)));
		return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split($h, 4));
	}

	/** Only the fields in use, all of them present. */
	public static function pick(array $fields, array $data): array {
		$out = [];
		foreach ($fields as $f) {
			$out[$f['name']] = $data[$f['name']] ?? null;
		}
		return $out;
	}

	/**
	 * Input of a form: name => value. Unknown names are left out.
	 * @throws \InvalidArgumentException with a text for the user
	 */
	public static function clean(array $fields, array $input): array {
		$out = [];
		foreach ($fields as $f) {
			$name = $f['name'];
			if (!array_key_exists($name, $input) || !empty($f['readonly'])) {
				continue;
			}
			$v = $input[$name];
			$v = is_string($v) ? trim($v) : $v;
			$label = $f['label'] ?? $name;
			if ($v === null || $v === '') {
				if (!empty($f['required'])) {
					throw new \InvalidArgumentException("Vul $label in.");
				}
				$out[$name] = null;
				continue;
			}
			switch ($f['type']) {
				case 'int':
				case 'money':
					if (!is_int($v) && !(is_string($v) && preg_match('/^-?\d{1,12}$/', $v))) {
						throw new \InvalidArgumentException("$label is geen geldig getal.");
					}
					$v = (int)$v;
					if ($v < ($f['min'] ?? PHP_INT_MIN) || $v > ($f['max'] ?? PHP_INT_MAX)) {
						throw new \InvalidArgumentException("$label is te klein of te groot.");
					}
					break;
				case 'date':
					$d = is_string($v) ? \DateTimeImmutable::createFromFormat('!Y-m-d', $v) : false;
					if ($d === false || $d->format('Y-m-d') !== $v) {
						throw new \InvalidArgumentException("$label is geen geldige datum.");
					}
					break;
				case 'time':
					if (!is_string($v) || !preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $v)) {
						throw new \InvalidArgumentException("$label is geen geldig uur.");
					}
					break;
				case 'bool':
					if (!is_bool($v)) {
						throw new \InvalidArgumentException("$label is ongeldig.");
					}
					break;
				case 'ref':
					if (!is_string($v) || !preg_match('/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/', $v)) {
						throw new \InvalidArgumentException("$label is ongeldig.");
					}
					break;
				case 'choice':
					if (!in_array($v, array_column($f['options'] ?? [], 0), true)) {
						throw new \InvalidArgumentException("Kies een geldige waarde voor $label.");
					}
					break;
				default:
					if (!is_string($v)) {
						throw new \InvalidArgumentException("$label is ongeldig.");
					}
					if (mb_strlen($v) > ($f['max'] ?? 5000)) {
						throw new \InvalidArgumentException("$label is te lang.");
					}
					if (($f['format'] ?? '') === 'url' && !preg_match('~^https?://\S+$~', $v)) {
						throw new \InvalidArgumentException("$label moet met https:// beginnen.");
					}
					if (($f['format'] ?? '') === 'tel' && !preg_match('~^[0-9+(][0-9 ()./+-]{4,}$~', $v)) {
						throw new \InvalidArgumentException("$label is geen geldig nummer.");
					}
					if (($f['format'] ?? '') === 'email' && !filter_var($v, FILTER_VALIDATE_EMAIL)) {
						throw new \InvalidArgumentException("$label is geen geldig e-mailadres.");
					}
			}
			$out[$name] = $v;
		}
		return $out;
	}

	/** @return array<string, array{0: mixed, 1: mixed}> field => [before, after] */
	public static function changes(array $fields, ?array $before, array $after): array {
		$out = [];
		foreach ($fields as $f) {
			$a = $before[$f['name']] ?? null;
			$b = $after[$f['name']] ?? null;
			if ($a !== $b) {
				$out[$f['name']] = [$a, $b];
			}
		}
		return $out;
	}
}
