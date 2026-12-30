<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

use OCA\TtcClub\AppInfo\Application;
use OCP\IAppConfig;

/** The certificate of a paid membership fee, for the health fund: filled in and signed once by the board, then made for each member. */
class Attest {
	private const FOLDER = 'attest';
	private const TEXTS = ['club' => ['Naam van de club', 120], 'number' => ['Clubnummer', 30], 'federation' => ['Federatie', 120], 'signer' => ['Naam van wie tekent', 120], 'role' => ['Functie', 80], 'place' => ['Plaats', 80]];

	public function __construct(private Kit $kit, private Files $files, private IAppConfig $config) {
	}

	public function get(): array {
		$d = json_decode($this->config->getValueString(Application::ID, 'attest'), true) ?: [];
		return array_combine(array_keys(self::TEXTS), array_map(static fn (string $k) => (string)($d[$k] ?? ''), array_keys(self::TEXTS))) + ['signature' => !empty($d['signature']), 'stamp' => !empty($d['stamp'])];
	}

	public function ready(): bool {
		$d = $this->get();
		return $this->kit->on('member_fee') && $d['club'] !== '' && $d['signer'] !== '' && $d['signature'];
	}

	/** @param array<string, mixed> $v the texts; signature and stamp: a picture (base64), "" takes it away, nothing leaves it */
	public function set(array $v): void {
		$d = $this->get();
		foreach (self::TEXTS as $k => [$label, $max]) {
			if (is_string($v[$k] ?? null)) {
				$d[$k] = Kit::text($v[$k], $max, lcfirst($label)) ?? '';
			}
		}
		foreach (['signature', 'stamp'] as $k) {
			if (is_string($v[$k] ?? null)) {
				$v[$k] === '' ? $this->files->drop(self::FOLDER, "$k.jpg") : $this->files->put(self::FOLDER, $k, $v[$k], 1000000, ['jpg']);
				$d[$k] = $v[$k] !== '';
			}
		}
		$this->config->setValueString(Application::ID, 'attest', json_encode($d, JSON_UNESCAPED_UNICODE));
	}

	/** @return array{0: string, 1: string} the pdf, and its name */
	public function make(string $fee): array {
		$f = $this->kit->there('member_fee', $fee, 'Dit lidgeld bestaat niet meer.')['data'];
		if ($f['state'] === 'open' || empty($f['paid_on'])) {
			throw new \InvalidArgumentException('Een attest kan pas als het lidgeld betaald is.');
		}
		if (!$this->ready()) {
			throw new \InvalidArgumentException('Het attest is nog niet ingesteld. Vraag het aan het bestuur.');
		}
		$m = $this->kit->there('player', $f['player'], 'Dit lid bestaat niet meer.')['data'];
		$plan = $this->kit->byId('fee_plan')[$f['plan']]['data'] ?? [];
		$d = $this->get();
		$name = $m['first_name'] . ' ' . $m['last_name'];
		$day = static fn (?string $x): string => empty($x) ? '' : (int)substr($x, 8) . ' ' . explode(' ', Kit::day($x))[2] . ' ' . substr($x, 0, 4);
		$p = new Pdf();
		$p->bar(0, 0, 595, 14, '0.03 0.08 0.18');
		$p->bar(0, 14, 595, 4, '1 0.88 0.11');
		$p->write(60, 78, $d['club'], 13, true, '0.04 0.31 0.77');
		$p->write(60, 116, 'Attest van lidmaatschap van een sportclub', 19, true);
		$y = $p->block(60, 152, "{$d['club']} verklaart dat onderstaand lid aangesloten is bij de club en het lidgeld betaald heeft.", 88);
		$y += 14;
		foreach (['Lid' => $name, 'Geboren op' => $day($m['birth_date'] ?? null), 'Federatienummer' => (string)($m['member_number'] ?? ''), 'Club' => $d['club'] . ($d['number'] === '' ? '' : " ({$d['number']})"), 'Federatie' => $d['federation'], 'Sport' => 'Tafeltennis',
			'Lidgeld' => ($plan['name'] ?? 'Lidgeld') . (empty($plan['season']) ? '' : ", seizoen {$plan['season']}"), 'Bedrag' => Claims::euro($f['amount_cents']), 'Betaald op' => $day($f['paid_on'])] as $label => $v) {
			if ($v !== '') {
				$p->write(60, $y, $label, 11, false, '0.29 0.35 0.47');
				$p->write(190, $y, $v, 11, true);
				$p->bar(60, $y + 7, 475, 0.5, '0.86 0.89 0.94');
				$y += 24;
			}
		}
		$y += 22;
		$p->write(60, $y, ($d['place'] === '' ? '' : $d['place'] . ', ') . $day(Books::today()));
		$p->picture(60, $y + 14, 190, 84, $this->files->get(self::FOLDER, 'signature.jpg')[0]);
		if ($d['stamp']) {
			$p->picture(330, $y + 14, 190, 110, $this->files->get(self::FOLDER, 'stamp.jpg')[0]);
		}
		$p->write(60, $y + 118, $d['signer'], 11, true);
		$p->write(60, $y + 134, $d['role'], 11, false, '0.29 0.35 0.47');
		return [$p->out("Attest lidgeld $name"), 'attest-' . trim(preg_replace('/[^a-z0-9]+/', '-', strtolower((string)@iconv('UTF-8', 'ASCII//TRANSLIT//IGNORE', $name . ' ' . ($plan['season'] ?? '')))), '-') . '.pdf'];
	}
}
