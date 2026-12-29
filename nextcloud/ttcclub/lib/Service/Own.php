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
		return (isset($offered['player']) ? ['member_card' => self::card()] : []) + ['member_past' => self::past()];
	}

	/** Members of the past: their own list with its own rights, and only what is worth keeping. */
	private static function past(): array {
		$text = static fn (string $name, string $label, int $max, array $more = []): array => ['name' => $name, 'type' => 'text', 'label' => $label, 'max' => $max] + $more;
		return ['part' => 'member_past', 'label' => 'Oud-leden', 'own' => true, 'forget' => true, 'fields' => [
			$text('last_name', 'Naam', 100, ['required' => true]),
			$text('first_name', 'Voornaam', 100, ['required' => true]),
			['name' => 'birth_date', 'type' => 'date', 'label' => 'Geboortedatum'],
			$text('statute', 'Soort lid', 100),
			$text('member_number', 'Federatienummer', 20),
			['name' => 'member_since', 'type' => 'date', 'label' => 'Lid sinds'],
			['name' => 'left_on', 'type' => 'date', 'label' => 'Uitgeschreven op'],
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
