<?php
declare(strict_types=1);
namespace OCA\TtcClub\Controller;

use OCA\TtcClub\AppInfo\Application;
use OCA\TtcClub\Service\Words;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http\Attribute\FrontpageRoute;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\TemplateResponse;
use OCP\IRequest;
use OCP\Util;

class PageController extends Controller {
	public function __construct(IRequest $request, private Words $words) {
		parent::__construct(Application::ID, $request);
	}

	#[NoAdminRequired]
	#[NoCSRFRequired]
	#[FrontpageRoute(verb: 'GET', url: '/')]
	public function index(): TemplateResponse {
		foreach ($this->words->board() as $file) {
			Util::addScript(Application::ID, $file);
		}
		Util::addScript(Application::ID, 'tiles');
		Util::addScript(Application::ID, 'coda');
		Util::addScript(Application::ID, 'score');
		Util::addScript(Application::ID, 'chat');
		Util::addScript(Application::ID, 'order');
		Util::addScript(Application::ID, 'more');
		Util::addScript(Application::ID, 'events');
		Util::addScript(Application::ID, 'lineup');
		Util::addScript(Application::ID, 'tour');
		Util::addScript(Application::ID, 'club');
		Util::addScript(Application::ID, 'vendor/film');
		Util::addScript(Application::ID, 'run');
		Util::addScript(Application::ID, 'rate');
		Util::addScript(Application::ID, 'drills');
		Util::addScript(Application::ID, 'away');
		Util::addScript(Application::ID, 'entry');
		Util::addScript(Application::ID, 'join');
		Util::addScript(Application::ID, 'trainers');
		Util::addScript(Application::ID, 'people');
		Util::addScript(Application::ID, 'figures');
		Util::addScript(Application::ID, 'sport');
		Util::addScript(Application::ID, 'main', 'coda');
		Util::addStyle(Application::ID, 'main');
		Util::addStyle(Application::ID, 'widget');
		Util::addStyle(Application::ID, 'score');
		Util::addStyle(Application::ID, 'chat');
		Util::addStyle(Application::ID, 'order');
		Util::addStyle(Application::ID, 'more');
		Util::addStyle(Application::ID, 'club');
		Util::addStyle(Application::ID, 'drills');
		Util::addStyle(Application::ID, 'run');
		Util::addStyle(Application::ID, 'rate');
		Util::addStyle(Application::ID, 'figures');
		Util::addStyle(Application::ID, 'away');
		return new TemplateResponse(Application::ID, 'main');
	}
}
