<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

use OCA\TtcClub\AppInfo\Application;
use OCP\IAppConfig;
use OCP\Security\ISecureRandom;

/** Someone who wants to become a member fills in a form without signing in, and can choose a training to try. */
class Join {
	/** A trial lesson can be chosen this far ahead. */
	private const AHEAD = 28;

	public function __construct(private Kit $kit, private Store $store, private IAppConfig $config, private ISecureRandom $random, private Entry $entry, private Files $files) {
	}

	/** @return array{open: bool, intro: string, thanks: string, token: string} */
	public function get(): array {
		$d = json_decode($this->config->getValueString(Application::ID, 'join'), true) ?: [];
		return ['open' => !empty($d['open']), 'intro' => (string)($d['intro'] ?? ''), 'thanks' => (string)($d['thanks'] ?? ''), 'token' => (string)($d['token'] ?? ''), 'club' => $this->config->getValueString(Application::ID, 'club')];
	}

	public function set(bool $open, string $intro, string $thanks): array {
		$d = ['open' => $open, 'intro' => Kit::text($intro, 2000, 'de uitleg') ?? '', 'thanks' => Kit::text($thanks, 2000, 'het bericht') ?? '', 'token' => $this->get()['token'] ?: $this->random->generate(20, ISecureRandom::CHAR_HUMAN_READABLE)];
		$this->config->setValueString(Application::ID, 'join', json_encode($d, JSON_UNESCAPED_UNICODE));
		return $d;
	}

	private function form(string $token): array {
		$d = $this->get();
		if (strlen($token) < 16 || !hash_equals($d['token'], $token) || !$this->kit->on('applicant')) {
			throw new \InvalidArgumentException('Dit formulier bestaat niet (meer).');
		}
		return $d;
	}

	/** Who comes to try, by training. @return array<string, list<array>> */
	private function coming(): array {
		$out = [];
		foreach ($this->kit->live('applicant') as $r) {
			if (!empty($r['data']['training']) && $r['data']['status'] !== 'no') {
				$out[$r['data']['training']][] = $r;
			}
		}
		return $out;
	}

	/** The trainings that take someone to try. No names. @return array<string, array> */
	private function trials(): array {
		$groups = array_filter($this->kit->byId('training_group'), static fn (array $r) => !empty($r['data']['active']) && ($r['data']['trial'] ?? 0) > 0);
		$last = (new \DateTimeImmutable(Books::today()))->modify('+' . self::AHEAD . ' days')->format('Y-m-d');
		$coming = $this->coming();
		$out = [];
		foreach ($groups === [] ? [] : $this->kit->live('training') as $r) {
			$t = $r['data'];
			$g = $groups[$t['group']]['data'] ?? null;
			$left = $g === null ? 0 : $g['trial'] - count($coming[$r['uuid']] ?? []);
			if ($left > 0 && $t['date'] > Books::today() && $t['date'] <= $last && empty($t['cancelled'])) {
				$out[$r['uuid']] = ['id' => $r['uuid'], 'group' => $g['name'], 'day' => $t['date'], 'start' => $t['start_time'], 'end' => $t['end_time'] ?? null, 'location' => $t['location'] ?? null, 'left' => $left];
			}
		}
		uasort($out, static fn (array $a, array $b) => [$a['day'], $a['start']] <=> [$b['day'], $b['start']]);
		return $out;
	}

	/** For the board: the trainings to choose from, and those that someone chose. @return list<array{string, string}> */
	public function lessons(): array {
		$groups = $this->kit->byId('training_group');
		$chosen = $this->coming();
		$last = (new \DateTimeImmutable(Books::today()))->modify('+' . self::AHEAD . ' days')->format('Y-m-d');
		$list = array_filter($this->kit->live('training'), static fn (array $r) => isset($chosen[$r['uuid']]) || $r['data']['date'] >= Books::today() && $r['data']['date'] <= $last && empty($r['data']['cancelled']));
		usort($list, static fn (array $a, array $b) => [$a['data']['date'], $a['data']['start_time']] <=> [$b['data']['date'], $b['data']['start_time']]);
		return array_map(static fn (array $r) => [$r['uuid'], Kit::day($r['data']['date']) . ' ' . $r['data']['start_time'] . ', ' . ($groups[$r['data']['group']]['data']['name'] ?? 'groep')], $list);
	}

	public function look(string $token): array {
		$d = $this->form($token);
		return ['open' => $d['open'], 'intro' => $d['intro'], 'sign' => $this->entry->get()['name'] !== '', 'trials' => $d['open'] ? array_values($this->trials()) : []];
	}

	/** What the federation asks of a new member. */
	private const MORE = ['sex', 'street', 'house_number', 'box', 'postcode', 'city', 'nationality', 'be_since', 'other_federation', 'other_ranking', 'parent2_email', 'g_sport'];
	private const SIGNS = 'signs';
	private const NEEDED = ['sex', 'street', 'house_number', 'postcode', 'city', 'nationality'];

	/** @param array<string, mixed> $v */
	private function more(array $v): array {
		$fields = array_map(static fn (array $f) => in_array($f['name'], self::NEEDED, true) ? ['required' => true] + $f : $f, $this->store->part('applicant')['fields']);
		return Fields::clean($fields, array_combine(self::MORE, array_map(static fn (string $k) => $k === 'g_sport' ? ($v[$k] ?? false) === true : (is_string($v[$k] ?? null) ? trim($v[$k]) : ''), self::MORE)));
	}

	/** Signing with a finger: kept until the application goes. @param array<string, mixed> $v self, parent: a picture (base64) @return array<string, mixed> */
	private function signs(string $id, array $v, bool $minor): array {
		$got = array_filter(['self' => $v['self'] ?? null, 'parent' => $minor ? $v['parent'] ?? null : null], static fn (mixed $x) => is_string($x) && $x !== '');
		if ($got === [] || $this->entry->get()['name'] === '') {
			return [];
		}
		if (!isset($got['self']) || ($minor && !isset($got['parent']))) {
			throw new \InvalidArgumentException($minor ? 'Laat het lid en de ouder allebei tekenen, of laat allebei leeg.' : 'Teken in het vak.');
		}
		foreach ($got as $who => $picture) {
			$this->files->put(self::SIGNS, "$id-$who", $picture, 500000, ['jpg']);
		}
		return ['signed_on' => Books::today(), 'signed_parent' => $minor];
	}

	/** For the form of the federation. @return array<string, ?string> */
	public function signed(string $id): array {
		$d = $this->kit->there('applicant', $id, 'Deze aanmelding is er niet meer.')['data'];
		$get = fn (string $who): ?string => base64_encode($this->files->get(self::SIGNS, "$id-$who.jpg")[0]);
		return empty($d['signed_on']) ? ['self' => null, 'parent' => null] : ['self' => $get('self'), 'parent' => empty($d['signed_parent']) ? null : $get('parent')];
	}

	/** The empty form, to read before signing. */
	public function paper(string $token): string {
		$this->form($token);
		return $this->entry->file();
	}

	private static function young(?string $birth): bool {
		return ($birth ?? '') > (new \DateTimeImmutable(Books::today()))->modify('-18 years')->format('Y-m-d');
	}

	/** The rest of the form, for who came to try first. Only the one with the link of the club gets here. @return array */
	private function later(string $token, string $id): array {
		$this->form($token);
		$r = preg_match('/^[0-9a-f-]{36}$/D', $id) ? $this->store->record('applicant', $id) : null;
		if ($r === null || $r['deleted_at'] !== null || in_array($r['data']['status'], ['member', 'no'], true)) {
			throw new \InvalidArgumentException('Deze link werkt niet meer. Vraag het aan de club.');
		}
		return $r;
	}

	/** Shows nothing of what was filled in, only the first name. */
	public function rest(string $token, string $id): array {
		$d = $this->later($token, $id)['data'];
		return ['first' => $d['first_name'], 'minor' => self::young($d['birth_date'] ?? null), 'sign' => $this->entry->get()['name'] !== '', 'signed' => !empty($d['signed_on']), 'done' => !array_filter(self::NEEDED, static fn (string $k) => empty($d[$k]))];
	}

	/** @param array<string, mixed> $v */
	public function complete(string $token, string $id, array $v): array {
		$name = $this->later($token, $id)['data'];
		$data = ($v['only'] ?? '') === 'sign' ? [] : $this->more($v);
		$data += $this->signs($id, $v, self::young($name['birth_date'] ?? null));
		if ($data === []) {
			throw new \InvalidArgumentException('Teken in het vak.');
		}
		$this->kit->write('applicant', $id, static fn (?array $now) => $now === null ? null : $data, $name['first_name'] . ' ' . $name['last_name']);
		$this->kit->ring(array_keys($this->kit->staff('applicant')), 'Gegevens aangevuld: ' . $name['first_name'] . ' ' . $name['last_name'], isset($data['signed_on']) ? 'Ingevuld en getekend voor de aansluiting.' : 'Alles voor de aansluiting is ingevuld.', 'applicant/' . $id, 'applicant-' . substr($id, 0, 8));
		return ['thanks' => $this->get()['thanks']];
	}

	/** @param array<string, mixed> $v key (made by the page, so that sending twice signs up once), the fields of the form, training */
	public function send(string $token, array $v): array {
		$d = $this->form($token);
		if (!$d['open']) {
			throw new \InvalidArgumentException('Aanmelden kan nu niet. Neem contact op met de club.');
		}
		$get = static fn (string $k): string => is_string($v[$k] ?? null) ? trim($v[$k]) : '';
		$thanks = ['thanks' => $d['thanks']];
		if ($get('website') !== '') { // a field that people do not see: filled in by a program
			return $thanks;
		}
		$id = $get('key');
		if (!preg_match('/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/D', $id)) {
			throw new \InvalidArgumentException('Ongeldige vraag.');
		}
		if ($this->store->record('applicant', $id) !== null) {
			return $thanks;
		}
		if (($v['agree'] ?? false) !== true) {
			throw new \InvalidArgumentException('Vink aan dat de club je gegevens mag gebruiken.');
		}
		$fields = array_map(static fn (array $f) => in_array($f['name'], ['birth_date', 'email'], true) ? ['required' => true] + $f : $f, $this->store->part('applicant')['fields']);
		$names = ['first_name', 'last_name', 'birth_date', 'email', 'phone', 'parent_first', 'parent_last', 'wish'];
		$data = Fields::clean($fields, array_combine($names, array_map($get, $names)));
		if ($data['birth_date'] > Books::today() || $data['birth_date'] < '1900-01-01') {
			throw new \InvalidArgumentException('Deze geboortedatum klopt niet.');
		}
		if (self::young($data['birth_date'])) {
			if ($data['parent_first'] === null || $data['parent_last'] === null || $data['phone'] === null) {
				throw new \InvalidArgumentException('Wie jonger is dan 18, meldt zich aan met een ouder of voogd. Vul de naam en het telefoonnummer van die ouder in.');
			}
		} else {
			$data['parent_first'] = $data['parent_last'] = null;
		}
		if (count(array_filter($this->kit->live('applicant'), static fn (array $r) => $r['data']['status'] === 'new')) >= 300) {
			throw new \InvalidArgumentException('Er zijn nu te veel aanmeldingen. Neem contact op met de club.');
		}
		$training = $get('training');
		if ($training === '') { // who comes to try first, fills in the rest later
			$data += $this->more($v);
			$data += $this->signs($id, $v, self::young($data['birth_date']));
		}
		$trial = null;
		$add = function () use ($id, $data, $training): void {
			$this->kit->write('applicant', $id, static fn (?array $now) => $now === null ? $data + ['since' => Books::today(), 'training' => $training ?: null, 'status' => $training === '' ? 'new' : 'trial'] : null, $data['first_name'] . ' ' . $data['last_name']);
		};
		if ($training === '') {
			$add();
		} else {
			$this->kit->turn('training', $training, 'Deze training is er niet meer.', function () use ($training, $add, &$trial): void {
				$trial = $this->trials()[$training] ?? throw new \InvalidArgumentException('Voor deze training is er geen plaats meer. Kies een andere.');
				$add();
			});
		}
		$this->kit->ring(array_keys($this->kit->staff('applicant')), 'Nieuwe aanmelding: ' . $data['first_name'] . ' ' . $data['last_name'], $trial === null ? 'Wil lid worden.' : 'Komt proberen op ' . Kit::day($trial['day']) . ' bij ' . $trial['group'] . '.', 'applicant/' . $id, 'applicant-' . substr($id, 0, 8));
		return $thanks + ['trial' => $trial === null ? null : array_diff_key($trial, ['left' => 1])];
	}

	/** For the trainers: who comes to try. Only what they need at the training. @return array<string, list<array>> */
	public function trainers(): array {
		return array_map(static fn (array $list) => array_map(static fn (array $r) => ['id' => $r['uuid'], 'name' => $r['data']['first_name'] . ' ' . $r['data']['last_name'], 'birth' => $r['data']['birth_date'] ?? null, 'came' => $r['data']['came'] ?? null], $list), $this->coming());
	}

	public function came(string $id, ?bool $came, string $who): void {
		$this->kit->there('applicant', $id, 'Deze aanmelding is er niet meer.');
		$this->kit->write('applicant', $id, static fn (?array $now) => $now === null || empty($now['training']) ? null : ['came' => $came === null ? null : ($came ? 'yes' : 'no')], $who);
	}

	/** After the board made the member. */
	public function member(string $id, string $player, string $who): void {
		$this->kit->there('applicant', $id, 'Deze aanmelding is er niet meer.');
		$this->kit->there('player', $player, 'Dit lid bestaat niet.');
		$this->kit->write('applicant', $id, static fn () => ['member' => $player, 'status' => 'member'], $who);
	}

	/** Who did not become a member goes after a year; who did, after three months, for then all is on the card. The waiting list stays. */
	public function purge(): void {
		foreach ($this->store->part('applicant') === null ? [] : $this->store->records('applicant') as $r) {
			$status = $r['data']['status'] ?? 'new';
			$days = $status === 'member' ? 91 : 365;
			if ($status !== 'wait' && $r['changed_at'] < Store::now() - $days * 86400000) {
				$this->store->forget($r);
			}
		}
		$keep = [];
		foreach ($this->store->part('applicant') === null ? [] : $this->store->records('applicant') as $r) {
			array_push($keep, $r['uuid'] . '-self.jpg', $r['uuid'] . '-parent.jpg');
		}
		$this->files->clean(self::SIGNS, $keep);
	}
}
