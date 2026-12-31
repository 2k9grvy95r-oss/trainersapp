<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

use OCA\TtcClub\AppInfo\Application;
use OCP\IAppConfig;

/** The form of the federation for a new member. The club puts in the pdf of this season and says what goes where; the browser fills it in. */
class Entry {
	private const FOLDER = 'entry';
	private const OWN = 'own-signs';
	/** Who signs for the club: an account in this Nextcloud, with the signature that only they can put there. */
	private const ROLES = ['chair' => 'voorzitter', 'secretary' => 'secretaris'];
	private const TEXTS = ['season' => 'Seizoen', 'club' => 'Naam van de club', 'number' => 'Clubnummer', 'chair' => 'Voorzitter', 'secretary' => 'Secretaris'];

	public function __construct(private IAppConfig $config, private Files $files, private Kit $kit) {
	}

	/** map: name of a field in the pdf => what goes in, "" for nothing, "=…" for a fixed text. @return array<string, mixed> */
	public function get(): array {
		$d = json_decode($this->config->getValueString(Application::ID, 'entry'), true) ?: [];
		$out = array_combine(array_keys(self::TEXTS), array_map(static fn (string $k) => (string)($d[$k] ?? ''), array_keys(self::TEXTS)));
		$out['number'] = $out['number'] ?: $this->config->getValueString(Application::ID, 'vttl_club');
		$out['club'] = $out['club'] ?: $this->config->getValueString(Application::ID, 'club');
		return $out + ['chair_id' => (string)($d['chair_id'] ?? ''), 'secretary_id' => (string)($d['secretary_id'] ?? ''), 'name' => (string)($d['name'] ?? ''), 'map' => (object)($d['map'] ?? [])];
	}

	/** @param array<string, mixed> $v the texts, map, and with a new document: pdf (base64) and name */
	public function set(array $v): array {
		$d = $this->get();
		$d['map'] = (array)$d['map'];
		foreach (self::TEXTS as $k => $label) {
			if (is_string($v[$k] ?? null)) {
				$d[$k] = Kit::text($v[$k], 120, lcfirst($label)) ?? '';
			}
		}
		if (is_array($v['map'] ?? null)) {
			$map = [];
			foreach (array_slice($v['map'], 0, 500, true) as $field => $what) {
				if (is_string($what) && mb_strlen($what) <= 200 && mb_strlen((string)$field) <= 500) {
					$map[(string)$field] = $what;
				}
			}
			$d['map'] = $map;
		}
		if (is_string($v['pdf'] ?? null)) {
			$this->files->put(self::FOLDER, 'form', $v['pdf'], 5000000, ['pdf']);
			$d['name'] = Kit::text(is_string($v['name'] ?? null) ? $v['name'] : '', 200, 'de naam van het bestand') ?? 'formulier.pdf';
		}
		foreach (self::ROLES as $k => $role) {
			$uid = $v[$k . '_id'] ?? null;
			if (is_string($uid) && $uid !== $d[$k . '_id']) {
				if ($uid !== '' && !isset($this->staff()[$uid])) {
					throw new \InvalidArgumentException("Kies als $role iemand die Club gebruikt.");
				}
				$d[$k . '_id'] = $uid;
				if ($uid !== '' && $this->own($uid) === null) {
					$this->kit->ring([$uid], 'Zet je handtekening in Club', "Je bent gekozen als $role op het aansluitingsformulier voor nieuwe leden. Teken één keer, dan hoeft het niet meer op papier.", 'handtekening', "sign-$k");
				}
			}
		}
		$d['map'] = (object)$d['map'];
		$this->config->setValueString(Application::ID, 'entry', json_encode($d, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR));
		return $this->get();
	}

	public function file(): string {
		if ($this->get()['name'] === '') {
			throw new \InvalidArgumentException('Er is nog geen formulier opgeladen.');
		}
		return $this->files->get(self::FOLDER, 'form.pdf')[0];
	}

	/** @return array<string, string> uid => name */
	private function staff(): array {
		return $this->kit->staff('player', false) + $this->kit->staff('board_meeting', false);
	}

	/** For the page of the form: who can be chosen, and whether they signed. @return list<array{0: string, 1: string, 2: bool}> */
	public function signers(): array {
		return array_map(fn (string|int $uid, string $name) => [(string)$uid, $name, $this->own((string)$uid) !== null], array_keys($this->staff()), $this->staff());
	}

	/** Someone's own signature (base64), or null. */
	public function own(string $uid): ?string {
		try {
			return base64_encode($this->files->get(self::OWN, hash('sha256', $uid) . '.jpg')[0]);
		} catch (\InvalidArgumentException) {
			return null;
		}
	}

	/** Only for who asks it for themselves; "" takes it away. */
	public function sign(string $uid, string $picture): void {
		$name = hash('sha256', $uid);
		$picture === '' ? $this->files->drop(self::OWN, "$name.jpg") : $this->files->put(self::OWN, $name, $picture, 1000000, ['jpg']);
	}

	/** The document with the signatures of the club, as text for the browser. @return array<string, ?string> */
	public function all(): array {
		$d = $this->get();
		$staff = $this->staff();
		$sign = fn (string $k): ?string => isset($staff[$d[$k . '_id']]) ? $this->own($d[$k . '_id']) : null;
		return ['pdf' => base64_encode($this->file()), 'chair' => $sign('chair'), 'secretary' => $sign('secretary')];
	}
}
