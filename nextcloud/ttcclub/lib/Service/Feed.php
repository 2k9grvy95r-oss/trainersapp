<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

/** The agenda of a member or parent for the calendar of their phone (iCalendar). It holds what their own page shows, and no more. */
class Feed {
	private const DAYS = 200;

	public function __construct(private Door $door, private Mine $mine, private Camps $camps) {
	}

	public function make(string $token, string $club): ?string {
		$who = $this->door->whose($token);
		$people = $who === null ? [] : $this->door->people($who);
		if ($people === []) {
			return null;
		}
		$me = $this->mine->get($people, $who, self::DAYS);
		$one = count($people) === 1;
		$first = array_column($me['people'], 'first', 'id');
		$names = static fn (array $ids): string => $one || $ids === [] ? '' : ' (' . implode(', ', array_map(static fn (string $id) => $first[$id] ?? '', $ids)) . ')';
		$out = [];
		foreach ($me['trainings'] as $t) {
			$go = array_values(array_filter($t['mine'], static fn (array $x) => isset($t['free']) ? $x['reply'] === 'yes' : $x['reply'] !== 'no'));
			if ($go !== []) {
				$out[] = $this->event('t' . $t['id'], $t['day'], $t['start'], $t['end'], 90, (isset($t['free']) ? $t['group'] : "Training {$t['group']}") . $names(array_column($go, 'player')), $t['location'], $t['plan'] ?? null, $t['cancelled'] ? 'CANCELLED' : 'CONFIRMED');
			}
		}
		$seen = [];
		foreach ($me['competition']['teams'] ?? [] as $team) {
			foreach ($team['matches'] as $m) {
				$go = array_values(array_filter($m['mine'], static fn (array $x) => $m['known'] ? $x['picked'] && $x['answer'] !== 'no' : $x['reply'] !== 'no'));
				if ($go !== [] && !isset($seen[$m['id']])) {
					$seen[$m['id']] = true;
					$out[] = $this->event('m' . $m['id'], $m['day'], $m['time'], null, 210, "{$m['home_team']} - {$m['away_team']}" . $names(array_column($go, 'player')), $m['venue'], $m['known'] ? $m['note'] : trim("De ploeg is nog niet bekend.\n" . ($m['note'] ?? '')), $m['known'] ? 'CONFIRMED' : 'TENTATIVE');
				}
			}
		}
		foreach ($me['agenda'] as $a) {
			$in = array_values(array_filter($a['signup']['mine'] ?? [], static fn (array $x) => $x['people'] > 0));
			if ($a['signup'] === null || $in !== []) {
				// What comes back every week is given day by day, so it keeps its hour when the clock changes.
				$day = new \DateTimeImmutable($a['day']);
				$last = $a['weeks'] ? min($a['last'] ?? '9999', $day->modify('+' . self::DAYS . ' days')->format('Y-m-d')) : $a['day'];
				do {
					$on = $day->format('Y-m-d');
					$out[] = $this->event('a' . $a['id'] . ($a['weeks'] ? "-$on" : ''), $on, $a['start'], $a['end'], 120, $a['title'] . $names(array_column($in, 'player')), $a['location'], $a['details'], 'CONFIRMED', $a['until']);
					$day = $day->modify('+' . 7 * max(1, (int)$a['weeks']) . ' days');
				} while ($day->format('Y-m-d') <= $last);
			}
		}
		foreach ($me['help'] as $e) {
			foreach ($e['rows'] as $r) {
				if ($r['mine'] !== []) {
					$out[] = $this->event('h' . $r['id'], $r['day'], $r['start'], $r['end'], 120, "{$e['title']}: {$r['task']}" . $names($r['mine']), null, $e['details'], 'CONFIRMED');
				}
			}
		}
		foreach ($this->camps->mine(array_keys($first)) as $c) {
			$in = array_values(array_filter($c['mine'], static fn (array $x) => $x['status'] === 'in'));
			if ($in !== []) {
				$out[] = $this->event('c' . $c['id'], $c['from_on'], null, null, 0, $c['name'] . $names(array_column($in, 'player')), $c['location'] ?? null, trim(implode(' tot ', array_filter([$c['start_time'] ?? null, $c['end_time'] ?? null])) . "\n" . ($c['info'] ?? '')), 'CONFIRMED', $c['until_on']);
			}
		}
		$lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//TTC Club//NL', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:' . self::text($club), 'REFRESH-INTERVAL;VALUE=DURATION:PT4H', 'X-PUBLISHED-TTL:PT4H', ...array_merge(...$out ?: [[]]), 'END:VCALENDAR'];
		return implode('', array_map(static fn (string $l) => self::fold($l) . "\r\n", $lines));
	}

	private static function text(string $t): string {
		return str_replace(["\\", ';', ',', "\r", "\n"], ['\\\\', '\\;', '\\,', '', '\\n'], $t);
	}

	/** No line is longer than 75 bytes, and no letter is cut in two. */
	private static function fold(string $l): string {
		$out = '';
		while (strlen($l) > 73) {
			$part = mb_strcut($l, 0, 73, 'UTF-8');
			$out .= $part . "\r\n ";
			$l = substr($l, strlen($part));
		}
		return $out . $l;
	}

	/** @return list<string> */
	private function event(string $id, string $day, ?string $start, ?string $end, int $minutes, string $title, ?string $place, ?string $text, string $status, ?string $until = null): array {
		$zone = new \DateTimeZone('Europe/Brussels');
		$utc = static fn (\DateTimeImmutable $d): string => $d->setTimezone(new \DateTimeZone('UTC'))->format('Ymd\THis\Z');
		$out = ['BEGIN:VEVENT', "UID:$id@ttcclub", 'DTSTAMP:' . gmdate('Ymd\THis\Z')];
		if ($start === null || ($until !== null && $until > $day)) {
			$out[] = 'DTSTART;VALUE=DATE:' . str_replace('-', '', $day);
			$out[] = 'DTEND;VALUE=DATE:' . (new \DateTimeImmutable(max($until ?? $day, $day)))->modify('+1 day')->format('Ymd');
			$text = trim(implode(' tot ', array_filter([$start, $end])) . "\n" . ($text ?? ''));
		} else {
			$a = new \DateTimeImmutable("$day $start", $zone);
			$b = $end === null ? $a->modify("+$minutes minutes") : new \DateTimeImmutable("$day $end", $zone);
			$b = $b <= $a ? $b->modify('+1 day') : $b;
			$out[] = 'DTSTART:' . $utc($a);
			$out[] = 'DTEND:' . $utc($b);
		}
		$out[] = 'SUMMARY:' . self::text($title);
		foreach (['LOCATION' => $place, 'DESCRIPTION' => $text] as $k => $v) {
			if ($v !== null && $v !== '') {
				$out[] = "$k:" . self::text($v);
			}
		}
		return [...$out, "STATUS:$status", 'END:VEVENT'];
	}
}
