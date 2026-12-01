<?php

/**
 * Minimal migration runner. Run from the backend/ directory:
 *   php database/migrate.php
 *
 * Applies any .sql file in database/migrations/ (MySQL) or
 * database/migrations_sqlite/ (SQLite — selected by DB_CONNECTION in .env)
 * that is not yet recorded in the schema_migrations table, in filename order.
 */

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

use App\Config\Env;
use App\Config\Database;

Env::load(BASE_PATH . '/.env');

$pdo = Database::connection();
$driver = $pdo->getAttribute(PDO::ATTR_DRIVER_NAME);

$pdo->exec($driver === 'sqlite'
    ? "CREATE TABLE IF NOT EXISTS schema_migrations (
        id INTEGER PRIMARY KEY,
        migration TEXT NOT NULL UNIQUE,
        applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    )"
    : 'CREATE TABLE IF NOT EXISTS schema_migrations (
        id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        migration VARCHAR(191) NOT NULL UNIQUE,
        applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4'
);

$applied = $pdo->query('SELECT migration FROM schema_migrations')->fetchAll(PDO::FETCH_COLUMN);

$migrationsDir = __DIR__ . ($driver === 'sqlite' ? '/migrations_sqlite' : '/migrations');
echo "Driver: $driver ($migrationsDir)\n";
$files = glob($migrationsDir . '/*.sql');
sort($files);

$ranAny = false;

foreach ($files as $file) {
    $name = basename($file);
    if (in_array($name, $applied, true)) {
        continue;
    }

    echo "Applying $name ... ";
    $sql = file_get_contents($file);

    try {
        $pdo->exec($sql);
        $stmt = $pdo->prepare('INSERT INTO schema_migrations (migration) VALUES (:name)');
        $stmt->execute(['name' => $name]);
        echo "OK\n";
        $ranAny = true;
    } catch (PDOException $e) {
        echo "FAILED\n";
        echo $e->getMessage() . "\n";
        exit(1);
    }
}

if (!$ranAny) {
    echo "Nothing to migrate. Database is up to date.\n";
} else {
    echo "Migrations complete.\n";
}
