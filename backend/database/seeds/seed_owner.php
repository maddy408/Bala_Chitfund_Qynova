<?php

/**
 * Creates the first Owner account if no users exist yet. Run from backend/:
 *   php database/seeds/seed_owner.php <username> <password> <name>
 */

define('BASE_PATH', dirname(dirname(__DIR__)));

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

use App\Config\Env;
use App\Config\Database;

Env::load(BASE_PATH . '/.env');

$username = $argv[1] ?? null;
$password = $argv[2] ?? null;
$name = $argv[3] ?? 'Owner';

if (!$username || !$password) {
    echo "Usage: php database/seeds/seed_owner.php <username> <password> <name>\n";
    exit(1);
}

$pdo = Database::connection();

$existing = $pdo->query('SELECT COUNT(*) FROM users')->fetchColumn();
if ($existing > 0) {
    echo "Users already exist. Refusing to seed to avoid duplicates.\n";
    exit(1);
}

$stmt = $pdo->prepare(
    'INSERT INTO users (name, username, password_hash, role, is_active, created_at, updated_at)
     VALUES (:name, :username, :password_hash, :role, 1, NOW(), NOW())'
);
$stmt->execute([
    'name' => $name,
    'username' => $username,
    'password_hash' => password_hash($password, PASSWORD_DEFAULT),
    'role' => 'owner',
]);

echo "Owner account '$username' created successfully.\n";
