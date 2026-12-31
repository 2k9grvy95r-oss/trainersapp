<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

/**
 * The parts for trainers and teams: trainings, competition, following players, and injuries. They exist only in this Nextcloud,
 * and are off until an administrator turns them on. See Own for what the rules of a part mean, and:
 * "strict" = who may see it is chosen by group, for administrators too, and the log says only that something was changed;
 * "nolog" = not in the log (a tick per player per training would fill it).
 */
class SportParts {
	private static function text(string $name, string $label, int $max, array $more = []): array {
		return ['name' => $name, 'type' => 'text', 'label' => $label, 'max' => $max] + $more;
	}

	private static function ref(string $name, string $label, string $part): array {
		return ['name' => $name, 'type' => 'ref', 'label' => $label, 'part' => $part, 'required' => true, 'once' => true];
	}

	private static function part(string $part, string $label, ?string $parent, array $fields, array $more = []): array {
		return ['part' => $part, 'label' => $label, 'own' => true, 'forget' => true, 'fields' => $fields] + ($parent === null ? [] : ['parent' => $parent]) + $more;
	}

	/** @return array<string, array> */
	public static function all(): array {
		return array_column([...self::trainings(), ...self::competition(), ...self::follow(),
			// Without records of its own: see Chat. "write" = takes part as a trainer, "read" = deals with messages that were reported.
			self::part('chat', 'Chat', null, [self::text('note', 'Nota', 200)], ['strict' => true, 'nocreate' => true, 'nodelete' => true]),
		], null, 'part');
	}

	private static function trainings(): array {
		$p = 'training_group';
		$long = ['long' => true];
		$time = static fn (string $name, string $label, array $more = []): array => ['name' => $name, 'type' => 'time', 'label' => $label] + $more;
		return [
			self::part($p, 'Trainingen', null, [
				self::text('name', 'Naam', 80, ['required' => true]),
				self::text('trainer', 'Trainer', 120),
				self::text('note', 'Info voor de spelers', 1000, $long),
				['name' => 'active', 'type' => 'bool', 'label' => 'Actieve groep', 'default' => true],
				['name' => 'trial', 'type' => 'int', 'label' => 'Plaatsen per training voor wie komt proberen', 'min' => 0, 'max' => 50],
				['name' => 'free', 'type' => 'bool', 'label' => 'Vrij spelen: elk lid kan zich inschrijven', 'default' => false],
				['name' => 'places', 'type' => 'int', 'label' => 'Hoogstens zoveel spelers, bij vrij spelen', 'min' => 1, 'max' => 500],
			]),
			self::part('training_slot', 'Vaste momenten', $p, [
				self::ref('group', 'Groep', $p),
				['name' => 'weekday', 'type' => 'choice', 'label' => 'Dag', 'required' => true, 'options' => [['1', 'Maandag'], ['2', 'Dinsdag'], ['3', 'Woensdag'], ['4', 'Donderdag'], ['5', 'Vrijdag'], ['6', 'Zaterdag'], ['7', 'Zondag']]],
				$time('start_time', 'Van', ['required' => true]),
				$time('end_time', 'Tot', ['after' => 'start_time']),
				self::text('location', 'Plaats', 120),
			]),
			self::part('training_member', 'Spelers van een groep', $p, [self::ref('group', 'Groep', $p), self::ref('player', 'Lid', 'player')], ['key' => ['group', 'player'], 'nolog' => true]),
			self::part('training', 'Training', $p, [
				self::ref('group', 'Groep', $p),
				['name' => 'date', 'type' => 'date', 'label' => 'Datum', 'required' => true, 'once' => true],
				$time('start_time', 'Van', ['required' => true]),
				$time('end_time', 'Tot', ['after' => 'start_time']),
				self::text('location', 'Plaats', 120),
				['name' => 'cancelled', 'type' => 'bool', 'label' => 'Gaat niet door', 'default' => false],
				self::text('plan', 'Wat gaan we doen? (de spelers zien dit)', 4000, $long),
				self::text('report', 'Hoe ging het? (alleen voor trainers)', 4000, $long),
				// How the trainer prepares it: see Drills.
				self::text('program', 'Voorbereiding', 60000, ['readonly' => true, 'heavy' => true]),
				['name' => 'prepared', 'type' => 'int', 'label' => 'Oefeningen klaar', 'readonly' => true],
			], ['key' => ['group', 'date']]),
			self::part('training_form', 'Sjablonen van trainingen', $p, [self::text('name', 'Naam', 80, ['required' => true]), self::text('program', 'Voorbereiding', 60000, ['readonly' => true, 'heavy' => true])], ['nocreate' => true]),
			// The exercises of the club itself; the cards that come with the app are not records.
			self::part('drill', 'Oefenbank', null, [
				self::text('title', 'Naam', 120, ['required' => true]),
				['name' => 'kind', 'type' => 'choice', 'label' => 'Soort', 'required' => true, 'default' => 'control', 'options' => [['control', 'Controle'], ['footwork', 'Voetenwerk'], ['tactical', 'Tactisch'], ['warmup', 'Opwarming']]],
				['name' => 'minutes', 'type' => 'int', 'label' => 'Minuten', 'min' => 1, 'max' => 300],
				self::text('steps', 'Verloop', 4000, $long),
				self::text('info', 'Aandachtspunten', 2000, $long),
			]),
			self::part('training_presence', 'Aanwezigheden', $p, [
				self::ref('training', 'Training', 'training'),
				self::ref('player', 'Lid', 'player'),
				['name' => 'reply', 'type' => 'choice', 'label' => 'Antwoord', 'options' => [['yes', 'Komt'], ['no', 'Komt niet']]],
				self::text('reason', 'Bericht', 200),
				['name' => 'status', 'type' => 'choice', 'label' => 'Aanwezig', 'options' => [['present', 'Aanwezig'], ['late', 'Te laat'], ['excused', 'Verwittigd'], ['absent', 'Afwezig']]],
			], ['key' => ['training', 'player'], 'nolog' => true]),
			self::part('training_closed', 'Geen training', $p, [
				self::text('reason', 'Waarom', 120, ['required' => true]),
				['name' => 'from_on', 'type' => 'date', 'label' => 'Van', 'required' => true],
				['name' => 'until_on', 'type' => 'date', 'label' => 'Tot en met', 'required' => true, 'after' => 'from_on'],
			]),
		];
	}

	/** What comes from the federation is readonly here; see Vttl. */
	private static function competition(): array {
		$p = 'ic_team';
		$fixed = ['readonly' => true];
		$int = static fn (string $name, string $label): array => ['name' => $name, 'type' => 'int', 'label' => $label, 'readonly' => true];
		return [
			self::part($p, 'Competitie', null, [
				self::text('name', 'Ploeg', 60, $fixed),
				self::text('ref', 'Kenmerk', 40, $fixed),
				self::text('division', 'Reeks', 200, $fixed),
				$int('division_id', 'Nummer van de reeks'),
				self::text('season', 'Seizoen', 20, $fixed),
				['name' => 'captain', 'type' => 'ref', 'label' => 'Kapitein', 'part' => 'player'],
				['name' => 'size', 'type' => 'int', 'label' => 'Aantal spelers per wedstrijd', 'min' => 1, 'max' => 6],
			], ['key' => ['ref'], 'nocreate' => true, 'nodelete' => true]),
			self::part('ic_match', 'Wedstrijden', $p, [
				self::ref('team', 'Ploeg', $p) + $fixed,
				self::text('ref', 'Kenmerk', 60, $fixed),
				['name' => 'date', 'type' => 'date', 'label' => 'Datum'] + $fixed,
				['name' => 'start_time', 'type' => 'time', 'label' => 'Uur'] + $fixed,
				['name' => 'home', 'type' => 'bool', 'label' => 'Thuis'] + $fixed,
				self::text('home_team', 'Thuisploeg', 120, $fixed),
				self::text('away_team', 'Bezoekers', 120, $fixed),
				self::text('venue', 'Zaal', 400, $fixed),
				$int('score_home', 'Punten thuisploeg'),
				$int('score_away', 'Punten bezoekers'),
				self::text('score_note', 'Bij de uitslag', 40, $fixed),
				['name' => 'final', 'type' => 'bool', 'label' => 'Uitslag afgesloten'] + $fixed,
				self::text('lines', 'Partijen', 60000, $fixed + ['heavy' => true]),
				self::text('note', 'Afspraak voor de ploeg', 500, ['long' => true]),
				self::text('published', 'Bekendgemaakt', 1000, $fixed), // who plays, in order, as the players were told
			], ['key' => ['ref', 'team'], 'nocreate' => true, 'nodelete' => true]),
			self::part('ic_table', 'Rangschikking', $p, [$int('division_id', 'Reeks'), self::text('rows', 'Stand', 60000, $fixed)], ['key' => ['division_id'], 'readonly' => true, 'nolog' => true]),
			self::part('ic_member', 'Spelers van een ploeg', $p, [self::ref('team', 'Ploeg', $p), self::ref('player', 'Lid', 'player')], ['key' => ['team', 'player'], 'nolog' => true]),
			self::part('ic_pick', 'Opstelling', $p, [
				self::ref('match', 'Wedstrijd', 'ic_match'),
				self::ref('player', 'Lid', 'player'),
				['name' => 'reply', 'type' => 'choice', 'label' => 'Kan spelen', 'options' => [['yes', 'Ja'], ['maybe', 'Misschien'], ['no', 'Nee']]],
				self::text('note', 'Bericht', 200),
				['name' => 'picked', 'type' => 'bool', 'label' => 'Speelt', 'default' => false],
				['name' => 'position', 'type' => 'int', 'label' => 'Plaats', 'min' => 1, 'max' => 12],
				['name' => 'answer', 'type' => 'choice', 'label' => 'Bevestigd', 'options' => [['yes', 'Ja'], ['no', 'Nee']]],
			], ['key' => ['match', 'player'], 'nolog' => true]),
			self::part('ic_live', 'Live stand', $p, [
				self::ref('match', 'Wedstrijd', 'ic_match'),
				['name' => 'number', 'type' => 'int', 'label' => 'Partij', 'required' => true, 'once' => true, 'min' => 1, 'max' => 30],
				self::text('ours', 'Speler van ons', 120, ['required' => true]),
				self::text('theirs', 'Tegenstander', 120),
				['name' => 'best', 'type' => 'int', 'label' => 'Beste van', 'min' => 3, 'max' => 7, 'default' => 5],
				self::text('points', 'Punten', 400),
			], ['key' => ['match', 'number'], 'readonly' => true, 'nolog' => true]),
			self::part('ic_points', 'Punten bij de federatie', $p, [
				self::ref('player', 'Lid', 'player'),
				['name' => 'date', 'type' => 'date', 'label' => 'Datum', 'required' => true, 'once' => true],
				['name' => 'points', 'type' => 'int', 'label' => 'Punten', 'required' => true],
				self::text('ranking', 'Klassement', 5),
			], ['key' => ['player', 'date'], 'readonly' => true, 'nolog' => true]),
		];
	}

	private static function follow(): array {
		$stars = static fn (string $name, string $label): array => ['name' => $name, 'type' => 'int', 'label' => $label . ' (1 tot 5)', 'min' => 1, 'max' => 5];
		$shared = ['name' => 'shared', 'type' => 'bool', 'label' => 'De speler en de ouders mogen dit zien', 'default' => false];
		$player = ['name' => 'player', 'type' => 'ref', 'label' => 'Speler', 'part' => 'player', 'required' => true, 'once' => true];
		return [
			self::part('assessment', 'Opvolging', null, [
				$player,
				['name' => 'day', 'type' => 'date', 'label' => 'Datum', 'required' => true],
				self::text('author', 'Door', 80, ['readonly' => true]),
				$stars('technique', 'Techniek'), $stars('physical', 'Fysiek'), $stars('mental', 'Mentaal'), $stars('behaviour', 'Gedrag'),
				self::text('strengths', 'Wat gaat goed?', 2000, ['long' => true]),
				self::text('next', 'Waar werken we aan?', 2000, ['long' => true]),
				$shared,
			], ['strict' => true]),
			self::part('goal', 'Doelen', 'assessment', [
				$player,
				self::text('title', 'Doel', 120, ['required' => true]),
				['name' => 'target_date', 'type' => 'date', 'label' => 'Tegen'],
				['name' => 'status', 'type' => 'choice', 'label' => 'Stand', 'required' => true, 'default' => 'open', 'options' => [['open', 'Bezig'], ['achieved', 'Gehaald'], ['dropped', 'Gestopt']]],
				self::text('note', 'Uitleg', 1000, ['long' => true]),
				$shared,
			], ['strict' => true]),
			self::part('injury', 'Blessures', null, [
				$player,
				self::text('what', 'Blessure', 200, ['required' => true]),
				['name' => 'start_date', 'type' => 'date', 'label' => 'Sinds', 'required' => true],
				['name' => 'expected_return', 'type' => 'date', 'label' => 'Verwacht terug', 'after' => 'start_date'],
				['name' => 'training', 'type' => 'choice', 'label' => 'Trainen', 'required' => true, 'default' => 'no', 'options' => [['no', 'Niet trainen'], ['adapted', 'Aangepast trainen'], ['full', 'Alles mag weer']]],
				['name' => 'status', 'type' => 'choice', 'label' => 'Stand', 'required' => true, 'default' => 'active', 'options' => [['active', 'Geblesseerd'], ['recovered', 'Hersteld']]],
				self::text('notes', 'Nota', 2000, ['long' => true]),
				['name' => 'consent', 'type' => 'bool', 'label' => 'De speler (of een ouder, bij een minderjarige) vindt goed dat de club dit bijhoudt', 'default' => false],
			], ['strict' => true]),
		];
	}
}
