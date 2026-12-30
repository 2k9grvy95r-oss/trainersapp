<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

use OCP\Files\File;
use OCP\Files\Folder;
use OCP\Files\InvalidPathException;
use OCP\Files\IRootFolder;
use OCP\Files\Node;
use OCP\Files\NotFoundException;
use OCP\Files\NotPermittedException;
use OCP\IAppConfig;
use OCP\ITempManager;
use OCP\Lock\LockedException;

/**
 * The folder of an event or a meeting in Nextcloud, and documents made there from the club's templates. Everything goes through
 * the files of the user who asks: who may not see a folder in Bestanden does not see it here. Kept is only the number of the folder,
 * so it is found again after moving or renaming.
 */
class Documents {
	private const KEPT = ['event' => ['event_folder', 'volunteer_event', 'event', 'Dit evenement bestaat niet meer.'], 'meeting' => ['meeting_folder', 'board_meeting', 'meeting', 'Deze vergadering bestaat niet meer.']];
	/** What is made from a template: extension => [extension of the new file, content type in the file, that of the new one] */
	private const MADE = ['dotx' => ['docx', 'wordprocessingml.template.main', 'wordprocessingml.document.main'], 'docx' => ['docx', '', ''], 'xltx' => ['xlsx', 'spreadsheetml.template.main', 'spreadsheetml.sheet.main'], 'xlsx' => ['xlsx', '', ''],
		'potx' => ['pptx', 'presentationml.template.main', 'presentationml.presentation.main'], 'pptx' => ['pptx', '', ''], 'odt' => ['odt', '', ''], 'ods' => ['ods', '', ''], 'odp' => ['odp', '', ''], 'md' => ['md', '', '']];
	private const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
	private const MOST = 25000000;

	public function __construct(private IRootFolder $root, private IAppConfig $config, private ITempManager $temp, private Kit $kit, private Access $access, private Store $store) {
	}

	public static function part(string $kind): string {
		return self::KEPT[$kind][1] ?? '';
	}

	/** Runs $f, and says it plainly when Nextcloud does not allow it. */
	private static function files(callable $f): mixed {
		try {
			return $f();
		} catch (NotFoundException) {
			throw new \InvalidArgumentException('Deze map of dit bestand is er niet meer, of je hebt er geen toegang toe.');
		} catch (NotPermittedException|InvalidPathException) {
			throw new \InvalidArgumentException('Je mag in deze map niets toevoegen.');
		} catch (LockedException) {
			throw new \InvalidArgumentException('Dit bestand is nu in gebruik. Probeer het zo opnieuw.');
		}
	}

	private function home(): Folder {
		return $this->root->getUserFolder($this->access->uid());
	}

	private function node(int $id): ?Node {
		return $id > 0 ? $this->home()->getFirstNodeById($id) : null;
	}

	private function folder(int $id): Folder {
		$n = $id === 0 ? $this->home() : $this->node($id);
		return $n instanceof Folder ? $n : throw new NotFoundException();
	}

	private function path(Node $n): string {
		return trim((string)$this->home()->getRelativePath($n->getPath()), '/');
	}

	private static function sorted(array $list): array {
		usort($list, static fn (array $a, array $b) => strnatcasecmp($a['name'], $b['name']));
		return $list;
	}

	/** To choose a folder: what is in this one. 0 = the top. */
	public function browse(int $id): array {
		return self::files(function () use ($id) {
			$f = $this->folder($id);
			$path = $this->path($f);
			$in = [];
			foreach ($f->getDirectoryListing() as $n) {
				if ($n instanceof Folder && !str_starts_with($n->getName(), '.')) {
					$in[] = ['id' => $n->getId(), 'name' => $n->getName()];
				}
			}
			return ['id' => $path === '' ? 0 : $f->getId(), 'path' => $path, 'up' => $path === '' ? null : (str_contains($path, '/') ? $f->getParent()->getId() : 0), 'make' => $f->isCreatable(), 'folders' => self::sorted($in)];
		});
	}

	private function kept(string $kind, string $id): int {
		[$part, $of, , $gone] = self::KEPT[$kind];
		$this->kit->there($of, $id, $gone);
		foreach ($this->kit->live($part) as $r) {
			if ($r['data'][self::KEPT[$kind][2]] === $id) {
				return (int)$r['data']['file'];
			}
		}
		return 0;
	}

	/** What stands in the folder of this event or meeting. */
	public function look(string $kind, string $id): array {
		$file = $this->kept($kind, $id);
		$out = ['folder' => null, 'gone' => false, 'files' => [], 'templates' => $this->config->getValueInt('ttcclub', 'templates') > 0, 'admin' => $this->access->admin()];
		if ($file === 0) {
			return $out;
		}
		$f = $this->node($file);
		if (!$f instanceof Folder) {
			return ['gone' => true] + $out;
		}
		return self::files(function () use ($f, $out) {
			foreach ($f->getDirectoryListing() as $n) {
				if (!str_starts_with($n->getName(), '.')) {
					$out['files'][] = ['id' => $n->getId(), 'name' => $n->getName(), 'folder' => $n instanceof Folder, 'at' => $n->getMTime() * 1000];
				}
			}
			$out['files'] = self::sorted($out['files']);
			return ['folder' => ['id' => $f->getId(), 'path' => $this->path($f), 'make' => $f->isCreatable()]] + $out;
		});
	}

	private static function name(string $name): string {
		$name = trim((string)preg_replace(['~[/\\\\<>:"|?*\x00-\x1f\x7f]+~u', '~\s+~u'], ' ', $name), " .\t");
		return $name === '' ? throw new \InvalidArgumentException('Geef een naam.') : mb_substr($name, 0, 150);
	}

	/** The folder to use from now on: this one, or a new one in it. 0 without a name = none any more. */
	public function choose(string $kind, string $id, int $file, string $make, string $who): void {
		$this->kept($kind, $id);
		$file = self::files(function () use ($file, $make) {
			if ($file === 0 && $make === '') {
				return 0;
			}
			$f = $this->folder($file);
			if ($make === '') {
				return $f->getId();
			}
			$name = self::name($make);
			$there = $f->nodeExists($name) ? $f->get($name) : $f->newFolder($name);
			return $there instanceof Folder ? $there->getId() : throw new \InvalidArgumentException('Er is al een bestand met deze naam.');
		});
		[$part, , $field] = self::KEPT[$kind];
		$this->kit->write($part, Fields::keyId([$field], [$field => $id]), static fn () => [$field => $id, 'file' => $file], $who);
	}

	/** Where the templates are; only for administrators. */
	public function setTemplates(int $file): void {
		if (!$this->access->admin()) {
			throw new \InvalidArgumentException('Alleen een beheerder kiest de map met sjablonen.');
		}
		$this->config->setValueInt('ttcclub', 'templates', self::files(fn () => $this->folder($file)->getId()));
	}

	private function templateFolder(): Folder {
		$f = $this->node($this->config->getValueInt('ttcclub', 'templates'));
		return $f instanceof Folder ? $f : throw new \InvalidArgumentException('Je hebt geen toegang tot de map met sjablonen.');
	}

	/** @return list<array{id: int, name: string, in: string}> */
	public function templates(): array {
		return self::files(function () {
			$out = [];
			$walk = function (Folder $f, string $in, int $deep) use (&$walk, &$out): void {
				foreach ($f->getDirectoryListing() as $n) {
					if ($n instanceof Folder && $deep < 4 && !str_starts_with($n->getName(), '.')) {
						$walk($n, ltrim($in . ' / ' . $n->getName(), ' /'), $deep + 1);
					} elseif ($n instanceof File && isset(self::MADE[strtolower($n->getExtension())]) && !str_starts_with($n->getName(), '~') && count($out) < 500) {
						$out[] = ['id' => $n->getId(), 'name' => $n->getName(), 'in' => $in];
					}
				}
			};
			$walk($this->templateFolder(), '', 0);
			usort($out, static fn (array $a, array $b) => strnatcasecmp($a['in'] . '/' . $a['name'], $b['in'] . '/' . $b['name']));
			return $out;
		});
	}

	private function template(int $id): File {
		$f = $this->node($id);
		if (!$f instanceof File || !str_starts_with($f->getPath(), $this->templateFolder()->getPath() . '/') || !isset(self::MADE[strtolower($f->getExtension())])) {
			throw new \InvalidArgumentException('Dit sjabloon is er niet meer.');
		}
		return $f->getSize() <= self::MOST ? $f : throw new \InvalidArgumentException('Dit sjabloon is te groot.');
	}

	/** Opens the text of a Word file, for $f to read or change. @return array{0: mixed, 1: string} what $f gave, and the file as it is then */
	private function word(string $raw, callable $f, string $from = '', string $to = ''): array {
		$path = $this->temp->getTemporaryFile('.zip');
		file_put_contents($path, $raw);
		$zip = new \ZipArchive();
		if ($zip->open($path) !== true) {
			throw new \InvalidArgumentException('Dit sjabloon kan niet gelezen worden.');
		}
		$got = null;
		$size = $zip->statName('word/document.xml')['size'] ?? 0;
		$xml = $size > 0 && $size < self::MOST ? (string)$zip->getFromName('word/document.xml') : '';
		if ($xml !== '' && !str_contains($xml, '<!DOCTYPE')) {
			$doc = new \DOMDocument();
			if (@$doc->loadXML($xml, LIBXML_NONET)) {
				$x = new \DOMXPath($doc);
				$x->registerNamespace('w', self::W);
				$got = $f($doc, $x);
				$zip->addFromString('word/document.xml', (string)$doc->saveXML());
			}
		}
		if ($from !== '') {
			$zip->addFromString('[Content_Types].xml', str_replace($from, $to, (string)$zip->getFromName('[Content_Types].xml')));
		}
		$zip->close();
		return [$got, (string)file_get_contents($path)];
	}

	/** The places to fill in: controls with a title, as Nextcloud Office asks them too. @return list<\DOMElement> */
	private static function places(\DOMXPath $x): array {
		return iterator_to_array($x->query('//w:sdt[w:sdtPr/w:alias][w:sdtContent//w:t][not(w:sdtPr/*[local-name()="checkbox" or local-name()="dropDownList" or local-name()="comboBox" or local-name()="picture" or local-name()="date"])]'), false);
	}

	/** @return list<array{title: string, value: string}> the questions of a template, with what Club knows already */
	public function questions(string $kind, string $id, int $template): array {
		$this->kept($kind, $id);
		$t = self::files(fn () => $this->template($template));
		if (!in_array(strtolower($t->getExtension()), ['docx', 'dotx'], true)) {
			return [];
		}
		[$titles] = $this->word(self::files(fn () => $t->getContent()), static fn (\DOMDocument $d, \DOMXPath $x) => array_map(static fn (\DOMElement $e) => (string)$x->evaluate('string(w:sdtPr/w:alias/@w:val)', $e), self::places($x)));
		$known = $this->known($kind, $id);
		return array_map(static fn (string $title) => ['title' => $title, 'value' => self::guess($title, $known)], array_slice($titles ?? [], 0, 200));
	}

	/** Makes the document. @param list<string> $answers in the order of the questions */
	public function make(string $kind, string $id, int $template, string $name, array $answers): array {
		$file = $this->kept($kind, $id);
		return self::files(function () use ($file, $template, $name, $answers) {
			$to = $this->folder($file ?: -1);
			$t = $this->template($template);
			[$ext, $from, $type] = self::MADE[$is = strtolower($t->getExtension())];
			$raw = $t->getContent();
			if (in_array($is, ['docx', 'dotx'], true)) {
				[, $raw] = $this->word($raw, static function (\DOMDocument $doc, \DOMXPath $x) use ($answers): void {
					foreach (self::places($x) as $n => $e) {
						$text = trim((string)preg_replace('/[^\P{C}\n]+/u', '', str_replace("\r", '', is_string($answers[$n] ?? null) ? mb_substr($answers[$n], 0, 5000) : '')));
						if ($text !== '') {
							self::fill($doc, $x, $e, $text);
						}
					}
				}, $from, $type);
			} elseif ($from !== '') {
				[, $raw] = $this->word($raw, static fn () => null, $from, $type);
			}
			$name = self::name($name);
			$made = $to->newFile($to->getNonExistingName("$name.$ext"), $raw);
			return ['id' => $made->getId(), 'name' => $made->getName()];
		});
	}

	private static function fill(\DOMDocument $doc, \DOMXPath $x, \DOMElement $e, string $text): void {
		$all = iterator_to_array($x->query('w:sdtContent//w:t', $e), false);
		$t = array_shift($all);
		foreach ($all as $more) {
			$more->parentNode->removeChild($more);
		}
		foreach ($x->query('w:sdtPr/w:showingPlcHdr', $e) as $hint) {
			$hint->parentNode->removeChild($hint);
		}
		foreach (explode("\n", $text) as $n => $line) {
			$new = $doc->createElementNS(self::W, 'w:t');
			$new->setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
			$new->appendChild($doc->createTextNode($line));
			if ($n > 0) {
				$t->parentNode->insertBefore($doc->createElementNS(self::W, 'w:br'), $t);
			}
			$t->parentNode->insertBefore($new, $t);
		}
		$t->parentNode->removeChild($t);
	}

	/** What Club knows of this event or meeting, for in a document. */
	private function known(string $kind, string $id): array {
		$d = $this->kit->there(self::part($kind), $id, self::KEPT[$kind][3])['data'];
		$date = static fn (?string $x) => $x ? implode('/', array_reverse(explode('-', $x))) : '';
		$out = ['title' => $d['title'], 'today' => date('d/m/Y'), 'me' => $this->access->name()];
		if ($kind === 'meeting') {
			$points = array_filter($this->kit->live('board_agenda_item'), static fn (array $r) => $r['data']['meeting'] === $id);
			usort($points, static fn (array $a, array $b) => ($a['data']['sort'] ?? 0) <=> ($b['data']['sort'] ?? 0));
			$there = $this->store->part('board_attendance');
			$people = array_column(array_column($there['fields'] ?? [], 'options', 'name')['person'] ?? [], 1, 0);
			$at = [];
			foreach ($this->kit->live('board_attendance') as $r) {
				if ($r['data']['meeting'] === $id) {
					$at[(string)$r['data']['status']][] = (string)($people[$r['data']['person']] ?? '');
				}
			}
			$list = static fn (callable $f) => implode("\n", array_filter(array_map($f, array_keys($points), $points)));
			return $out + ['day' => $date($d['meeting_date']), 'time' => (string)($d['start_time'] ?? ''), 'place' => (string)($d['location'] ?? ''), 'present' => implode(', ', array_filter($at['present'] ?? [])), 'excused' => implode(', ', array_filter($at['excused'] ?? [])), 'notes' => (string)($d['notes'] ?? ''),
				'agenda' => $list(static fn (int $n, array $p) => ($n + 1) . '. ' . $p['data']['title']), 'decisions' => $list(static fn (int $n, array $p) => ($p['data']['decision'] ?? '') === '' ? '' : ($n + 1) . '. ' . $p['data']['title'] . ': ' . $p['data']['decision'])];
		}
		$tasks = $this->kit->byId('volunteer_task');
		$who = [];
		foreach ($this->kit->live('volunteer_signup') as $r) {
			if ($r['data']['event'] === $id) {
				$who[(string)($tasks[$r['data']['task']]['data']['name'] ?? '')][] = (string)$r['data']['name'];
			}
		}
		$out += ['day' => $date($d['starts_on']), 'manager' => (string)($d['manager'] ?? ''), 'tasks' => array_map(static fn (array $x) => implode(', ', array_unique($x)), $who), 'helpers' => array_values(array_unique(array_merge(...array_values($who) ?: [[]]))),
			'good' => self::lines($d['eval_strengths'] ?? ''), 'better' => self::lines($d['eval_improvements'] ?? '')];
		$money = $this->store->part('fin_category');
		if ($money !== null && $this->access->level($money) !== 'none') {
			$sum = ['income' => 0, 'expense' => 0];
			$costs = [];
			$n = 0;
			foreach (['fin_entry', 'fin_move'] as $part) {
				foreach ($this->kit->live($part) as $r) {
					if (($r['data']['event'] ?? null) === $id) {
						$n++;
						$sum[$r['data']['kind']] += $r['data']['amount_cents'];
						if ($r['data']['kind'] === 'expense') {
							$costs[] = $r['data']['description'] . ' ' . self::euro($r['data']['amount_cents']);
						}
					}
				}
			}
			if ($n > 0) {
				$out += ['income' => self::euro($sum['income']), 'expense' => self::euro($sum['expense']), 'result' => self::euro($sum['income'] - $sum['expense']), 'costs' => implode(', ', array_slice($costs, 0, 40))];
			}
		}
		return $out;
	}

	private static function euro(int $cents): string {
		return number_format($cents / 100, 2, ',', '.');
	}

	/** @return list<string> */
	private static function lines(string $text): array {
		return array_values(array_filter(array_map(static fn (string $x) => trim($x, " \t-•*"), preg_split('/\R/u', $text) ?: []), static fn (string $x) => $x !== ''));
	}

	/** What fits a question, by the words in it; empty when nothing surely does. */
	public static function guess(string $title, array $k): string {
		$t = mb_strtolower($title);
		$has = static fn (string $re) => preg_match("/$re/u", $t) === 1;
		$nth = static fn (array $list) => preg_match('/(\d+)\D*$/', $t, $m) ? ($list[(int)$m[1] - 1] ?? '') : implode("\n", $list);
		if ($has('^wie deed ')) {
			foreach ($k['tasks'] ?? [] as $task => $names) {
				$task = mb_strtolower((string)$task);
				if ($task !== '' && (str_contains($t, $task) || (preg_match('/^wie deed (?:de |het )?([\p{L}-]+)/u', $t, $m) && str_contains($task, $m[1])))) {
					return $names;
				}
			}
			return '';
		}
		return match (true) {
			$has('datum van (deze evaluatie|dit (verslag|document))|datum van vandaag') => $k['today'],
			$has('^datum') => $k['day'] ?? '',
			$has('die dit invult|opgemaakt door|ingevuld door') => $k['me'],
			$has('verantwoordelijke') => $k['manager'] ?? '',
			$has('^(naam van het evenement|evenement|activiteit|titel|onderwerp|vergadering)\b') => $k['title'],
			$has('^(plaats|locatie)\b') => $k['place'] ?? '',
			$has('^(uur|beginuur|aanvang)\b') => $k['time'] ?? '',
			$has('^(aanwezig|aanwezigen)\b') => $k['present'] ?? '',
			$has('^(verontschuldigd|verontschuldigden)\b') => $k['excused'] ?? '',
			$has('^(dagorde|agenda|agendapunten)\b') => $k['agenda'] ?? '',
			$has('^(beslissingen|besluiten)\b') => $k['decisions'] ?? '',
			$has('^(verslag|algemeen verslag)\b') => $k['notes'] ?? '',
			$has('score|toelichting') => '',
			$has('waaruit bestaan de kosten') => $k['costs'] ?? '',
			$has('netto|resultaat') => $k['result'] ?? '',
			$has('totale? (de )?(inkomsten|opbrengst)|zijn de totale opbrengsten') => $k['income'] ?? '',
			$has('totale? (de )?(uitgaven|kosten)') => $k['expense'] ?? '',
			$has('hoeveel (vrijwilligers|helpers)') => empty($k['helpers']) ? '' : (string)count($k['helpers']),
			$has('^wie waren .*(vrijwilligers|helpers)') => implode(', ', $k['helpers'] ?? []),
			$has('succesfactor|\bgoed\?') => $nth($k['good'] ?? []),
			$has('verbeterpunt|\bbeter\?') => $nth($k['better'] ?? []),
			default => '',
		};
	}
}
