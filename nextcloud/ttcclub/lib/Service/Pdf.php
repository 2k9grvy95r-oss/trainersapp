<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

/** One page A4 with text, lines and pictures: enough for a certificate, without a library. Sizes in points, from the top left. */
class Pdf {
	private string $page = '';
	/** @var list<array{0: string, 1: int, 2: int, 3: string}> */
	private array $pictures = [];

	private static function text(string $t): string {
		$t = (string)@iconv('UTF-8', 'Windows-1252//TRANSLIT//IGNORE', $t);
		return str_replace(['\\', '(', ')', "\r", "\n"], ['\\\\', '\\(', '\\)', ' ', ' '], $t);
	}

	/** @param string $color as "0.03 0.08 0.18" */
	public function write(float $x, float $y, string $t, float $size = 11, bool $bold = false, string $color = '0.03 0.08 0.18'): void {
		$this->page .= sprintf("BT %s rg /F%d %.1F Tf %.1F %.1F Td (%s) Tj ET\n", $color, $bold ? 2 : 1, $size, $x, 842 - $y, self::text($t));
	}

	/** Several lines, broken between words. @return float where the next line comes */
	public function block(float $x, float $y, string $t, int $chars, float $size = 11, float $step = 16): float {
		foreach (explode("\n", wordwrap($t, $chars, "\n", false)) as $line) {
			$this->write($x, $y, $line, $size);
			$y += $step;
		}
		return $y;
	}

	public function bar(float $x, float $y, float $w, float $h, string $color): void {
		$this->page .= sprintf("%s rg %.1F %.1F %.1F %.1F re f\n", $color, $x, 842 - $y - $h, $w, $h);
	}

	/** A picture (jpg) that fits in this space. */
	public function picture(float $x, float $y, float $w, float $h, string $jpg): void {
		$s = getimagesizefromstring($jpg);
		if ($s === false) {
			return;
		}
		$by = min($w / $s[0], $h / $s[1]);
		$this->pictures[] = [$jpg, $s[0], $s[1], match ($s['channels'] ?? 3) { 1 => 'DeviceGray', 4 => 'DeviceCMYK', default => 'DeviceRGB' }];
		$this->page .= sprintf("q %.2F 0 0 %.2F %.1F %.1F cm /P%d Do Q\n", $s[0] * $by, $s[1] * $by, $x, 842 - $y - $s[1] * $by, count($this->pictures));
	}

	public function out(string $title): string {
		$x = '';
		$objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '', "<< /Length " . strlen($this->page) . " >>\nstream\n{$this->page}endstream",
			'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>', '<< /Title (' . self::text($title) . ') >>'];
		foreach ($this->pictures as $n => [$jpg, $w, $h, $space]) {
			$objects[] = "<< /Type /XObject /Subtype /Image /Width $w /Height $h /ColorSpace /$space /BitsPerComponent 8 /Filter /DCTDecode /Length " . strlen($jpg) . " >>\nstream\n$jpg\nendstream";
			$x .= '/P' . ($n + 1) . ' ' . count($objects) . ' 0 R ';
		}
		$objects[2] = "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >> /XObject << $x>> >> >>";
		$out = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
		$at = [];
		foreach ($objects as $n => $o) {
			$at[] = strlen($out);
			$out .= ($n + 1) . " 0 obj\n$o\nendobj\n";
		}
		$start = strlen($out);
		$out .= 'xref' . "\n0 " . (count($objects) + 1) . "\n0000000000 65535 f \n" . implode('', array_map(static fn (int $a) => sprintf("%010d 00000 n \n", $a), $at));
		return $out . 'trailer << /Size ' . (count($objects) + 1) . " /Root 1 0 R /Info 7 0 R >>\nstartxref\n$start\n%%EOF\n";
	}
}
