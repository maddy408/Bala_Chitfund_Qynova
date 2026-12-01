<?php

/**
 * Router script for PHP's built-in server (`php -S host:port -t public router.php`).
 * Required because, unlike Apache's .htaccess rewrite, the built-in server does
 * not reliably fall back to index.php for paths whose last segment contains a
 * dot (e.g. /api/backups/foo.zip/download) — it can 404 those directly instead
 * of routing them through the front controller. This is the exact pattern PHP's
 * own manual recommends for front-controller apps under the built-in server,
 * and it's what Electron's bundled PHP process uses to serve this API.
 */

$uri = urldecode(parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH));

if ($uri !== '/' && file_exists(__DIR__ . $uri) && !str_ends_with($uri, '.php')) {
    return false; // let the built-in server serve the real static file directly
}

// Under the built-in server, SCRIPT_NAME when invoked via a router script does
// NOT reliably stay "/router.php" for every request — for some request shapes
// (notably a path segment containing a dot, e.g. .../backup-x.zip/download)
// it was observed reflecting the request path itself instead. Request.php's
// base-path stripping (needed for the Apache/XAMPP deployment, where the app
// lives under a subdirectory) uses dirname(SCRIPT_NAME) to find that prefix.
// This deployment mode (php -S, used by Electron) always serves the app at
// the root with no subdirectory, so force a stable value here rather than
// trust SCRIPT_NAME's inconsistent behavior in this mode.
$_SERVER['SCRIPT_NAME'] = '/index.php';

require __DIR__ . '/index.php';
