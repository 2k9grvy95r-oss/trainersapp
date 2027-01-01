<?php
declare(strict_types=1);
namespace OCA\TtcClub\Service;

use OCP\AppFramework\Http\JSONResponse;
use OCP\IRequest;

/**
 * An answer with a mark of what is in it. Who sends the mark of what they have already (X-Club-Tag) hears only that it is still the same,
 * and the page then draws nothing again. In a header of our own: a web server that compresses changes or drops an ETag.
 */
class Told extends JSONResponse {
	private ?string $text;

	/** @param array<string, mixed> $apart goes along, but is no reason to draw again (a time, such as that of the last comparison) */
	public function __construct(IRequest $request, array $data, array $apart = []) {
		parent::__construct($data + $apart);
		$this->text = parent::render();
		$tag = md5($apart === [] ? $this->text : json_encode($data, JSON_THROW_ON_ERROR));
		if ($request->getHeader('X-Club-Tag') === $tag) {
			$this->setData(['same' => true] + $apart);
			$this->text = parent::render();
		}
		$this->addHeader('X-Club-Tag', $tag);
	}

	public function render(): string {
		return $this->text ?? parent::render();
	}
}
