<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

use OCA\TtcClub\AppInfo\Application;
use OCP\IAppConfig;

/** Members hand in what they paid for the club, with a picture of the ticket. The treasurer pays and books. */
class Claims {
	public const PHOTO = 'tickets';

	public function __construct(private Kit $kit, private Files $files, private Ledger $ledger, private Store $store, private IAppConfig $config) {
	}

	public function open(): bool {
		return $this->kit->on('expense_note') && $this->config->getValueBool(Application::ID, 'claims');
	}

	public function set(bool $open): void {
		$this->config->setValueBool(Application::ID, 'claims', $open);
	}

	/** Letters and digits only, and the check of the bank fits. */
	public static function iban(string $v): string {
		$v = strtoupper(preg_replace('/[\s.-]+/', '', $v));
		$n = preg_match('/^[A-Z]{2}\d{2}[A-Z0-9]{8,30}$/D', $v) ? preg_replace_callback('/[A-Z]/', static fn (array $x) => (string)(ord($x[0]) - 55), substr($v, 4) . substr($v, 0, 4)) : '';
		$rest = 0;
		foreach (str_split($n) as $d) {
			$rest = ($rest * 10 + (int)$d) % 97;
		}
		return $n !== '' && $rest === 1 ? $v : throw new \InvalidArgumentException('Dit rekeningnummer klopt niet. Kijk het na.');
	}

	/** @param array<string, mixed> $v description, day, cents, iban and file (base64) */
	public function hand(string $who, string $name, array $v): void {
		if (!$this->open()) {
			throw new \InvalidArgumentException('Onkostennota’s indienen kan hier nu niet. Vraag het aan het bestuur.');
		}
		$get = static fn (string $k): string => is_string($v[$k] ?? null) ? $v[$k] : '';
		$day = Fields::clean([['name' => 'd', 'type' => 'date', 'label' => 'Datum', 'required' => true]], ['d' => $get('day')])['d'];
		if ($day > Books::today()) {
			throw new \InvalidArgumentException('De datum ligt in de toekomst.');
		}
		$cents = $v['cents'] ?? null;
		if (!is_int($cents) || $cents < 1 || $cents > 1000000) {
			throw new \InvalidArgumentException('Vul een bedrag in, hoogstens 10.000 euro.');
		}
		$data = ['description' => Kit::text($get('description'), 250, 'waarvoor het was', true), 'name' => mb_substr($name, 0, 120), 'who' => $who, 'day' => $day, 'amount_cents' => $cents, 'iban' => self::iban($get('iban')), 'status' => 'submitted'];
		if (count(array_filter($this->kit->live('expense_note'), static fn (array $r) => $r['data']['who'] === $who && $r['data']['status'] === 'submitted')) >= 20) {
			throw new \InvalidArgumentException('Er staan al twintig nota’s van jou open. Wacht tot die behandeld zijn.');
		}
		$id = Kit::uuid();
		$data['file'] = $get('file') === '' ? throw new \InvalidArgumentException('Voeg een foto of pdf van het ticket toe.') : $this->files->put(self::PHOTO, $id, $get('file'), 5000000, ['jpg', 'png', 'pdf']);
		$this->kit->write('expense_note', $id, static fn () => $data, $name);
		$this->kit->ring(array_keys($this->kit->staff('fin_category')), 'Nieuwe onkostennota', $name . ': ' . $data['description'] . ', ' . self::euro($cents), 'fin_category', 'claim-' . $id);
	}

	public static function euro(int $cents): string {
		return number_format($cents / 100, 2, ',', '.') . ' euro';
	}

	/** Taken back by who handed it in, as long as nobody looked at it. */
	public function back(string $who, string $id, string $name): void {
		$r = $this->kit->there('expense_note', $id, 'Deze nota bestaat niet meer.');
		if ($r['data']['who'] !== $who || $r['data']['status'] !== 'submitted') {
			throw new \InvalidArgumentException('Deze nota is al behandeld.');
		}
		$this->store->forget($r);
		$this->files->drop(self::PHOTO, (string)$r['data']['file']);
	}

	public function mine(string $who): array {
		$out = [];
		foreach ($this->kit->live('expense_note') as $r) {
			$d = $r['data'];
			if ($d['who'] === $who) {
				$out[] = ['id' => $r['uuid'], 'description' => $d['description'], 'day' => $d['day'], 'cents' => $d['amount_cents'], 'status' => $d['status'], 'answer' => $d['answer'] ?? null, 'paid_on' => $d['paid_on'] ?? null, 'iban' => $d['iban'], 'file' => str_ends_with((string)$d['file'], '.pdf') ? 'pdf' : 'jpg'];
			}
		}
		usort($out, static fn (array $a, array $b) => [$b['day'], $b['id']] <=> [$a['day'], $a['id']]);
		return array_slice($out, 0, 40);
	}

	/** @return array{0: string, 1: string} */
	public function photo(string $id, ?string $who = null): array {
		$d = $this->kit->there('expense_note', $id, 'Deze nota bestaat niet meer.')['data'];
		if ($who !== null && $d['who'] !== $who) {
			throw new \InvalidArgumentException('Deze nota bestaat niet meer.');
		}
		return $this->files->get(self::PHOTO, (string)$d['file']);
	}

	/** What the treasurer decides. "paid" books it; back to another status takes that booking away. @param array<string, ?string> $v account, category, day and answer */
	public function settle(string $id, string $status, array $v, string $by): void {
		$this->kit->there('expense_note', $id, 'Deze nota bestaat niet meer.');
		if (!in_array($status, ['approved', 'rejected', 'paid'], true)) {
			throw new \InvalidArgumentException('Kies wat er met de nota gebeurt.');
		}
		$answer = Kit::text((string)($v['answer'] ?? ''), 300, 'het bericht');
		if ($status === 'rejected' && $answer === null) {
			throw new \InvalidArgumentException('Schrijf kort waarom de nota geweigerd is.');
		}
		$d = null;
		$this->store->atomic(function () use ($id, $status, $v, $by, $answer, &$d): void {
			$this->kit->write('expense_note', $id, function (?array $now) use ($status, $v, $by, $answer, &$d): ?array {
				$d = $now ?? throw new \InvalidArgumentException('Deze nota bestaat niet meer.');
				if ($now['status'] === $status) {
					throw new \InvalidArgumentException('Iemand anders deed dit al.');
				}
				$this->ledger->undo($now['entry'] ?? null, $by);
				$day = (string)($v['day'] ?? '') ?: Books::today();
				$entry = $status !== 'paid' ? null : $this->ledger->book(['account' => (string)($v['account'] ?? 'bank'), 'day' => $day, 'text' => $now['description'] . ' (onkosten ' . $now['name'] . ')', 'kind' => 'expense', 'cents' => $now['amount_cents'], 'category' => $v['category'] ?? null, 'event' => ($v['event'] ?? null) ?: null], $by);
				return ['status' => $status, 'answer' => $answer, 'entry' => $entry, 'paid_on' => $entry === null ? null : $day];
			}, $by);
		});
		$this->kit->told($d['who'], ['approved' => 'Je onkostennota is goedgekeurd', 'rejected' => 'Je onkostennota is geweigerd', 'paid' => 'Je onkostennota is betaald'][$status], $d['description'] . ', ' . self::euro($d['amount_cents']) . ($answer === null ? '' : ". $answer"), 'page=card', "claim-$id");
	}

	public function purge(): void {
		if ($this->store->part('expense_note') !== null) {
			$this->files->clean(self::PHOTO, array_column(array_column($this->store->records('expense_note'), 'data'), 'file'));
		}
	}
}
