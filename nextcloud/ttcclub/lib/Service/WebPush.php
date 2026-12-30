<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

use OCA\TtcClub\AppInfo\Application;
use OCP\IAppConfig;
use OCP\IConfig;
use OCP\IURLGenerator;

/**
 * Messages to a browser or an app on the home screen (RFC 8030, 8188, 8291 and 8292). The text is encrypted for that one phone:
 * Apple, Google or Mozilla pass it on and cannot read it. No account with them is needed.
 */
class WebPush {
	private const HOSTS = '/^(web\.push\.apple\.com|[a-z0-9-]+\.push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9.-]+\.notify\.windows\.com)$/';
	/** What comes before the 65 bytes of a public key on P-256 in a PEM file. */
	private const DER = '3059301306072a8648ce3d020106082a8648ce3d030107034200';

	public function __construct(private IAppConfig $config, private IConfig $system, private IURLGenerator $urls) {
	}

	public static function b64(string $s): string {
		return rtrim(strtr(base64_encode($s), '+/', '-_'), '=');
	}

	public static function bytes(string $s): string {
		return (string)base64_decode(strtr($s, '-_', '+/'), true);
	}

	/** Only the services of the browsers: this server must not be made to call any other address. */
	public function known(string $endpoint): bool {
		$u = parse_url($endpoint);
		if (!is_array($u) || isset($u['user']) || strlen($endpoint) > 1000) {
			return false;
		}
		$test = $this->system->getSystemValueString('ttcclub_push_url');
		return ($test !== '' && str_starts_with($endpoint, $test)) || (($u['scheme'] ?? '') === 'https' && !isset($u['port']) && preg_match(self::HOSTS, $u['host'] ?? '') === 1);
	}

	/** @throws \InvalidArgumentException */
	public static function check(string $p256dh, string $auth): void {
		$key = self::bytes($p256dh);
		if (strlen($key) !== 65 || $key[0] !== "\x04" || strlen(self::bytes($auth)) !== 16 || openssl_pkey_get_public(self::pem($key)) === false) {
			throw new \InvalidArgumentException('Dit toestel gaf geen geldige sleutel. Probeer opnieuw.');
		}
	}

	private static function pem(string $raw): string {
		return "-----BEGIN PUBLIC KEY-----\n" . chunk_split(base64_encode(hex2bin(self::DER) . $raw), 64, "\n") . "-----END PUBLIC KEY-----\n";
	}

	/** @return array{0: \OpenSSLAsymmetricKey, 1: string} a new key pair, the public half as 65 bytes */
	private static function pair(?string $pem = null): array {
		$key = $pem === null ? openssl_pkey_new(['curve_name' => 'prime256v1', 'private_key_type' => OPENSSL_KEYTYPE_EC]) : openssl_pkey_get_private($pem);
		if ($key === false) {
			throw new \RuntimeException('OpenSSL cannot make a key: ' . openssl_error_string());
		}
		$ec = openssl_pkey_get_details($key)['ec'];
		return [$key, "\x04" . str_pad($ec['x'], 32, "\0", STR_PAD_LEFT) . str_pad($ec['y'], 32, "\0", STR_PAD_LEFT)];
	}

	/** The key of this club, made once. */
	private function own(): array {
		$pem = $this->config->getValueString(Application::ID, 'push_key');
		if ($pem === '') {
			openssl_pkey_export(self::pair()[0], $pem);
			$this->config->setValueString(Application::ID, 'push_key', $pem, sensitive: true);
		}
		return self::pair($pem);
	}

	public function key(): string {
		return self::b64($this->own()[1]);
	}

	/** Says who sends: a signature that holds half a day. */
	private function vapid(string $endpoint): string {
		[$key, $public] = $this->own();
		$u = parse_url($endpoint);
		$site = $this->urls->getAbsoluteURL('/');
		$body = self::b64('{"typ":"JWT","alg":"ES256"}') . '.' . self::b64(json_encode(['aud' => $u['scheme'] . '://' . $u['host'] . (isset($u['port']) ? ':' . $u['port'] : ''), 'exp' => time() + 43200, 'sub' => $site], JSON_UNESCAPED_SLASHES));
		openssl_sign($body, $der, $key, OPENSSL_ALGO_SHA256);
		// From DER to the two numbers of 32 bytes.
		$r = substr($der, 4, ord($der[3]));
		$s = substr($der, 6 + strlen($r));
		$raw = str_pad(ltrim($r, "\0"), 32, "\0", STR_PAD_LEFT) . str_pad(ltrim($s, "\0"), 32, "\0", STR_PAD_LEFT);
		return 'vapid t=' . $body . '.' . self::b64($raw) . ', k=' . self::b64($public);
	}

	private static function seal(string $text, string $theirs, string $auth): string {
		[$key, $ours] = self::pair();
		$shared = openssl_pkey_derive(openssl_pkey_get_public(self::pem($theirs)), $key, 32);
		if ($shared === false) {
			throw new \RuntimeException('OpenSSL cannot derive a key');
		}
		$salt = random_bytes(16);
		$secret = hash_hkdf('sha256', str_pad($shared, 32, "\0", STR_PAD_LEFT), 32, "WebPush: info\0" . $theirs . $ours, $auth);
		$cek = hash_hkdf('sha256', $secret, 16, "Content-Encoding: aes128gcm\0", $salt);
		$nonce = hash_hkdf('sha256', $secret, 12, "Content-Encoding: nonce\0", $salt);
		$sealed = openssl_encrypt($text . "\x02", 'aes-128-gcm', $cek, OPENSSL_RAW_DATA, $nonce, $tag);
		return $salt . pack('N', 4096) . chr(65) . $ours . $sealed . $tag;
	}

	/** What is sent for one message to one phone. @param array{endpoint: string, p256dh: string, auth: string} $to */
	public function request(array $to, array $note): array {
		return ['headers' => ['Content-Type' => 'application/octet-stream', 'Content-Encoding' => 'aes128gcm', 'TTL' => '86400', 'Urgency' => 'high', 'Authorization' => $this->vapid($to['endpoint'])],
			'body' => self::seal(json_encode($note, JSON_UNESCAPED_UNICODE), self::bytes($to['p256dh']), self::bytes($to['auth'])), 'timeout' => 8, 'http_errors' => false, 'allow_redirects' => false];
	}
}
