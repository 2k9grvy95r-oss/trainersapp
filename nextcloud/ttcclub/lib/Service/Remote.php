<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

use OCA\TtcClub\AppInfo\Application;
use OCP\Http\Client\IClientService;
use OCP\IAppConfig;
use OCP\IConfig;

/** Talks with the Tafeltennis App: only through its fixed addresses /api/link/v1/*. */
class Remote {
	public function __construct(
		private IClientService $clients,
		private IAppConfig $appConfig,
		private IConfig $config,
	) {
	}

	public function url(): string {
		return $this->appConfig->getValueString(Application::ID, 'url');
	}

	public function connected(): bool {
		return $this->url() !== '' && $this->key() !== '';
	}

	private function key(): string {
		return $this->appConfig->getValueString(Application::ID, 'key');
	}

	/** @throws \InvalidArgumentException with a text for the user */
	public static function cleanUrl(string $url, bool $allowHttp): string {
		$p = parse_url(trim($url));
		$scheme = strtolower($p['scheme'] ?? '');
		if (!is_array($p) || empty($p['host']) || isset($p['user']) || !($scheme === 'https' || ($allowHttp && $scheme === 'http'))) {
			throw new \InvalidArgumentException('Geef het adres van de app in, bijvoorbeeld https://trainersapp-eight.vercel.app');
		}
		return $scheme . '://' . $p['host'] . (isset($p['port']) ? ':' . $p['port'] : '');
	}

	/** Checks the address and the key before they are kept. */
	public function connect(string $url, string $key): array {
		$url = self::cleanUrl($url, $this->config->getSystemValueBool('allow_local_remote_servers', false));
		$key = trim($key);
		if (!preg_match('/^ttk_[0-9a-f]{64}$/', $key)) {
			throw new \InvalidArgumentException('Dit is geen geldige sleutel. Maak er een in de app bij Club, Koppeling met Nextcloud.');
		}
		$about = $this->send($url, $key, 'describe', [], 15);
		$this->appConfig->setValueString(Application::ID, 'url', $url);
		$this->appConfig->setValueString(Application::ID, 'key', $key, sensitive: true);
		return $about;
	}

	public function disconnect(): void {
		$this->appConfig->deleteKey(Application::ID, 'key');
	}

	public function call(string $action, array $body = [], int $timeout = 20): array {
		if (!$this->connected()) {
			throw new RemoteException('key', 'Er is nog geen verbinding met de app.');
		}
		return $this->send($this->url(), $this->key(), $action, $body, $timeout);
	}

	private function send(string $url, string $key, string $action, array $body, int $timeout): array {
		try {
			$res = $this->clients->newClient()->post($url . '/api/link/v1/' . $action, [
				'headers' => ['Authorization' => 'Bearer ' . $key, 'Content-Type' => 'application/json', 'Accept' => 'application/json'],
				'body' => json_encode((object)$body, JSON_THROW_ON_ERROR),
				'timeout' => $timeout,
				'connect_timeout' => 5,
				'http_errors' => false,
				'allow_redirects' => false,
			]);
		} catch (\Throwable $e) {
			throw new RemoteException('offline', 'De app is niet bereikbaar.');
		}
		$status = $res->getStatusCode();
		$json = json_decode((string)$res->getBody(), true);
		if ($status === 200 && is_array($json)) {
			return $json;
		}
		$error = is_array($json) ? (string)($json['error'] ?? '') : '';
		throw match (true) {
			$status === 401 && $error === 'key' => new RemoteException('key', 'De app aanvaardt de sleutel niet meer. Maak een nieuwe sleutel in de app en verbind opnieuw.'),
			$error === 'part_broken' => new RemoteException('broken', 'De databank van de app is gewijzigd en dit onderdeel past niet meer. Het hervat vanzelf zodra de app hersteld is.'),
			$error === 'unknown_part' => new RemoteException('broken', 'De app kent dit onderdeel niet meer.'),
			$error === 'bad_csv' => new RemoteException('csv', 'Dit bestand is geen leesbaar afschrift. Kies in je bank de uitvoer als CSV, met een kolom datum en een kolom bedrag.'),
			$error === 'bad_request' => new RemoteException('request', 'De app begreep de vraag niet.'),
			default => new RemoteException('offline', 'De app geeft tijdelijk geen geldig antwoord (code ' . $status . ').'),
		};
	}
}
