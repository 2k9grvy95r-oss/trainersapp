<?php
declare(strict_types=1);
namespace OCA\TtcClub\Notification;

use OCA\TtcClub\AppInfo\Application;
use OCA\TtcClub\Service\Words;
use OCP\IURLGenerator;
use OCP\Notification\INotification;
use OCP\Notification\INotifier;
use OCP\Notification\UnknownNotificationException;

/** The words of what Club tells somebody with an account here. */
class Notifier implements INotifier {
	public function __construct(private IURLGenerator $urls, private Words $words) {
	}

	public function getID(): string {
		return Application::ID;
	}

	public function getName(): string {
		return 'Club';
	}

	public function prepare(INotification $n, string $languageCode): INotification {
		if ($n->getApp() !== Application::ID) {
			throw new UnknownNotificationException();
		}
		$v = $n->getSubjectParameters();
		$to = fn (string $text): string => $this->words->in($text, strtolower(substr($languageCode, 0, 2)));
		match ($n->getSubject()) {
			'chat' => $n->setParsedSubject($v['title'])->setParsedMessage($v['name'] . ': ' . $v['text']),
			'report' => $n->setParsedSubject($to('Iemand meldde een bericht in de chat')),
			'plain' => $n->setParsedSubject($to($v['title']))->setParsedMessage($to($v['text'])),
			default => throw new UnknownNotificationException(),
		};
		return $n->setIcon($this->urls->getAbsoluteURL($this->urls->imagePath(Application::ID, 'app-dark.svg')));
	}
}
