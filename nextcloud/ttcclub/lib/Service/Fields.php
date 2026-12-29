<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

/** Values of a record, checked against the fields the app describes. */
class Fields {
	public static function title(array $fields, array $data): string {
		$first = $fields[0]['name'] ?? 'name';
		return (string)($data[$first] ?? '');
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
			if (!array_key_exists($name, $input)) {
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
