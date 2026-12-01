<?php

namespace App\Config;

use PDO;
use PDOException;

/**
 * Supports two drivers, selected by DB_CONNECTION:
 *  - "mysql"  — the original web/XAMPP deployment (MySQL via Apache).
 *  - "sqlite" — the offline Electron desktop deployment (single file, no server).
 *
 * The application's repositories were written once against MySQL syntax
 * (NOW(), CURDATE(), DATE_FORMAT(), etc). Rather than forking that SQL per
 * driver, the SQLite connection registers those as custom functions so the
 * exact same queries run unmodified against either driver.
 */
class Database
{
    private static ?PDO $connection = null;

    public static function connection(): PDO
    {
        if (self::$connection === null) {
            $driver = Env::get('DB_CONNECTION', 'mysql');

            self::$connection = $driver === 'sqlite'
                ? self::connectSqlite()
                : self::connectMysql();
        }

        return self::$connection;
    }

    /** For tests/tools that need to force a fresh connection (e.g. after restore). */
    public static function reset(): void
    {
        self::$connection = null;
    }

    private static function connectMysql(): PDO
    {
        $host = Env::get('DB_HOST', '127.0.0.1');
        $port = Env::get('DB_PORT', '3306');
        $db = Env::get('DB_DATABASE', 'chit_fund');
        $user = Env::get('DB_USERNAME', 'root');
        $pass = Env::get('DB_PASSWORD', '');

        $dsn = "mysql:host=$host;port=$port;dbname=$db;charset=utf8mb4";

        try {
            return new PDO($dsn, $user, $pass, [
                PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
                PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
                PDO::ATTR_EMULATE_PREPARES => false,
            ]);
        } catch (PDOException $e) {
            throw new PDOException('Database connection failed: ' . $e->getMessage(), (int) $e->getCode());
        }
    }

    private static function connectSqlite(): PDO
    {
        $path = Env::get('DB_SQLITE_PATH', BASE_PATH . '/storage/database.sqlite');

        // A relative path must resolve against BASE_PATH, not getcwd() — the
        // working directory a long-lived server process was launched from
        // isn't a safe assumption (e.g. it differs for Electron's spawned PHP).
        if (!preg_match('/^([a-zA-Z]:[\\\\\/]|\/)/', $path)) {
            $path = BASE_PATH . '/' . $path;
        }

        $dir = dirname($path);
        if (!is_dir($dir)) {
            mkdir($dir, 0775, true);
        }

        try {
            $pdo = new PDO("sqlite:$path", null, null, [
                PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
                PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            ]);
        } catch (PDOException $e) {
            throw new PDOException('Database connection failed: ' . $e->getMessage(), (int) $e->getCode());
        }

        $pdo->exec('PRAGMA foreign_keys = ON');
        self::registerMysqlCompatFunctions($pdo);

        return $pdo;
    }

    private static function registerMysqlCompatFunctions(PDO $pdo): void
    {
        $pdo->sqliteCreateFunction('NOW', fn () => date('Y-m-d H:i:s'), 0);
        $pdo->sqliteCreateFunction('CURDATE', fn () => date('Y-m-d'), 0);

        // Only the subset of MySQL's DATE_FORMAT used in this codebase
        // (%Y-%m-01 for "first of the current month", %Y/%m/%d components).
        $pdo->sqliteCreateFunction('DATE_FORMAT', function (?string $date, string $format) {
            if ($date === null) {
                return null;
            }
            $ts = strtotime($date);
            $map = ['%Y' => 'Y', '%m' => 'm', '%d' => 'd', '%H' => 'H', '%i' => 'i', '%s' => 's'];
            $phpFormat = strtr($format, $map);
            return date($phpFormat, $ts);
        }, 2);
    }
}
