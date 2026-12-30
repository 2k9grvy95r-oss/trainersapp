<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

use OCA\TtcClub\AppInfo\Application;
use OCP\IAppConfig;

/** When what is asked from the federation. The background job looks every five minutes whether something is due. */
class VttlPlan {
	public const KINDS = ['matches', 'points', 'games'];
	private const START = ['live' => ['every' => 15, 'before' => 30], 'matches' => ['on' => 'day', 'hour' => 2], 'points' => ['on' => 'day', 'hour' => 2], 'games' => ['on' => 'day', 'hour' => 3]];

	public function __construct(private IAppConfig $config) {
	}

	/** {live: {every: minutes, 0 = never; before: minutes before the start}, matches|points|games: {on: "day", "never" or "1" (Monday) to "7"; hour}} */
	public function get(): array {
		return array_replace_recursive(self::START, json_decode($this->config->getValueString(Application::ID, 'vttl_plan'), true) ?: []);
	}

	/** @throws \InvalidArgumentException */
	public function set(array $plan): void {
		$new = [];
		$live = is_array($plan['live'] ?? null) ? $plan['live'] : [];
		$new['live'] = ['every' => (int)($live['every'] ?? -1), 'before' => (int)($live['before'] ?? -1)];
		if (!in_array($new['live']['every'], [0, 5, 10, 15, 30, 60], true) || !in_array($new['live']['before'], [0, 15, 30, 60], true)) {
			throw new \InvalidArgumentException('Kies voor de live stand een tijd uit de lijst.');
		}
		foreach (self::KINDS as $kind) {
			$x = is_array($plan[$kind] ?? null) ? $plan[$kind] : [];
			$new[$kind] = ['on' => (string)($x['on'] ?? ''), 'hour' => (int)($x['hour'] ?? -1)];
			if (!in_array($new[$kind]['on'], ['day', 'never', '1', '2', '3', '4', '5', '6', '7'], true) || $new[$kind]['hour'] < 0 || $new[$kind]['hour'] > 23) {
				throw new \InvalidArgumentException('Kies voor elk onderdeel een dag en een uur uit de lijst.');
			}
		}
		$this->config->setValueString(Application::ID, 'vttl_plan', json_encode($new));
	}

	public static function now(): \DateTimeImmutable {
		return new \DateTimeImmutable('now', new \DateTimeZone('Europe/Brussels'));
	}

	/** Did a moment to read this pass since the last time? */
	public function due(string $kind, int $last, ?\DateTimeImmutable $now = null): bool {
		$p = $this->get()[$kind];
		if ($p['on'] === 'never') {
			return false;
		}
		$now ??= self::now();
		$at = $now->setTime($p['hour'], 0);
		if ($p['on'] !== 'day') {
			$at = $at->modify('-' . (((int)$now->format('N') - (int)$p['on'] + 7) % 7) . ' days');
		}
		if ($at > $now) {
			$at = $at->modify($p['on'] === 'day' ? '-1 day' : '-7 days');
		}
		return $last < $at->getTimestamp();
	}

	/** Is this the time to ask the score of a match? From some minutes before the start until the result is closed, on the day itself. */
	public function live(array $match, int $last, ?\DateTimeImmutable $now = null): bool {
		$p = $this->get()['live'];
		$now ??= self::now();
		if ($p['every'] === 0 || $match['date'] !== $now->format('Y-m-d') || !empty($match['final'])) {
			return false;
		}
		$from = new \DateTimeImmutable($match['date'] . ' ' . ($match['start_time'] ?? '00:00'), $now->getTimezone());
		// The job comes every five minutes, never to the second: a minute early is in time.
		return $now->getTimestamp() >= $from->getTimestamp() - 60 * $p['before'] && $now->getTimestamp() - $last >= 60 * $p['every'] - 60;
	}
}
