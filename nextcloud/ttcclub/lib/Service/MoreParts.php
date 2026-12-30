<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

/**
 * What members do in Club beside their own card: hand in a ticket, order a meal, offer help, share a car. Each belongs to a part
 * that is there already and follows its rights. "readonly" fields are written by the service that knows the rules, not by a form.
 */
class MoreParts {
	private static function text(string $name, string $label, int $max, array $more = []): array {
		return ['name' => $name, 'type' => 'text', 'label' => $label, 'max' => $max] + $more;
	}

	private static function ref(string $name, string $label, string $part, array $more = []): array {
		return ['name' => $name, 'type' => 'ref', 'label' => $label, 'part' => $part] + $more;
	}

	private static function part(string $part, string $label, string $parent, array $fields, array $more = []): array {
		return ['part' => $part, 'label' => $label, 'parent' => $parent, 'own' => true, 'forget' => true, 'fields' => $fields] + $more;
	}

	/** @param array<string, mixed> $offered the parts that are there already */
	public static function all(array $offered): array {
		$fixed = ['readonly' => true];
		$key = ['required' => true, 'once' => true];
		$money = static fn (string $name, string $label): array => ['name' => $name, 'type' => 'money', 'label' => $label, 'readonly' => true];
		$day = static fn (string $name, string $label, array $more = []): array => ['name' => $name, 'type' => 'date', 'label' => $label] + $more;
		$out = [];
		if (isset($offered['fin_category'])) {
			$out[] = self::part('expense_note', 'Onkostennota’s van leden', 'fin_category', [
				self::text('description', 'Omschrijving', 250, $fixed),
				self::text('name', 'Naam', 120, $fixed),
				self::text('who', 'Toegang', 200, $fixed),
				$day('day', 'Datum van de aankoop', $fixed),
				$money('amount_cents', 'Bedrag'),
				self::text('iban', 'Rekeningnummer', 34, $fixed),
				self::text('file', 'Ticket', 60, $fixed),
				['name' => 'status', 'type' => 'choice', 'label' => 'Status', 'readonly' => true, 'options' => [['submitted', 'Ingediend'], ['approved', 'Goedgekeurd'], ['paid', 'Betaald'], ['rejected', 'Geweigerd']]],
				self::text('answer', 'Bericht aan de indiener', 300, $fixed),
				$day('paid_on', 'Betaald op', $fixed),
				self::text('entry', 'Boeking', 36, $fixed),
			], ['nocreate' => true]);
		}
		$file = ['name' => 'file', 'type' => 'int', 'label' => 'Map', 'readonly' => true];
		if (isset($offered['volunteer_event'], $offered['fin_category'])) {
			// What an event is expected to bring in and to cost. It follows the rights of the bookkeeping.
			$out[] = self::part('event_budget', 'Begroting per evenement', 'fin_category', [
				self::ref('event', 'Evenement', 'volunteer_event', $key),
				['name' => 'kind', 'type' => 'choice', 'label' => 'Soort', 'required' => true, 'once' => true, 'options' => [['income', 'Inkomst'], ['expense', 'Uitgave']]],
				self::text('name', 'Omschrijving', 200, ['required' => true]),
				self::ref('category', 'Categorie', 'fin_category', ['holds' => true]),
				['name' => 'count', 'type' => 'int', 'label' => 'Aantal', 'required' => true, 'default' => 1, 'min' => 0, 'max' => 100000],
				['name' => 'price_cents', 'type' => 'money', 'label' => 'Bedrag per stuk', 'required' => true, 'min' => 0, 'max' => 100000000],
				self::text('note', 'Opmerking', 500),
				['name' => 'sort', 'type' => 'int', 'label' => 'Volgorde', 'default' => 100, 'min' => 0, 'max' => 100000],
			]);
		}
		if (isset($offered['volunteer_event'])) {
			$out[] = self::part('event_folder', 'Map van het evenement', 'volunteer_event', [self::ref('event', 'Evenement', 'volunteer_event', $key), $file], ['key' => ['event'], 'nocreate' => true]);
			$event = self::ref('event', 'Evenement', 'volunteer_event', $key);
			$out[] = self::part('order_open', 'Online bestellen', 'volunteer_event', [
				$event,
				['name' => 'open', 'type' => 'bool', 'label' => 'Bestellen is open', 'default' => true],
				$day('until', 'Bestellen tot en met'),
				self::text('info', 'Uitleg bij het bestellen', 1000, ['long' => true]),
				self::ref('category', 'Categorie in het dagboek', 'fin_category', ['holds' => true]),
				self::text('token', 'Adres', 40, $fixed),
			], ['key' => ['event']]);
			$out[] = self::part('order_in', 'Bestellingen in Club', 'volunteer_event', [
				$event,
				self::text('name', 'Naam', 120, $fixed),
				self::text('email', 'E-mailadres', 200, $fixed),
				self::text('phone', 'Telefoon', 40, $fixed),
				self::ref('shift', 'Shift', 'event_order_shift', $fixed + ['holds' => true]),
				self::text('note', 'Opmerking', 300, $fixed),
				self::text('lines', 'Bestelling', 6000, $fixed),
				$money('total_cents', 'Totaal'),
				self::text('reference', 'Mededeling', 24, $fixed),
				['name' => 'status', 'type' => 'choice', 'label' => 'Status', 'readonly' => true, 'options' => [['open', 'Te betalen'], ['paid', 'Betaald'], ['cancelled', 'Geannuleerd']]],
				$day('paid_on', 'Betaald op', $fixed),
				self::text('entry', 'Boeking', 36, $fixed),
				self::text('who', 'Toegang', 200, $fixed),
			], ['nocreate' => true, 'nolog' => true]);
			$out[] = self::part('help_call', 'Oproepen', 'volunteer_event', [$event, $day('day', 'Verstuurd op', $fixed), self::text('text', 'Bericht', 500, $fixed), self::text('to', 'Aan', 120, $fixed), ['name' => 'people', 'type' => 'int', 'label' => 'Leden'] + $fixed], ['nocreate' => true]);
			$out[] = self::part('help_reply', 'Antwoorden op een oproep', 'volunteer_event', [$event, self::ref('player', 'Lid', 'player', $key), self::text('name', 'Naam', 200, $fixed), ['name' => 'reply', 'type' => 'choice', 'label' => 'Antwoord', 'readonly' => true, 'options' => [['yes', 'Wil helpen'], ['no', 'Kan niet']]], self::text('note', 'Bericht', 300, $fixed)], ['key' => ['event', 'player'], 'nocreate' => true, 'nolog' => true]);
		}
		if (isset($offered['board_meeting'])) {
			$out[] = self::part('meeting_folder', 'Map van de vergadering', 'board_meeting', [self::ref('meeting', 'Vergadering', 'board_meeting', $key), $file], ['key' => ['meeting'], 'nocreate' => true]);
			$out[] = self::part('meeting_invite', 'Uitgenodigd', 'board_meeting', [self::ref('meeting', 'Vergadering', 'board_meeting', $key), self::text('uid', 'Gebruiker', 64, $key), self::text('name', 'Naam', 200, $fixed),
				['name' => 'reply', 'type' => 'choice', 'label' => 'Antwoord', 'readonly' => true, 'options' => [['yes', 'Komt'], ['maybe', 'Misschien'], ['no', 'Komt niet']]], self::text('note', 'Bericht', 300, $fixed)], ['key' => ['meeting', 'uid'], 'nocreate' => true, 'nolog' => true]);
		}
		if (isset($offered['player'])) {
			// Days or periods that a member is not there: see Away.
			$out[] = self::part('away', 'Afwezigheden', 'player', [self::ref('player', 'Lid', 'player', $key), ['name' => 'from_on', 'type' => 'date', 'label' => 'Van', 'readonly' => true], ['name' => 'until_on', 'type' => 'date', 'label' => 'Tot en met', 'readonly' => true], self::text('kinds', 'Waarvoor', 100, ['readonly' => true]), self::text('except', 'Toch beschikbaar op', 1200, ['readonly' => true]), self::text('note', 'Bericht', 200, ['readonly' => true])], ['readonly' => true, 'nolog' => true]);
			$match = self::ref('match', 'Wedstrijd', 'ic_match', $key);
			$player = self::ref('player', 'Lid', 'player', $key);
			$index = static fn (string $name, string $label): array => ['name' => $name, 'type' => 'int', 'label' => $label, 'readonly' => true];
			$out[] = self::part('ic_ride', 'Vervoer', 'ic_team', [$match, $player, ['name' => 'kind', 'type' => 'choice', 'label' => 'Wat', 'required' => true, 'options' => [['offer', 'Rijdt'], ['ask', 'Zoekt vervoer']]], ['name' => 'seats', 'type' => 'int', 'label' => 'Vrije plaatsen', 'min' => 0, 'max' => 8], self::text('note', 'Waar en wanneer', 200)], ['key' => ['match', 'player'], 'nolog' => true]);
			$out[] = self::part('ic_seat', 'Rijdt mee', 'ic_team', [$match, $player, self::ref('driver', 'Bestuurder', 'player', ['required' => true])], ['key' => ['match', 'player'], 'nolog' => true]);
			$out[] = self::part('ic_wish', 'Nooit op deze dagen', 'ic_team', [$player, self::text('never', 'Dagen', 20), self::text('note', 'Bericht', 200)], ['key' => ['player'], 'nolog' => true]);
			$out[] = self::part('ic_index', 'Sterktelijst van de federatie', 'ic_team', [$player, $index('men', 'Heren'), $index('women', 'Dames'), $index('veterans', 'Veteranen'), $index('youth', 'Jeugd')], ['key' => ['player'], 'readonly' => true, 'nolog' => true]);
			$out[] = self::part('ic_season', 'Cijfers per seizoen', 'ic_team', [$player, $index('season', 'Seizoen'), self::text('number', 'Federatienummer', 20), self::text('name', 'Naam bij de federatie', 120), self::text('ranking', 'Klassement', 8), $index('played', 'Partijen'), $index('won', 'Gewonnen'), $index('sets_won', 'Sets gewonnen'), $index('sets_lost', 'Sets verloren')], ['key' => ['player', 'season'], 'readonly' => true, 'nolog' => true]);
		}
		return array_column($out, null, 'part');
	}
}
