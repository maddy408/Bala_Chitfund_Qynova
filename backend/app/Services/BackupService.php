<?php

namespace App\Services;

use App\Config\Database;
use App\Helpers\Audit;
use InvalidArgumentException;
use PDO;
use RuntimeException;
use ZipArchive;

class BackupService
{
    private const APP_VERSION = '1.0.0';
    private const FORMAT_VERSION = '1.0';

    /** Tables in FK-safe insert order. */
    private const TABLES = [
        'users', 'licenses', 'registered_devices', 'members', 'chit_groups', 'group_tickets', 'installments',
        'auctions', 'auction_bids', 'payments', 'dividends', 'ticket_transfers', 'message_logs',
        'audit_logs', 'app_settings', 'schema_migrations',
    ];

    private string $backupDir;
    private string $storageDir;

    public function __construct()
    {
        $this->backupDir = BASE_PATH . '/storage/backups';
        $this->storageDir = BASE_PATH . '/storage';
        if (!is_dir($this->backupDir)) {
            mkdir($this->backupDir, 0775, true);
        }
    }

    public function create(?int $userId, string $label = 'manual'): array
    {
        $pdo = Database::connection();
        $timestamp = date('Ymd-His');
        $filename = "backup-$timestamp.zip";
        $path = $this->backupDir . '/' . $filename;

        $zip = new ZipArchive();
        if ($zip->open($path, ZipArchive::CREATE | ZipArchive::OVERWRITE) !== true) {
            throw new RuntimeException('Could not create backup archive');
        }

        $tableCounts = [];
        foreach (self::TABLES as $table) {
            $rows = $pdo->query("SELECT * FROM `$table`")->fetchAll(PDO::FETCH_ASSOC);
            $tableCounts[$table] = count($rows);
            $zip->addFromString("data/$table.json", json_encode($rows, JSON_UNESCAPED_UNICODE));
        }

        $this->addDirectoryToZip($zip, $this->storageDir . '/documents', 'files/documents');
        $this->addDirectoryToZip($zip, $this->storageDir . '/receipts', 'files/receipts');

        $metadata = [
            'app_version' => self::APP_VERSION,
            'format_version' => self::FORMAT_VERSION,
            'schema_version' => $this->currentSchemaVersion($pdo),
            'created_at' => date('c'),
            'label' => $label,
            'tables' => $tableCounts,
        ];
        $zip->addFromString('metadata.json', json_encode($metadata, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE));
        $zip->close();

        Audit::log($userId, 'backup_create', 'backup', null, ['filename' => $filename]);

        return ['filename' => $filename, 'size' => filesize($path), 'metadata' => $metadata];
    }

    public function list(): array
    {
        $files = glob($this->backupDir . '/*.zip');
        $result = [];
        foreach ($files as $file) {
            $metadata = $this->readMetadata($file);
            $result[] = [
                'filename' => basename($file),
                'size' => filesize($file),
                'created_at' => $metadata['created_at'] ?? date('c', filemtime($file)),
                'label' => $metadata['label'] ?? 'unknown',
                'tables' => $metadata['tables'] ?? [],
            ];
        }
        usort($result, fn ($a, $b) => strcmp($b['created_at'], $a['created_at']));
        return $result;
    }

    public function path(string $filename): string
    {
        $safeName = basename($filename);
        if (!str_ends_with(strtolower($safeName), '.zip')) {
            throw new InvalidArgumentException('Invalid backup filename');
        }
        $path = $this->backupDir . '/' . $safeName;
        if (!is_file($path)) {
            throw new InvalidArgumentException('Backup file not found');
        }
        return $path;
    }

    public function delete(string $filename, ?int $userId, string $reason = ''): void
    {
        $path = $this->path($filename);
        $safeName = basename($path);
        if (!@unlink($path)) {
            throw new RuntimeException('Could not delete backup file');
        }

        Audit::log($userId, 'delete', 'backup', null, [
            'filename' => $safeName,
            'reason' => trim($reason) !== '' ? trim($reason) : 'Backup file deleted by owner',
        ]);
    }

    /** Validates an uploaded backup and returns a preview (no changes made). */
    public function preview(string $zipPath): array
    {
        $metadata = $this->readMetadata($zipPath);
        if (!$metadata) {
            throw new InvalidArgumentException('Invalid backup file: metadata.json missing or unreadable');
        }
        if (($metadata['format_version'] ?? null) !== self::FORMAT_VERSION) {
            throw new InvalidArgumentException('Unsupported backup format version: ' . ($metadata['format_version'] ?? 'unknown'));
        }

        $zip = new ZipArchive();
        if ($zip->open($zipPath) !== true) {
            throw new InvalidArgumentException('Could not open backup archive');
        }
        foreach (self::TABLES as $table) {
            if ($zip->locateName("data/$table.json") === false) {
                $zip->close();
                throw new InvalidArgumentException("Backup is missing required table data: $table");
            }
        }
        $zip->close();

        return $metadata;
    }

    /**
     * Full REPLACE restore: every current row in the 13 application tables is
     * discarded and replaced with the backup's rows, preserving original IDs.
     * A safety backup of the CURRENT database is taken automatically first,
     * so this is reversible even though it is destructive.
     */
    public function restore(string $zipPath, ?int $userId): array
    {
        $metadata = $this->preview($zipPath); // re-validates

        $safety = $this->create($userId, 'pre-restore-safety');

        $zip = new ZipArchive();
        $zip->open($zipPath);

        $pdo = Database::connection();
        $driver = $pdo->getAttribute(PDO::ATTR_DRIVER_NAME);

        // FK checks are disabled for the duration of the restore (not just inside the
        // transaction) since DELETE order would otherwise have to respect dependencies.
        // SQLite only accepts this pragma change outside of a transaction, hence before beginTransaction().
        $pdo->exec($driver === 'sqlite' ? 'PRAGMA foreign_keys = OFF' : 'SET FOREIGN_KEY_CHECKS = 0');
        $pdo->beginTransaction();

        $maxIds = [];
        $restoredCounts = [];

        try {
            foreach (self::TABLES as $table) {
                $rows = json_decode($zip->getFromName("data/$table.json"), true) ?? [];
                // DELETE (not TRUNCATE) because TRUNCATE is DDL in MySQL and causes an
                // implicit commit, which would silently break this transaction's atomicity.
                $pdo->exec("DELETE FROM `$table`");

                if (!empty($rows)) {
                    $columns = array_keys($rows[0]);
                    $placeholders = implode(',', array_map(fn ($c) => ":$c", $columns));
                    $columnList = implode(',', array_map(fn ($c) => "`$c`", $columns));
                    $stmt = $pdo->prepare("INSERT INTO `$table` ($columnList) VALUES ($placeholders)");

                    foreach ($rows as $row) {
                        $stmt->execute($row);
                    }

                    $maxIds[$table] = max(array_column($rows, 'id') ?: [0]);
                }

                $restoredCounts[$table] = count($rows);
            }

            $pdo->commit();
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            $pdo->exec($driver === 'sqlite' ? 'PRAGMA foreign_keys = ON' : 'SET FOREIGN_KEY_CHECKS = 1');
            $zip->close();
            throw new RuntimeException('Restore failed and was rolled back: ' . $e->getMessage());
        }

        $pdo->exec($driver === 'sqlite' ? 'PRAGMA foreign_keys = ON' : 'SET FOREIGN_KEY_CHECKS = 1');

        // AUTO_INCREMENT reset is DDL (implicit commit in MySQL) — safe to run only
        // now, after the data transaction above has already committed successfully.
        // Not needed for SQLite: with plain `INTEGER PRIMARY KEY` (no AUTOINCREMENT
        // keyword), SQLite already derives the next rowid from max(existing id).
        if ($driver !== 'sqlite') {
            foreach ($maxIds as $table => $maxId) {
                if ($maxId > 0) {
                    $pdo->exec("ALTER TABLE `$table` AUTO_INCREMENT = " . ((int) $maxId + 1));
                }
            }
        }

        $this->restoreDirectoryFromZip($zip, 'files/documents', $this->storageDir . '/documents');
        $this->restoreDirectoryFromZip($zip, 'files/receipts', $this->storageDir . '/receipts');
        $zip->close();

        Audit::log($userId, 'restore', 'backup', null, [
            'restored_from' => basename($zipPath),
            'safety_backup' => $safety['filename'],
        ]);

        return [
            'metadata' => $metadata,
            'restored_counts' => $restoredCounts,
            'safety_backup' => $safety['filename'],
        ];
    }

    private function currentSchemaVersion(PDO $pdo): int
    {
        try {
            return (int) $pdo->query('SELECT COUNT(*) FROM schema_migrations')->fetchColumn();
        } catch (\Throwable) {
            return 0;
        }
    }

    private function readMetadata(string $zipPath): ?array
    {
        $zip = new ZipArchive();
        if ($zip->open($zipPath) !== true) {
            return null;
        }
        $content = $zip->getFromName('metadata.json');
        $zip->close();
        return $content ? json_decode($content, true) : null;
    }

    private function addDirectoryToZip(ZipArchive $zip, string $dir, string $zipPrefix): void
    {
        if (!is_dir($dir)) {
            return;
        }
        foreach (scandir($dir) as $file) {
            if ($file === '.' || $file === '..' || $file === '.gitkeep') {
                continue;
            }
            $fullPath = "$dir/$file";
            if (is_file($fullPath)) {
                $zip->addFile($fullPath, "$zipPrefix/$file");
            }
        }
    }

    private function restoreDirectoryFromZip(ZipArchive $zip, string $zipPrefix, string $targetDir): void
    {
        if (!is_dir($targetDir)) {
            mkdir($targetDir, 0775, true);
        }
        for ($i = 0; $i < $zip->numFiles; $i++) {
            $name = $zip->getNameIndex($i);
            if (str_starts_with($name, $zipPrefix . '/') && !str_ends_with($name, '/')) {
                $content = $zip->getFromIndex($i);
                if ($content !== false) {
                    file_put_contents($targetDir . '/' . basename($name), $content);
                }
            }
        }
    }
}
