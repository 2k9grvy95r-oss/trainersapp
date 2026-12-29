<?php
declare(strict_types=1);
namespace OCA\TtcClub\Controller;

use OCA\TtcClub\AppInfo\Application;
use OCA\TtcClub\Service\Store;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http\Attribute\AnonRateLimit;
use OCP\AppFramework\Http\Attribute\FrontpageRoute;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\Attribute\PublicPage;
use OCP\AppFramework\Http\JSONResponse;
use OCP\IRequest;

/** What everybody may read, without logging in: the website of the club asks for it. */
class PublicController extends Controller {
	/** Only these fields go out. A new field of the app stays inside until it is added here. */
	private const ACTIVITY = ['title', 'starts_on', 'ends_on', 'every_weeks', 'start_time', 'end_time', 'location', 'details'];

	public function __construct(IRequest $request, private Store $store) {
		parent::__construct(Application::ID, $request);
	}

	/** The activities that are ticked as public and are not over yet. */
	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 60, period: 60)]
	#[FrontpageRoute(verb: 'GET', url: '/public/activities')]
	public function activities(): JSONResponse {
		$now = (new \DateTimeImmutable('now', new \DateTimeZone('Europe/Brussels')))->format('Y-m-d');
		$out = [];
		foreach (empty($this->store->part('club_activity')['enabled']) ? [] : $this->store->records('club_activity') as $r) {
			$a = $r['data'];
			$last = $a['ends_on'] ?? (empty($a['every_weeks']) ? $a['starts_on'] : '9999');
			if ($r['deleted_at'] === null && ($a['public'] ?? false) === true && $last >= $now) {
				$out[] = array_combine(self::ACTIVITY, array_map(static fn (string $f) => $a[$f] ?? null, self::ACTIVITY));
			}
		}
		usort($out, static fn (array $a, array $b) => [$a['starts_on'], $a['title']] <=> [$b['starts_on'], $b['title']]);
		return new JSONResponse(['activities' => $out]);
	}
}
