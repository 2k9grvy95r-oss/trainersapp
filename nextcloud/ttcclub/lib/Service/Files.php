<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

use OCP\Files\IAppData;
use OCP\Files\NotFoundException;
use OCP\Files\SimpleFS\ISimpleFolder;

/** Pictures and tickets, in the closed folder of this app in Nextcloud: nobody finds them under Bestanden. */
class Files {
	private const KINDS = ['jpg' => 'image/jpeg', 'png' => 'image/png', 'pdf' => 'application/pdf'];

	public function __construct(private IAppData $data) {
	}

	private function folder(string $name): ISimpleFolder {
		try {
			return $this->data->getFolder($name);
		} catch (NotFoundException) {
			return $this->data->newFolder($name);
		}
	}

	/** Keeps what a browser sent as base64, when it really is what it should be. @param list<string> $kinds @return string the name of the file */
	public function put(string $folder, string $id, string $base64, int $max, array $kinds): string {
		if (strlen($base64) > $max * 4 / 3 + 10) {
			throw new \InvalidArgumentException('Dit bestand is te groot. Neem hoogstens ' . intdiv($max, 1000000) . ' MB.');
		}
		$raw = base64_decode($base64, true);
		$is = match (true) {
			$raw === false || $raw === '' => '',
			str_starts_with($raw, "\xFF\xD8\xFF") => 'jpg',
			str_starts_with($raw, "\x89PNG\r\n\x1a\n") => 'png',
			str_starts_with($raw, '%PDF-') => 'pdf',
			default => '',
		};
		$size = $is === 'jpg' || $is === 'png' ? @getimagesizefromstring($raw) : [1, 1];
		if (!in_array($is, $kinds, true) || $size === false || $size[0] < 1 || max($size[0], $size[1]) > 6000) {
			throw new \InvalidArgumentException(in_array('pdf', $kinds, true) ? 'Kies een foto of een pdf.' : 'Kies een foto of een afbeelding.');
		}
		$this->folder($folder)->newFile("$id.$is", $raw);
		return "$id.$is";
	}

	/** @return array{0: string, 1: string} what is in it, and its kind */
	public function get(string $folder, string $name): array {
		try {
			$kind = self::KINDS[pathinfo($name, PATHINFO_EXTENSION)] ?? throw new NotFoundException();
			return [$this->data->getFolder($folder)->getFile($name)->getContent(), $kind];
		} catch (NotFoundException) {
			throw new \InvalidArgumentException('Dit bestand is er niet meer.');
		}
	}

	public function drop(string $folder, string $name): void {
		try {
			$this->data->getFolder($folder)->getFile($name)->delete();
		} catch (NotFoundException) {
			// gone already
		}
	}

	/** Files that no record speaks of any more. @param list<string> $keep */
	public function clean(string $folder, array $keep): void {
		try {
			foreach ($this->data->getFolder($folder)->getDirectoryListing() as $f) {
				if (!in_array($f->getName(), $keep, true) && $f->getMTime() < time() - 3600) {
					$f->delete();
				}
			}
		} catch (NotFoundException) {
			// nothing kept yet
		}
	}
}
