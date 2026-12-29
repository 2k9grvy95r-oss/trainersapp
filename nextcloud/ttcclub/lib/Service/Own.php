<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

/** Parts that exist only in this Nextcloud: never sent to the app, and gone together with what they belong to. */
class Own {
	public static function has(array $part): bool {
		return !empty($part['rules']['own']);
	}

	/** Those that go with what the app offers, in the way the app describes its parts. */
	public static function with(array $offered): array {
		return (isset($offered['player']) ? ['member_card' => self::card()] : []) + ['member_past' => self::past()]
			+ (isset($offered['fin_category']) ? ['fin_balance' => self::balance(), 'fin_report' => self::report()] : []);
	}

	/** What is on the accounts the journal does not follow, at the end of a book year. */
	private static function balance(): array {
		return ['part' => 'fin_balance', 'label' => 'Andere rekeningen', 'parent' => 'fin_category', 'own' => true, 'forget' => true, 'key' => ['year', 'name'], 'fields' => [
			['name' => 'name', 'type' => 'text', 'label' => 'Rekening', 'required' => true, 'once' => true, 'max' => 60],
			['name' => 'year', 'type' => 'int', 'label' => 'Boekjaar', 'required' => true, 'once' => true, 'min' => 2000, 'max' => 2100],
			['name' => 'amount_cents', 'type' => 'money', 'label' => 'Saldo op het einde', 'required' => true, 'min' => -1000000000, 'max' => 1000000000],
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
			$text('bank_name', 'Naam van de bankrekening', 60),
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
