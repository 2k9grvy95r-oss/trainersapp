<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

/**
 * New people and what the club follows up about its players and trainers: signing up as a member, helpers from outside, physical tests, how
 * a player sees it, and extracts from the criminal record. They exist only in this Nextcloud. See Own and SportParts for what the rules mean.
 */
class JoinParts {
	private static function text(string $name, string $label, int $max, array $more = []): array {
		return ['name' => $name, 'type' => 'text', 'label' => $label, 'max' => $max] + $more;
	}

	private static function of(string $type, string $name, string $label, array $more = []): array {
		return ['name' => $name, 'type' => $type, 'label' => $label] + $more;
	}

	private static function part(string $part, string $label, ?string $parent, array $fields, array $more = []): array {
		return ['part' => $part, 'label' => $label, 'own' => true, 'forget' => true, 'fields' => $fields] + ($parent === null ? [] : ['parent' => $parent]) + $more;
	}

	/** @param array<string, mixed> $offered the parts that are there already. @return array<string, array> */
	public static function all(array $offered): array {
		if (!isset($offered['player'])) {
			return [];
		}
		$fixed = ['readonly' => true];
		$must = ['required' => true];
		$key = ['required' => true, 'once' => true];
		$long = ['long' => true];
		$player = self::of('ref', 'player', 'Speler', ['part' => 'player'] + $key);
		$stars = static fn (string $name, string $label): array => self::of('int', $name, $label . ' (1 tot 5)', ['min' => 1, 'max' => 5, 'readonly' => true]);
		$out = [
			self::part('applicant', 'Nieuwe leden', null, [
				self::text('last_name', 'Naam', 100, $must),
				self::text('first_name', 'Voornaam', 100, $must),
				self::of('date', 'birth_date', 'Geboortedatum'),
				self::text('email', 'E-mailadres', 200, ['format' => 'email']),
				self::text('phone', 'Telefoon', 40, ['format' => 'tel']),
				self::text('parent_first', 'Voornaam van de ouder', 100),
				self::text('parent_last', 'Naam van de ouder', 100),
				self::text('parent2_email', 'E-mailadres van de tweede ouder', 200, ['format' => 'email']),
				self::of('choice', 'sex', 'Geslacht', ['options' => [['m', 'Man'], ['f', 'Vrouw'], ['x', 'X']]]),
				self::text('street', 'Straat', 150),
				self::text('house_number', 'Nummer', 12),
				self::text('box', 'Bus', 12),
				self::text('postcode', 'Postcode', 12),
				self::text('city', 'Gemeente', 100),
				self::text('nationality', 'Nationaliteit', 60),
				self::text('be_since', 'Woont in België sinds (alleen bij een andere nationaliteit)', 30),
				self::text('other_federation', 'Vroeger aangesloten bij een ander verbond', 80),
				self::text('other_ranking', 'Klassement daar', 20),
				self::of('bool', 'g_sport', 'G-sporter', ['default' => false]),
				self::of('choice', 'kind', 'Statuut', ['options' => [['competition', 'Competitiespeler'], ['leisure', 'Vrijetijdsspeler'], ['reserve', 'Recreant-reserve'], ['recreational', 'Recreant']]]),
				self::text('wish', 'Bericht', 1000, $long),
				self::of('choice', 'status', 'Stand', $must + ['default' => 'new', 'options' => [['new', 'Nieuw'], ['wait', 'Wachtlijst'], ['trial', 'Komt proberen'], ['member', 'Lid geworden'], ['no', 'Gaat niet door']]]),
				self::of('ref', 'training', 'Proefles', ['part' => 'training']),
				self::of('choice', 'came', 'Is komen proberen', ['options' => [['yes', 'Ja'], ['no', 'Nee']]]),
				self::text('note', 'Nota (alleen voor het bestuur)', 1000, $long),
				self::of('date', 'since', 'Aangemeld op', $fixed),
				self::text('member', 'Lid', 36, $fixed),
				self::of('date', 'signed_on', 'Getekend op', $fixed),
				self::of('bool', 'signed_parent', 'Ook getekend door de ouder', $fixed),
			]),
			// Who trains without an account of Nextcloud: gets in with a code on the page of members, and sees only the own groups. See Coach.
			self::part('account', 'Trainers', null, [
				self::text('name', 'Naam', 120, $must),
				self::text('email', 'E-mailadres', 200, ['format' => 'email']),
				self::text('phone', 'Gsm', 40, ['format' => 'tel']),
				self::of('bool', 'active', 'Heeft toegang', ['default' => true]),
				self::of('date', 'until', 'Toegang tot en met (mag leeg blijven)'),
				self::of('bool', 'contact', 'Ziet ook telefoonnummers (van een minderjarige die van de ouders)', ['default' => false]),
				self::text('note', 'Nota', 300),
				self::text('member', 'Lid', 36, $fixed), // then the page of this member shows the trainings too, without a code
			]),
			self::part('account_group', 'Groepen van een trainer', 'account', [self::of('ref', 'account', 'Trainer', ['part' => 'account'] + $key), self::of('ref', 'group', 'Groep', ['part' => 'training_group'] + $key)], ['key' => ['account', 'group']]),
			// Not the document itself: only that it was shown, and of which day it is.
			self::part('clearance', 'Uittreksels strafregister', null, [
				self::text('name', 'Naam', 120, $must),
				self::text('role', 'Functie', 80),
				self::of('date', 'issued_on', 'Datum van het uittreksel', $must),
				self::text('note', 'Nota', 300),
			], ['strict' => true]),
			self::part('fit_test', 'Fysieke testen', 'assessment', [
				self::text('name', 'Test', 80, $must),
				self::text('unit', 'Eenheid, bijvoorbeeld seconden', 20),
				self::of('bool', 'lower', 'Lager is beter', ['default' => false]),
				self::text('info', 'Hoe gaat het?', 500, $long),
			], ['strict' => true]),
			self::part('fit_result', 'Uitslagen van testen', 'assessment', [
				self::of('ref', 'test', 'Test', ['part' => 'fit_test'] + $key), $player, self::of('date', 'day', 'Datum', $key), self::text('value', 'Uitslag', 10, $must),
			], ['strict' => true, 'nolog' => true, 'key' => ['test', 'player', 'day']]),
			self::part('self_view', 'Hoe de speler het zelf ziet', 'assessment', [
				$player, self::of('date', 'day', 'Datum', $key), $stars('technique', 'Techniek'), $stars('physical', 'Fysiek'), $stars('mental', 'Mentaal'), $stars('behaviour', 'Gedrag'), self::text('note', 'Waar wil je aan werken?', 1000, $fixed + $long),
			], ['strict' => true, 'nolog' => true, 'nocreate' => true, 'key' => ['player', 'day']]),
			// What trainers give after a part of a training: one score for everyone who was there, and only for who stood out a score of their own. See Rating.
			self::part('drill_rating', 'Beoordeelde oefeningen', 'assessment', [
				self::of('ref', 'training', 'Training', ['part' => 'training'] + $key), self::text('item', 'Onderdeel', 60, $key), self::of('date', 'day', 'Datum', $fixed), self::text('title', 'Oefening', 160, $fixed), self::text('card', 'Kaart', 40, $fixed), self::text('kind', 'Soort', 20, $fixed),
				$stars('score', 'Groep'), self::of('choice', 'hard', 'Moeilijkheid', $fixed + ['options' => [['easy', 'Te makkelijk'], ['ok', 'Goed'], ['hard', 'Te moeilijk']]]), self::text('note', 'Opmerking', 500, $fixed + $long), self::text('there', 'Wie er was', 8000, $fixed + $long), self::text('author', 'Door', 90, $fixed),
			], ['strict' => true, 'nolog' => true, 'nocreate' => true, 'key' => ['training', 'item']]),
			self::part('drill_score', 'Eigen scores van spelers', 'assessment', [
				self::of('ref', 'training', 'Training', ['part' => 'training'] + $key), self::text('item', 'Onderdeel', 60, $key), $player, $stars('score', 'Score'),
			], ['strict' => true, 'nolog' => true, 'nocreate' => true, 'key' => ['training', 'item', 'player']]),
			self::part('training_view', 'Spelers na een training', 'assessment', [
				self::of('ref', 'training', 'Training', ['part' => 'training'] + $key), $player, self::of('date', 'day', 'Datum', $fixed), $stars('physical', 'Fysiek'), $stars('mental', 'Mentaal'), $stars('behaviour', 'Gedrag'), self::text('note', 'Voor de speler en de ouders', 1000, $fixed + $long), self::text('internal', 'Alleen voor trainers', 1000, $fixed + $long), self::text('author', 'Door', 90, $fixed),
			], ['strict' => true, 'nolog' => true, 'nocreate' => true, 'key' => ['training', 'player']]),
		];
		if (isset($offered['volunteer_event'])) {
			$event = self::of('ref', 'event', 'Evenement', ['part' => 'volunteer_event'] + $key);
			$out[] = self::part('guest_open', 'Helpers van buiten de club', 'volunteer_event', [
				$event, self::of('bool', 'open', 'Inschrijven is open', ['default' => true]), self::text('info', 'Uitleg voor wie wil helpen', 1000, $long), self::text('token', 'Adres', 40, $fixed),
			], ['key' => ['event']]);
			$out[] = self::part('guest_help', 'Gegevens van helpers van buiten', 'volunteer_event', [
				$event, self::of('ref', 'signup', 'Taak', ['part' => 'volunteer_signup'] + $key), self::text('name', 'Naam', 120, $fixed), self::text('phone', 'Telefoon', 40, $fixed), self::text('email', 'E-mailadres', 200, $fixed),
			], ['key' => ['signup'], 'nocreate' => true, 'nolog' => true]);
		}
		return array_column($out, null, 'part');
	}
}
