<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

use OCP\IConfig;
use OCP\IRequest;
use OCP\IUserSession;

/**
 * French and English. The texts are written in Dutch; js/words-fr.js and js/words-en.js hold the others, for the pages and for what the
 * server sends by itself (a message on a phone, a mail). See js/lang.js. What people type stays as it is.
 */
class Words {
	public const ALL = ['nl', 'fr', 'en'];
	private const DAYS = ['fr' => ['zondag' => 'dimanche', 'maandag' => 'lundi', 'dinsdag' => 'mardi', 'woensdag' => 'mercredi', 'donderdag' => 'jeudi', 'vrijdag' => 'vendredi', 'zaterdag' => 'samedi'],
		'en' => ['zondag' => 'Sunday', 'maandag' => 'Monday', 'dinsdag' => 'Tuesday', 'woensdag' => 'Wednesday', 'donderdag' => 'Thursday', 'vrijdag' => 'Friday', 'zaterdag' => 'Saturday']];
	private const MONTHS = ['fr' => ['januari' => 'janvier', 'februari' => 'février', 'maart' => 'mars', 'april' => 'avril', 'mei' => 'mai', 'juni' => 'juin', 'juli' => 'juillet', 'augustus' => 'août', 'september' => 'septembre', 'oktober' => 'octobre', 'november' => 'novembre', 'december' => 'décembre'],
		'en' => ['januari' => 'January', 'februari' => 'February', 'maart' => 'March', 'april' => 'April', 'mei' => 'May', 'juni' => 'June', 'juli' => 'July', 'augustus' => 'August', 'september' => 'September', 'oktober' => 'October', 'november' => 'November', 'december' => 'December']];
	/** @var array<string, array<string, string>> */
	private array $words = [];
	/** @var array<string, list<array{string, string, list<int>}>> */
	private array $shapes = [];

	public function __construct(private IRequest $request, private IUserSession $session, private IConfig $config) {
	}

	/** What the visitor chose, else the language of their account, else that of the phone or computer. */
	public function lang(): string {
		$own = (string)($this->request->getCookie('ttc_lang') ?? '');
		if (in_array($own, self::ALL, true)) {
			return $own;
		}
		$uid = $this->session->getUser()?->getUID();
		$like = [$uid === null ? '' : $this->config->getUserValue($uid, 'core', 'lang'), ...explode(',', $this->request->getHeader('Accept-Language'))];
		foreach ($like as $l) {
			$l = strtolower(substr(trim($l), 0, 2));
			if (in_array($l, self::ALL, true)) {
				return $l;
			}
		}
		return 'nl';
	}

	private function words(string $lang): array {
		if (!isset($this->words[$lang])) {
			$file = in_array($lang, ['fr', 'en'], true) ? (string)file_get_contents(dirname(__DIR__, 2) . "/js/words-$lang.js") : '';
			$this->words[$lang] = $file === '' ? [] : json_decode(substr($file, (int)strpos($file, '= {') + 2), true) ?? [];
		}
		return $this->words[$lang];
	}

	/** A date as the server writes it: "donderdag 7 januari". */
	private static function days(string $text, string $lang): string {
		return preg_replace_callback('/\b(zondag|maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag) (\d{1,2}) (januari|februari|maart|april|mei|juni|juli|augustus|september|oktober|november|december)\b( om (?=\d))?/i', static function (array $m) use ($lang): string {
			$day = self::DAYS[$lang][strtolower($m[1])];
			return (ctype_upper($m[1][0]) ? ucfirst($day) : $day) . ' ' . $m[2] . ' ' . self::MONTHS[$lang][strtolower($m[3])] . (isset($m[4]) ? ['fr' => ' à ', 'en' => ' at '][$lang] : '');
		}, $text) ?? $text;
	}

	/** A text of the server in this language; one with names or numbers in it is recognised by its shape. */
	public function in(string $text, string $lang): string {
		if (!isset(self::DAYS[$lang])) {
			return $text;
		}
		$words = $this->words($lang);
		if (isset($words[$text])) {
			return $words[$text];
		}
		if (!isset($this->shapes[$lang])) {
			$this->shapes[$lang] = [];
			$keys = array_filter(array_map('strval', array_keys($words)), static fn (string $k) => preg_match('/\{\d\}/', $k) && mb_strlen(trim(preg_replace('/\{\d\}/', '', $k))) > 8);
			usort($keys, static fn (string $a, string $b) => mb_strlen($b) <=> mb_strlen($a));
			foreach ($keys as $k) {
				$at = [];
				$re = '';
				foreach (preg_split('/(\{\d\})/', $k, -1, PREG_SPLIT_DELIM_CAPTURE) as $p) {
					$re .= preg_match('/^\{(\d)\}$/', $p, $m) ? '(.+?)' : preg_quote($p, '/');
					isset($m[1]) && $at[] = (int)$m[1];
					$m = [];
				}
				$this->shapes[$lang][] = ["/^$re$/su", $k, $at];
			}
		}
		foreach ($this->shapes[$lang] as [$re, $k, $at]) {
			if (preg_match($re, $text, $m)) {
				$fill = [];
				foreach ($at as $i => $n) {
					$fill['{' . $n . '}'] = $words[$m[$i + 1]] ?? $m[$i + 1];
				}
				return self::days(strtr($words[$k], $fill), $lang);
			}
		}
		return self::days($text, $lang);
	}

	/** The script with the words, for a page in this language. @return list<string> */
	public static function scripts(string $lang): array {
		return $lang === 'nl' ? ['js/lang.js'] : ["js/words-$lang.js", 'js/lang.js'];
	}

	/** The same for the pages of the board and the widget, which show more. @return list<string> */
	public function board(): array {
		$lang = $this->lang();
		return $lang === 'nl' ? ['lang'] : ["words-$lang", "words-board-$lang", 'lang'];
	}
}
