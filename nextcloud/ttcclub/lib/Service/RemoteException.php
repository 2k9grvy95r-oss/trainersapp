<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

/** kind: offline | key | broken | request */
class RemoteException extends \Exception {
	public function __construct(public readonly string $kind, string $message) {
		parent::__construct($message);
	}
}
