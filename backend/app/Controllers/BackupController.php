<?php

namespace App\Controllers;

use App\Core\Controller;
use App\Core\Request;
use App\Core\Response;
use App\Services\BackupService;
use InvalidArgumentException;
use RuntimeException;

class BackupController extends Controller
{
    private BackupService $service;

    public function __construct()
    {
        $this->service = new BackupService();
    }

    public function index(Request $request): void
    {
        Response::success($this->service->list());
    }

    public function store(Request $request): void
    {
        $result = $this->service->create($request->user['user_id'] ?? null);
        Response::success($result, 'Backup created', 201);
    }

    public function download(Request $request): void
    {
        try {
            $path = $this->service->path($request->params['filename']);
        } catch (InvalidArgumentException $e) {
            Response::error($e->getMessage(), 404);
        }

        header('Content-Type: application/zip');
        header('Content-Disposition: attachment; filename="' . basename($path) . '"');
        header('Content-Length: ' . filesize($path));
        readfile($path);
        exit;
    }

    public function preview(Request $request): void
    {
        if (empty($_FILES['backup']['tmp_name'])) {
            Response::error('No backup file uploaded', 422);
        }

        try {
            $metadata = $this->service->preview($_FILES['backup']['tmp_name']);
        } catch (InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        }

        Response::success($metadata);
    }

    public function restore(Request $request): void
    {
        if (empty($_FILES['backup']['tmp_name'])) {
            Response::error('No backup file uploaded', 422);
        }
        if (($_POST['confirm'] ?? '') !== 'REPLACE') {
            Response::error('Restore not confirmed. Send confirm=REPLACE to proceed — this will replace all current data.', 422);
        }

        try {
            $result = $this->service->restore($_FILES['backup']['tmp_name'], $request->user['user_id'] ?? null);
        } catch (InvalidArgumentException|RuntimeException $e) {
            Response::error($e->getMessage(), 422);
        }

        Response::success($result, 'Restore completed');
    }

    public function destroy(Request $request): void
    {
        $reason = trim((string) $request->input('reason', ''));
        try {
            $this->service->delete((string) $request->params['filename'], $request->user['user_id'] ?? null, $reason);
        } catch (InvalidArgumentException $e) {
            Response::error($e->getMessage(), 404);
        } catch (RuntimeException $e) {
            Response::error($e->getMessage(), 500);
        }

        Response::success(null, 'Backup deleted');
    }
}
