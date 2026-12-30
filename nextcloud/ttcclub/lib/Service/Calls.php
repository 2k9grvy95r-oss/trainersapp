<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

/** Asking members to help at an event, and asking who works in Nextcloud to a meeting. */
class Calls {
	public function __construct(private Kit $kit, private Store $store, private Door $door, private Notes $notes) {
	}

	/** Who can be asked: name of the group => members. */
	private function groups(string $event): array {
		$all = $cards = [];
		foreach ($this->door->members() as $m) {
			$all[] = $m['r']['uuid'];
			if (!empty($m['card']['data']['volunteer'])) {
				$cards[] = $m['r']['uuid'];
			}
		}
		$before = array_filter(array_map(static fn (array $r) => $r['data']['player'] ?? null, $this->kit->live('volunteer_signup')));
		$out = ['all' => ['Alle leden', $all], 'volunteer' => ['Vrijwilligers (op de ledenkaart)', $cards], 'before' => ['Wie al eens hielp', array_values(array_intersect($all, $before))]];
		foreach ([['training_group', 'training_member', 'group', 'g:', 'Groep '], ['ic_team', 'ic_member', 'team', 't:', 'Ploeg ']] as [$part, $member, $field, $key, $label]) {
			$season = $part === 'ic_team' ? max(['', ...array_map(static fn (array $r) => $r['data']['season'], $this->kit->live('ic_team'))]) : null;
			foreach ($this->kit->live($part) as $g) {
				if ($season === null ? !empty($g['data']['active']) : $g['data']['season'] === $season) {
					$out[$key . $g['uuid']] = [$label . $g['data']['name'], array_values(array_intersect($all, array_map(static fn (array $r) => $r['data']['player'], array_filter($this->kit->live($member), static fn (array $r) => $r['data'][$field] === $g['uuid']))))];
				}
			}
		}
		$busy = [];
		foreach (['volunteer_signup', 'help_reply'] as $part) {
			foreach ($this->kit->live($part) as $r) {
				if ($r['data']['event'] === $event) {
					$busy[] = $r['data']['player'] ?? '';
				}
			}
		}
		return array_filter(array_map(static fn (array $g) => [$g[0], array_values(array_diff($g[1], $busy))], $out), static fn (array $g) => $g[1] !== []);
	}

	private function event(string $event): array {
		$e = $this->kit->there('volunteer_event', $event, 'Dit evenement bestaat niet meer.');
		if (!empty($e['data']['template']) || ($e['data']['ends_on'] ?? $e['data']['starts_on']) < Books::today()) {
			throw new \InvalidArgumentException('Dit evenement is voorbij of is een sjabloon.');
		}
		return $e;
	}

	/** @return array what the board chooses from; $mails: whether this user may see addresses */
	public function choices(string $event, bool $mails): array {
		$e = $this->event($event);
		$ways = [];
		foreach ($this->door->members() as $m) {
			$ways[$m['r']['uuid']] = [Door::ways($m, Mine::minor($m)), ($m['card']['data']['consent_email'] ?? null) === 'no' ? [] : (Mine::minor($m) && $m['family'] !== [] ? $m['family'] : $m['own'])];
		}
		$on = array_flip($this->notes->reach());
		$out = [];
		foreach ($this->groups($event) as $k => [$label, $ids]) {
			$out[] = ['id' => $k, 'label' => $label, 'people' => count($ids), 'phones' => count(array_filter($ids, static fn (string $id) => array_filter($ways[$id][0], static fn (string $w) => isset($on[$w])) !== [])),
				'mails' => $mails ? array_values(array_unique(array_merge([], ...array_map(static fn (string $id) => $ways[$id][1], $ids)))) : null];
		}
		return ['title' => $e['data']['title'], 'day' => $e['data']['starts_on'], 'open' => $this->door->open(), 'groups' => $out];
	}

	public function send(string $event, string $to, string $text, string $by): int {
		$e = $this->event($event);
		$text = Kit::text($text, 500, 'een bericht', true);
		[$label, $ids] = $this->groups($event)[$to] ?? throw new \InvalidArgumentException('Kies aan wie je dit vraagt.');
		foreach ($this->kit->live('help_call') as $c) {
			if ($c['data']['event'] === $event && $c['data']['text'] === $text && $c['data']['to'] === $label && $c['changed_at'] > Store::now() - 60000) {
				throw new \InvalidArgumentException('Deze oproep is net al verstuurd.');
			}
		}
		$data = ['event' => $event, 'day' => Books::today(), 'text' => $text, 'to' => mb_substr($label, 0, 120), 'people' => count($ids)];
		$this->kit->write('help_call', Kit::uuid(), static fn () => $data, $by);
		$this->kit->tell($ids, 'Helpers gezocht: ' . $e['data']['title'], $text, 'help=' . $event, "help-$event");
		return count($ids);
	}

	/** The last call of an event, and what these members answered. */
	public function mine(array $players): array {
		$out = [];
		foreach ($this->kit->live('help_call') as $c) {
			if (($out[$c['data']['event']]['at'] ?? 0) < $c['changed_at']) {
				$out[$c['data']['event']] = ['text' => $c['data']['text'], 'at' => $c['changed_at'], 'mine' => []];
			}
		}
		foreach ($this->kit->live('help_reply') as $r) {
			if (isset($out[$r['data']['event']]) && in_array($r['data']['player'], $players, true)) {
				$out[$r['data']['event']]['mine'][$r['data']['player']] = ['reply' => $r['data']['reply'], 'note' => $r['data']['note'] ?? null];
			}
		}
		return $out;
	}

	public function reply(string $event, array $m, string $reply, string $note, string $who): void {
		$e = $this->event($event);
		if (!isset($this->mine([])[$event]) || !in_array($reply, ['yes', 'no'], true)) {
			throw new \InvalidArgumentException('Hiervoor zoekt de club nu geen helpers.');
		}
		$player = $m['r']['uuid'];
		$name = $m['r']['data']['first_name'] . ' ' . $m['r']['data']['last_name'];
		$note = Kit::text($note, 300, 'het bericht');
		$this->kit->write('help_reply', Fields::keyId(['event', 'player'], ['event' => $event, 'player' => $player]), static fn () => ['event' => $event, 'player' => $player, 'name' => $name, 'reply' => $reply, 'note' => $note], $who);
		if ($reply === 'yes') {
			$this->kit->ring(array_keys($this->kit->staff('volunteer_event')), $name . ' wil helpen', $e['data']['title'] . ($note === null ? '' : ": $note"), 'volunteer_event/' . $event, 'help-' . substr($event, 0, 8) . '-' . substr($player, 0, 8));
		}
	}

	// --- meetings ------------------------------------------------------------------------------
	/** @return array<string, string> who can see the meetings: account => name */
	public function guests(): array {
		return $this->kit->staff('board_meeting', false);
	}

	/** @param list<string> $uids */
	public function invite(string $meeting, array $uids, string $by): int {
		$m = $this->kit->there('board_meeting', $meeting, 'Deze vergadering bestaat niet meer.')['data'];
		if ($m['meeting_date'] < Books::today()) {
			throw new \InvalidArgumentException('Deze vergadering is voorbij.');
		}
		$who = array_intersect_key($this->guests(), array_flip(array_filter($uids, 'is_string')));
		if ($who === []) {
			throw new \InvalidArgumentException('Kies minstens één persoon.');
		}
		foreach ($who as $uid => $name) {
			$uid = (string)$uid;
			$this->kit->write('meeting_invite', Fields::keyId(['meeting', 'uid'], ['meeting' => $meeting, 'uid' => $uid]), static fn (?array $now) => $now === null ? ['meeting' => $meeting, 'uid' => $uid, 'name' => $name] : null, $by);
			$this->kit->ring([$uid], 'Uitnodiging: ' . $m['title'], ucfirst(Kit::day($m['meeting_date'])) . (empty($m['start_time']) ? '' : ' om ' . $m['start_time']) . (empty($m['location']) ? '' : ', ' . $m['location']) . '. Laat weten of je komt.', 'board_meeting/' . $meeting, 'meeting-' . $meeting);
		}
		return count($who);
	}

	public function coming(string $meeting, string $uid, string $reply, string $note): void {
		$m = $this->kit->there('board_meeting', $meeting, 'Deze vergadering bestaat niet meer.')['data'];
		if (!in_array($reply, ['yes', 'maybe', 'no'], true) || $m['meeting_date'] < Books::today()) {
			throw new \InvalidArgumentException('Antwoorden kan niet meer.');
		}
		$note = Kit::text($note, 300, 'het bericht');
		$this->kit->write('meeting_invite', Fields::keyId(['meeting', 'uid'], ['meeting' => $meeting, 'uid' => $uid]), static fn (?array $now) => $now === null ? throw new \InvalidArgumentException('Je bent niet uitgenodigd.') : ['reply' => $reply, 'note' => $note], $this->guests()[$uid] ?? '');
		$this->notes->read($uid, 'meeting-' . $meeting);
	}
}
