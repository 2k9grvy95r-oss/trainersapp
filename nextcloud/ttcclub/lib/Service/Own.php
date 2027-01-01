<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

/** Parts that exist only in this Nextcloud: never sent to the app, and gone together with what they belong to. */
class Own {
	public static function has(array $part): bool {
		return !empty($part['rules']['own']);
	}

	/**
	 * For a club that works without the app: every part is now its own, and what only the app could change is changed here.
	 * @param array<string, array> $offered the parts as they are in use here
	 * @param list<array{string, string}> $board who is in the board: id and name
	 */
	public static function alone(array $offered, array $board): array {
		$field = static function (string $part, string $name, array $values) use (&$offered): void {
			foreach ($offered[$part]['fields'] ?? [] as $n => $f) {
				if ($f['name'] === $name) {
					$offered[$part]['fields'][$n] = array_filter(array_merge($f, $values), static fn (mixed $v) => $v !== null);
				}
			}
		};
		$free = ['volunteer_event' => ['nodelete'], 'event_menu_item' => ['nodelete'], 'event_order_shift' => ['nodelete'], 'expense_claim' => ['nodelete', 'nocreate'], 'volunteer_signup' => ['readonly']];
		foreach ($free as $part => $rules) {
			if (isset($offered[$part])) {
				$offered[$part] = array_diff_key($offered[$part], array_flip($rules));
			}
		}
		if (isset($offered['volunteer_signup'])) {
			$offered['volunteer_signup']['forget'] = true; // names of people
			if (!in_array('player', array_column($offered['volunteer_signup']['fields'], 'name'), true)) {
				$offered['volunteer_signup']['fields'][] = ['name' => 'player', 'type' => 'ref', 'label' => 'Lid', 'part' => 'player'];
			}
		}
		$open = ['readonly' => null];
		$field('volunteer_signup', 'name', $open + ['required' => true, 'max' => 120]);
		$field('volunteer_signup', 'guest', $open + ['default' => false]);
		$field('volunteer_event', 'manager', $open + ['max' => 120]);
		$field('expense_claim', 'description', $open + ['required' => true, 'max' => 250]);
		$field('expense_claim', 'name', $open + ['required' => true, 'max' => 120]);
		$field('expense_claim', 'claim_date', $open + ['required' => true]);
		$field('expense_claim', 'amount_cents', $open + ['required' => true, 'min' => 1, 'max' => 100000000]);
		$field('expense_claim', 'document_url', $open + ['max' => 2000]);
		$field('expense_claim', 'iban', $open + ['max' => 34]);
		$field('expense_claim', 'status', ['default' => 'submitted']);
		$field('player', 'login_email', ['label' => 'E-mailadres']);
		foreach (['board_attendance', 'board_action'] as $part) {
			foreach ($offered[$part]['fields'] ?? [] as $f) {
				if ($f['name'] === 'person') {
					$known = array_column($f['options'] ?? [], 1);
					$field($part, 'person', ['options' => [...$f['options'] ?? [], ...array_filter($board, static fn (array $b) => !in_array($b[1], $known, true))]]);
				}
			}
		}
		return array_map(static fn (array $p) => ['own' => true, 'lead' => false, 'led' => null] + $p, $offered);
	}

	/** Those that go with what the app offers, in the way the app describes its parts. */
	public static function with(array $offered): array {
		return (isset($offered['player']) ? ['member_card' => self::card()] + SportParts::all() : []) + ['member_past' => self::past()]
			+ (isset($offered['club_activity']) ? ['activity_open' => self::activityOpen(), 'activity_signup' => self::activitySignup()] : [])
			+ (isset($offered['fin_category']) ? ['fin_account' => self::account(), 'fin_move' => self::move(), 'fin_bank' => self::bank(), 'fin_report' => self::report()] : [])
			+ MoreParts::all($offered) + (isset($offered['player']) ? ClubParts::all($offered) : []) + JoinParts::all($offered);
	}

	/**
	 * The accounts of the club. The app knows two of them, "bank" and "cash": there this only gives the name
	 * (and for cash what was on it at the start). The others have their own bookings, in fin_move.
	 */
	private static function account(): array {
		return ['part' => 'fin_account', 'label' => 'Rekeningen', 'parent' => 'fin_category', 'own' => true, 'forget' => true, 'fields' => [
			['name' => 'name', 'type' => 'text', 'label' => 'Naam', 'required' => true, 'max' => 60],
			['name' => 'journal', 'type' => 'choice', 'label' => 'Waarvoor', 'required' => true, 'once' => true, 'default' => 'own', 'options' => [['bank', 'Bankafschriften en lidgelden'], ['cash', 'Kas'], ['own', 'Spaarrekening of andere rekening']]],
			['name' => 'bank', 'type' => 'text', 'label' => 'Bij welke bank', 'max' => 60],
			['name' => 'start_on', 'type' => 'date', 'label' => 'Beginsaldo op'],
			['name' => 'start_cents', 'type' => 'money', 'label' => 'Beginsaldo', 'min' => -1000000000, 'max' => 1000000000],
			['name' => 'iban', 'type' => 'text', 'label' => 'Rekeningnummer', 'max' => 34],
			['name' => 'checked_on', 'type' => 'date', 'label' => 'Laatste afschrift'],
			['name' => 'checked_cents', 'type' => 'money', 'label' => 'Saldo op dat afschrift', 'min' => -1000000000, 'max' => 1000000000],
		]];
	}

	/** A booking on an account the app does not know: the same fields as a line of the journal. */
	private static function move(): array {
		return ['part' => 'fin_move', 'label' => 'Boekingen op andere rekeningen', 'parent' => 'fin_category', 'own' => true, 'forget' => true, 'fields' => [
			['name' => 'account', 'type' => 'ref', 'label' => 'Rekening', 'part' => 'fin_account', 'required' => true, 'once' => true, 'holds' => true],
			['name' => 'description', 'type' => 'text', 'label' => 'Omschrijving', 'required' => true, 'max' => 300],
			['name' => 'entry_date', 'type' => 'date', 'label' => 'Datum', 'required' => true],
			['name' => 'kind', 'type' => 'choice', 'label' => 'Soort', 'required' => true, 'default' => 'expense', 'options' => [['income', 'Inkomst'], ['expense', 'Uitgave']]],
			['name' => 'amount_cents', 'type' => 'money', 'label' => 'Bedrag', 'required' => true, 'min' => 1, 'max' => 100000000],
			['name' => 'category', 'type' => 'ref', 'label' => 'Categorie', 'part' => 'fin_category', 'holds' => true],
			['name' => 'event', 'type' => 'ref', 'label' => 'Evenement', 'part' => 'volunteer_event'],
			['name' => 'document_url', 'type' => 'text', 'label' => 'Link naar het bewijsstuk', 'max' => 2000, 'format' => 'url'],
		]];
	}

	/**
	 * A line of a statement (CODA) that was dealt with: so that it never comes back as new, and so that the next line
	 * of the same sender or receiver gets the same proposal. "entry" is its booking, in fin_entry or fin_move.
	 */
	private static function bank(): array {
		return ['part' => 'fin_bank', 'label' => 'Ingelezen verrichtingen', 'parent' => 'fin_category', 'own' => true, 'forget' => true, 'nocreate' => true, 'key' => ['account', 'ref'], 'fields' => [
			['name' => 'account', 'type' => 'text', 'label' => 'Rekening', 'required' => true, 'once' => true, 'max' => 36],
			['name' => 'ref', 'type' => 'text', 'label' => 'Kenmerk van de bank', 'required' => true, 'once' => true, 'max' => 80],
			['name' => 'booked_on', 'type' => 'date', 'label' => 'Datum', 'required' => true],
			['name' => 'amount_cents', 'type' => 'money', 'label' => 'Bedrag', 'required' => true, 'min' => -1000000000, 'max' => 1000000000],
			['name' => 'counterparty', 'type' => 'text', 'label' => 'Tegenpartij', 'max' => 200],
			['name' => 'message', 'type' => 'text', 'label' => 'Mededeling', 'max' => 300],
			['name' => 'status', 'type' => 'choice', 'label' => 'Status', 'required' => true, 'default' => 'booked', 'options' => [['booked', 'Geboekt'], ['skipped', 'Niet geboekt']]],
			['name' => 'entry', 'type' => 'text', 'label' => 'Boeking', 'max' => 36],
		]];
	}

	/** What stands above and below the annual report of a book year. */
	private static function report(): array {
		$text = static fn (string $name, string $label, int $max): array => ['name' => $name, 'type' => 'text', 'label' => $label, 'max' => $max];
		return ['part' => 'fin_report', 'label' => 'Jaarverslag', 'parent' => 'fin_category', 'own' => true, 'forget' => true, 'key' => ['year'], 'fields' => [
			['name' => 'year', 'type' => 'int', 'label' => 'Boekjaar', 'required' => true, 'once' => true, 'min' => 2000, 'max' => 2100],
			$text('club', 'Links boven', 200),
			$text('account', 'Midden boven', 200),
			$text('mark', 'Rechts boven', 60),
			$text('foot', 'Onderaan', 120),
			$text('foot_year', 'Onderaan, per kalenderjaar', 120),
		]];
	}

	/** Members of the past: their own list with its own rights, and the same card. */
	private static function past(): array {
		$text = static fn (string $name, string $label, int $max, array $more = []): array => ['name' => $name, 'type' => 'text', 'label' => $label, 'max' => $max] + $more;
		return ['part' => 'member_past', 'label' => 'Oud-leden', 'own' => true, 'forget' => true, 'fields' => [
			$text('last_name', 'Naam', 100, ['required' => true]),
			$text('first_name', 'Voornaam', 100, ['required' => true]),
			['name' => 'birth_date', 'type' => 'date', 'label' => 'Geboortedatum'],
			$text('member_number', 'Federatienummer', 20),
			$text('ranking', 'Klassement', 5),
			...array_values(array_filter(self::card()['fields'], static fn (array $f) => $f['name'] !== 'player')),
		]];
	}

	/** Signing up for an activity: only when the board opened it. */
	private static function activityOpen(): array {
		return ['part' => 'activity_open', 'label' => 'Inschrijven', 'parent' => 'club_activity', 'own' => true, 'forget' => true, 'key' => ['activity'], 'fields' => [
			['name' => 'activity', 'type' => 'ref', 'label' => 'Activiteit', 'part' => 'club_activity', 'required' => true, 'once' => true],
			['name' => 'open', 'type' => 'bool', 'label' => 'Leden kunnen zich inschrijven', 'default' => true],
			['name' => 'until', 'type' => 'date', 'label' => 'Inschrijven tot en met'],
			['name' => 'places', 'type' => 'int', 'label' => 'Aantal plaatsen', 'min' => 1, 'max' => 5000],
			['name' => 'most', 'type' => 'int', 'label' => 'Hoogstens zoveel personen per lid', 'min' => 1, 'max' => 50, 'default' => 1],
			['name' => 'question', 'type' => 'text', 'label' => 'Vraag bij het inschrijven', 'max' => 200],
		]];
	}

	private static function activitySignup(): array {
		return ['part' => 'activity_signup', 'label' => 'Ingeschreven', 'parent' => 'club_activity', 'own' => true, 'forget' => true, 'key' => ['activity', 'player'], 'fields' => [
			['name' => 'activity', 'type' => 'ref', 'label' => 'Activiteit', 'part' => 'club_activity', 'required' => true, 'once' => true],
			['name' => 'player', 'type' => 'ref', 'label' => 'Lid', 'part' => 'player', 'required' => true, 'once' => true],
			['name' => 'name', 'type' => 'text', 'label' => 'Naam', 'required' => true, 'max' => 200],
			['name' => 'people', 'type' => 'int', 'label' => 'Aantal personen', 'required' => true, 'min' => 1, 'max' => 50, 'default' => 1],
			['name' => 'answer', 'type' => 'text', 'label' => 'Antwoord', 'max' => 300],
		]];
	}

	private static function card(): array {
		$text = static fn (string $name, string $label, int $max, array $more = []): array => ['name' => $name, 'type' => 'text', 'label' => $label, 'max' => $max] + $more;
		$bool = static fn (string $name, string $label): array => ['name' => $name, 'type' => 'bool', 'label' => $label, 'default' => false];
		$consent = static fn (string $name, string $for): array => ['name' => 'consent_' . $name, 'type' => 'choice', 'label' => 'Toestemming ' . $for, 'options' => [['yes', 'Ja'], ['no', 'Nee']]];
		return ['part' => 'member_card', 'label' => 'Ledenkaart', 'parent' => 'player', 'own' => true, 'forget' => true, 'key' => ['player'], 'fields' => [
			['name' => 'player', 'type' => 'ref', 'label' => 'Lid', 'part' => 'player', 'required' => true, 'once' => true],
			$text('address', 'Adres', 200),
			$text('postcode', 'Postcode', 12),
			$text('city', 'Gemeente', 100),
			$text('mobile', 'Gsm', 40, ['format' => 'tel']),
			$text('phone', 'Telefoon', 40, ['format' => 'tel']),
			$text('email', 'E-mailadres', 200, ['format' => 'email']),
			$text('email2', 'Tweede e-mailadres', 200, ['format' => 'email']),
			['name' => 'sex', 'type' => 'choice', 'label' => 'Geslacht', 'options' => [['m', 'Man'], ['f', 'Vrouw'], ['x', 'X']]],
			$text('parents', 'Ouders (naam en telefoon)', 500, ['long' => true]),
			$text('statute', 'Soort lid', 100),
			['name' => 'member_since', 'type' => 'date', 'label' => 'Lid sinds'],
			['name' => 'left_on', 'type' => 'date', 'label' => 'Uitgeschreven op'],
			$text('other_club', 'Andere club', 150),
			$bool('trainer', 'Trainer'),
			$bool('board', 'Bestuurslid'),
			$bool('volunteer', 'Vrijwilliger'),
			$bool('staff', 'Medewerker'),
			$consent('general', 'algemeen'),
			$consent('email', 'voor e-mails'),
			$consent('sms', 'voor sms'),
			$consent('birth', 'voor geboortedatum'),
			$consent('photo', 'voor foto’s'),
			$consent('list', 'voor de ledenlijst'),
			$text('remark', 'Opmerking', 2000, ['long' => true]),
		]];
	}
}
