<?php
/** @var array $_ */
$file = static fn (string $path): string => \OCP\Server::get(\OCP\IURLGenerator::class)->linkTo('ttcclub', $path) . '?v=' . substr(md5_file(dirname(__DIR__) . '/' . $path), 0, 8);
?><!DOCTYPE html>
<html lang="<?php p($_['lang']); ?>">
<head>
<meta charset="utf-8">
<title><?php p($_['club']); ?></title>
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#07142f">
<meta name="robots" content="noindex">
<meta name="format-detection" content="telephone=no">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="Mijn club">
<link rel="manifest" href="<?php p($_['base']); ?>/manifest.json">
<link rel="icon" href="<?php p($file('img/mijn-192.png')); ?>">
<link rel="apple-touch-icon" href="<?php p($file('img/mijn-180.png')); ?>">
<link rel="stylesheet" href="<?php p($file('css/mine.css')); ?>">
<link rel="stylesheet" href="<?php p($file('css/score.css')); ?>">
<link rel="stylesheet" href="<?php p($file('css/chat.css')); ?>">
<link rel="stylesheet" href="<?php p($file('css/order.css')); ?>">
<link rel="stylesheet" href="<?php p($file('css/club.css')); ?>">
<link rel="stylesheet" href="<?php p($file('css/figures.css')); ?>">
<link rel="stylesheet" href="<?php p($file('css/away.css')); ?>">
<link rel="stylesheet" href="<?php p($file('css/run.css')); ?>">
<link rel="stylesheet" href="<?php p($file('css/rate.css')); ?>">
<?php foreach (\OCA\TtcClub\Service\Words::scripts($_['lang']) as $script) { emit_script_tag($file($script)); } ?>
<?php emit_script_tag($file('js/score.js')); ?>
<?php emit_script_tag($file('js/chat.js')); ?>
<?php emit_script_tag($file('js/order.js')); ?>
<?php emit_script_tag($file('js/away.js')); ?>
<?php emit_script_tag($file('js/mine-more.js')); ?>
<?php emit_script_tag($file('js/tour.js')); ?>
<?php emit_script_tag($file('js/mine-club.js')); ?>
<?php emit_script_tag($file('js/figures.js')); ?>
<?php emit_script_tag($file('js/vendor/film.js')); ?>
<?php emit_script_tag($file('js/run.js')); ?>
<?php emit_script_tag($file('js/rate.js')); ?>
<?php emit_script_tag($file('js/keep.js')); ?>
<?php emit_script_tag($file('js/mine-trainer.js')); ?>
<?php emit_script_tag($file('js/mine.js')); ?>
</head>
<body data-base="<?php p($_['base']); ?>" data-club="<?php p($_['club']); ?>" data-open="<?php p($_['open'] ? '1' : ''); ?>" data-mails="<?php p($_['mails'] ? '1' : ''); ?>" data-board="<?php p($_['board']); ?>" data-coaches="<?php p($_['coaches'] ? '1' : ''); ?>" data-trainer="<?php p($_['trainer'] ? '1' : ''); ?>" data-account="<?php p($_['account'] ? '1' : ''); ?>" data-staff="<?php p($_['staff'] ? '1' : ''); ?>" data-logo="<?php p($file('img/mijn-logo.png')); ?>">
<div id="app"><p class="wait">…</p></div>
<noscript><p class="wait">Zet JavaScript aan om je club te openen.</p></noscript>
</body>
</html>
