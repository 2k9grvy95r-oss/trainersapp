<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

/**
 * What a club does beside playing: the shop, the ladder, its own tournaments, camps and surveys. They exist only in this Nextcloud,
 * and are off until an administrator turns them on. "readonly" fields are written by the service that knows the rules (Shop, Ladder, Tour,
 * Camps, Surveys), not by a form. See Own and SportParts for what the rules of a part mean.
 */
class ClubParts {
	private static function text(string $name, string $label, int $max, array $more = []): array {
		return ['name' => $name, 'type' => 'text', 'label' => $label, 'max' => $max] + $more;
	}

	private static function of(string $type, string $name, string $label, array $more = []): array {
		return ['name' => $name, 'type' => $type, 'label' => $label] + $more;
	}

	private static function choice(string $name, string $label, array $options, array $more = []): array {
		return self::of('choice', $name, $label, ['options' => $options] + $more);
	}

	private static function ref(string $name, string $label, string $part, array $more = []): array {
		return self::of('ref', $name, $label, ['part' => $part] + $more);
	}

	private static function part(string $part, string $label, ?string $parent, array $fields, array $more = []): array {
		return ['part' => $part, 'label' => $label, 'own' => true, 'forget' => true, 'fields' => array_values(array_filter($fields))] + ($parent === null ? [] : ['parent' => $parent]) + $more;
	}

	/** @param array<string, mixed> $offered the parts that are there already. @return array<string, array> */
	public static function all(array $offered): array {
		$fixed = ['readonly' => true];
		$key = ['required' => true, 'once' => true];
		$long = ['long' => true];
		$must = ['required' => true];
		$quiet = ['nocreate' => true, 'nolog' => true];
		$category = isset($offered['fin_category']) ? self::ref('category', 'Categorie in het dagboek', 'fin_category', ['holds' => true]) : null;
		$paid = [self::of('money', 'total_cents', 'Totaal', $fixed), self::text('reference', 'Mededeling', 24, $fixed), self::of('date', 'paid_on', 'Betaald op', $fixed), self::text('entry', 'Boeking', 36, $fixed), self::text('who', 'Toegang', 200, $fixed)];
		return array_column([
			self::part('shop_item', 'Shop', null, [
				self::text('name', 'Naam', 100, $must),
				self::choice('kind', 'Soort', [['wear', 'Kledij'], ['rubber', 'Rubber'], ['gear', 'Ander materiaal']], $must + ['default' => 'wear']),
				self::of('money', 'price_cents', 'Prijs', $must + ['min' => 0, 'max' => 10000000]),
				self::text('details', 'Beschrijving', 1000, $long),
				self::text('option_label', 'Eigen keuze, bijvoorbeeld greep', 40),
				self::text('ask', 'Vraag bij het bestellen, bijvoorbeeld naam op het shirt', 120),
				self::of('int', 'low', 'Verwittigen vanaf voorraad', ['min' => 0, 'max' => 10000]),
				$category,
				self::of('int', 'sort', 'Volgorde', ['min' => 0, 'max' => 9999, 'default' => 0]),
				self::of('bool', 'backorder', 'Mag ook besteld worden als de voorraad op is', ['default' => false]),
				self::of('bool', 'active', 'Te koop voor leden', ['default' => true]),
				self::text('photo', 'Foto', 80, $fixed),
			]),
			self::part('shop_stock', 'Voorraad', 'shop_item', [
				self::ref('item', 'Artikel', 'shop_item', $key),
				self::text('size', 'Maat', 40),
				self::text('thickness', 'Dikte', 40),
				self::text('color', 'Kleur', 40),
				self::text('other', 'Keuze', 60),
				self::of('money', 'price_cents', 'Andere prijs', ['min' => 0, 'max' => 10000000]),
				self::of('bool', 'active', 'Te koop', ['default' => true]),
				self::of('int', 'stock', 'Voorraad', $fixed),
				self::of('int', 'sort', 'Volgorde', $fixed),
			], ['nocreate' => true]),
			self::part('shop_move', 'Beweging in de voorraad', 'shop_item', [
				self::ref('item', 'Artikel', 'shop_item', $key), self::ref('stock', 'Voorraad', 'shop_stock', $key), self::of('date', 'day', 'Datum', $fixed), self::of('int', 'change', 'Verschil', $fixed), self::of('int', 'left', 'Daarna', $fixed), self::text('why', 'Waarom', 200, $fixed),
			], $quiet),
			self::part('shop_order', 'Bestellingen in de shop', 'shop_item', [
				self::text('name', 'Naam', 200, $fixed), self::text('lines', 'Bestelling', 12000, $fixed), self::text('note', 'Opmerking', 300, $fixed), self::of('date', 'day', 'Besteld op', $fixed),
				self::choice('status', 'Status', [['open', 'Besteld'], ['ready', 'Ligt klaar'], ['done', 'Afgehaald'], ['cancelled', 'Geannuleerd']], $fixed), ...$paid,
			], $quiet),

			self::part('ladder', 'Ladder', null, [
				self::text('name', 'Naam', 80, $must),
				self::text('info', 'Uitleg voor de spelers', 1000, $long),
				self::of('int', 'reach', 'Hoeveel plaatsen hoger mag je uitdagen', $must + ['min' => 1, 'max' => 50, 'default' => 3]),
				self::of('int', 'days', 'Dagen om de wedstrijd te spelen', $must + ['min' => 1, 'max' => 120, 'default' => 14]),
				self::choice('best_of', 'Aantal sets', [['3', 'Best of 3'], ['5', 'Best of 5'], ['7', 'Best of 7']], $must + ['default' => '5']),
				self::of('bool', 'join', 'Leden kunnen zelf meedoen', ['default' => true]),
				self::of('bool', 'active', 'De ladder loopt', ['default' => true]),
			]),
			self::part('ladder_player', 'Spelers op de ladder', 'ladder', [
				self::ref('ladder', 'Ladder', 'ladder', $key), self::ref('player', 'Speler', 'player', $key), self::of('int', 'place', 'Plaats', $fixed), self::of('bool', 'paused', 'Doet even niet mee', ['default' => false]),
			], ['key' => ['ladder', 'player'], 'nocreate' => true]),
			self::part('ladder_match', 'Uitdagingen', 'ladder', [
				self::ref('ladder', 'Ladder', 'ladder', $key), self::ref('a', 'Uitdager', 'ladder_player', $key), self::ref('b', 'Tegenstander', 'ladder_player', $key), self::of('date', 'day', 'Uitgedaagd op', $fixed), self::of('date', 'until', 'Te spelen voor', $fixed),
				self::of('date', 'played_on', 'Gespeeld op', $fixed), self::of('int', 'sa', 'Sets uitdager', $fixed), self::of('int', 'sb', 'Sets tegenstander', $fixed), self::text('by', 'Ingegeven door', 200, $fixed),
			], $quiet),

			self::part('club_tour', 'Clubtornooien', null, [
				self::text('name', 'Naam', 100, $must),
				self::of('date', 'day', 'Datum', $must),
				self::of('time', 'start_time', 'Begint om'),
				self::text('location', 'Plaats', 150),
				self::text('info', 'Uitleg', 1000, $long),
				self::choice('best_of', 'Aantal sets', [['3', 'Best of 3'], ['5', 'Best of 5'], ['7', 'Best of 7']], $must + ['default' => '5']),
				self::of('int', 'most', 'Hoogstens zoveel spelers', ['min' => 2, 'max' => 256]),
				self::of('date', 'until', 'Inschrijven tot en met'),
				self::of('bool', 'open', 'Leden kunnen zich inschrijven', ['default' => true]),
				self::of('bool', 'self', 'Spelers geven zelf hun uitslagen in', ['default' => true]),
				self::choice('stage', 'Stand van zaken', [['signup', 'Inschrijven'], ['groups', 'Poules'], ['knockout', 'Eindronde'], ['done', 'Afgelopen']], $fixed + ['default' => 'signup']),
			]),
			self::part('tour_entry', 'Deelnemers', 'club_tour', [
				self::ref('tour', 'Tornooi', 'club_tour', $key), self::ref('player', 'Lid', 'player', $fixed), self::text('name', 'Naam', 200, $fixed), self::text('ranking', 'Klassement', 5), self::of('int', 'group', 'Poule', $fixed), self::of('int', 'seed', 'Rangorde', $fixed), self::of('bool', 'out', 'Opgave', $fixed),
			], $quiet),
			self::part('tour_match', 'Wedstrijden', 'club_tour', [
				self::ref('tour', 'Tornooi', 'club_tour', $key), self::choice('stage', 'Deel', [['g', 'Poule'], ['k', 'Eindronde']], $fixed), self::of('int', 'group', 'Poule', $fixed), self::of('int', 'round', 'Ronde', $fixed), self::of('int', 'slot', 'Nummer', $fixed),
				self::ref('a', 'Speler 1', 'tour_entry', $fixed), self::ref('b', 'Speler 2', 'tour_entry', $fixed), self::of('int', 'sa', 'Sets speler 1', $fixed), self::of('int', 'sb', 'Sets speler 2', $fixed),
			], $quiet + ['nodelete' => true]),

			self::part('camp', 'Stages', null, [
				self::text('name', 'Naam', 100, $must),
				self::of('date', 'from_on', 'Van', $must),
				self::of('date', 'until_on', 'Tot en met', $must + ['after' => 'from_on']),
				self::of('time', 'start_time', 'Begint om'),
				self::of('time', 'end_time', 'Eindigt om'),
				self::text('location', 'Plaats', 150),
				self::text('info', 'Uitleg', 2000, $long),
				self::of('money', 'price_cents', 'Prijs', $must + ['min' => 0, 'max' => 10000000]),
				self::of('int', 'most', 'Aantal plaatsen', ['min' => 1, 'max' => 1000]),
				self::of('date', 'deadline', 'Inschrijven tot en met'),
				self::text('ask', 'Vraag bij het inschrijven', 200),
				$category,
				self::of('bool', 'open', 'Leden kunnen zich inschrijven', ['default' => true]),
			]),
			self::part('camp_in', 'Ingeschreven voor een stage', 'camp', [
				self::ref('camp', 'Stage', 'camp', $key), self::ref('player', 'Lid', 'player', $fixed), self::text('name', 'Naam', 200, $fixed), self::text('answer', 'Antwoord', 300, $fixed), self::choice('status', 'Status', [['in', 'Ingeschreven'], ['wait', 'Wachtlijst'], ['out', 'Uitgeschreven']], $fixed), self::text('since', 'Volgorde', 20, $fixed), ...$paid,
			], $quiet),

			self::part('survey', 'Enquêtes', null, [
				self::text('title', 'Titel', 150, $must),
				self::text('info', 'Uitleg', 1000, $long),
				self::of('date', 'until', 'Antwoorden tot en met'),
				self::of('bool', 'anonymous', 'Anoniem: niemand ziet wie wat antwoordde', ['default' => true]),
				self::of('bool', 'open', 'Open voor leden en ouders', ['default' => false]),
				self::text('questions', 'Vragen', 20000, $fixed),
				self::text('seen', 'Antwoordde al', 400000, $fixed + ['heavy' => true]),
			]),
			self::part('survey_answer', 'Antwoorden', 'survey', [
				self::ref('survey', 'Enquête', 'survey', $key), self::text('name', 'Naam', 200, $fixed), self::text('answers', 'Antwoorden', 40000, $fixed + ['heavy' => true]),
			], $quiet + ['nodelete' => true]),
		], null, 'part');
	}
}
