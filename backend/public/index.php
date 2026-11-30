<?php

use App\Config\Env;
use App\Core\Request;
use App\Core\Response;
use App\Middleware\CorsMiddleware;

define('BASE_PATH', dirname(__DIR__));

spl_autoload_register(function (string $class) {
    $prefix = 'App\\';
    if (!str_starts_with($class, $prefix)) {
        return;
    }
    $relative = substr($class, strlen($prefix));
    $file = BASE_PATH . '/app/' . str_replace('\\', '/', $relative) . '.php';
    if (is_file($file)) {
        require $file;
    }
});

Env::load(BASE_PATH . '/.env');

error_reporting(E_ALL);
ini_set('display_errors', Env::get('APP_DEBUG', false) ? '1' : '0');

CorsMiddleware::apply();

set_exception_handler(function (Throwable $e) {
    error_log($e->getMessage() . ' in ' . $e->getFile() . ':' . $e->getLine());
    Response::error(
        Env::get('APP_DEBUG', false) ? $e->getMessage() : 'Internal server error',
        500
    );
});

$request = new Request();

require BASE_PATH . '/routes/api.php';

/** @var \App\Core\Router $router */
$router->dispatch($request);
