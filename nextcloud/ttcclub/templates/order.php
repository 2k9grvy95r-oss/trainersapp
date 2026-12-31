<?php
/** @var array $_ */
$file = static fn (string $path): string => \OCP\Server::get(\OCP\IURLGenerator::class)->linkTo('ttcclub', $path) . '?v=' . substr(md5_file(dirname(__DIR__) . '/' . $path), 0, 8);
?><!DOCTYPE html>
<html lang="<?php p($_['lang']); ?>">
<head>
<meta charset="utf-8">
<title><?php p($_['title']); ?> – <?php p($_['club']); ?></title>
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#07142f">
<meta name="robots" content="noindex">
<link rel="icon" href="<?php p($file('img/mijn-192.png')); ?>">
<link rel="stylesheet" href="<?php p($file('css/mine.css')); ?>">
<link rel="stylesheet" href="<?php p($file('css/order.css')); ?>">
<?php foreach (\OCA\TtcClub\Service\Words::scripts($_['lang']) as $script) { emit_script_tag($file($script)); } ?>
<?php emit_script_tag($file('js/order.js')); ?>
<?php emit_script_tag($file('js/order-page.js')); ?>
</head>
<body data-at="<?php p($_['at']); ?>" data-club="<?php p($_['club']); ?>">
<div id="app"><p class="wait">…</p></div>
<noscript><p class="wait">Zet JavaScript aan om te bestellen.</p></noscript>
</body>
</html>
