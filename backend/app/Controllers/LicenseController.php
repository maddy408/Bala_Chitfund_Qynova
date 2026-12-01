<?php

namespace App\Controllers;

use App\Core\Controller;
use App\Core\Request;
use App\Core\Response;
use App\Services\LicenseService;
use InvalidArgumentException;

class LicenseController extends Controller
{
    private LicenseService $service;

    public function __construct()
    {
        $this->service = new LicenseService();
    }

    /** Public — shown before any user account exists, on the activation screen. */
    public function deviceId(Request $request): void
    {
        Response::success(['device_id' => $this->service->getOrCreateDeviceId()]);
    }

    /** Public — the activation screen and the (authenticated) settings page both use this. */
    public function status(Request $request): void
    {
        Response::success($this->service->status());
    }

    public function setDeviceName(Request $request): void
    {
        $data = $this->validate($request->body, ['name' => 'required|max:100']);
        $this->service->setDeviceName($data['name']);
        Response::success($this->service->status());
    }

    /** Public — this is the only way to activate a fresh install, before login exists. */
    public function import(Request $request): void
    {
        $contents = null;

        if (!empty($_FILES['license']['tmp_name'])) {
            $contents = file_get_contents($_FILES['license']['tmp_name']);
        } elseif (!empty($request->body['file_contents'])) {
            $contents = $request->body['file_contents'];
        }

        if (!$contents) {
            Response::error('No license file provided', 422);
        }

        try {
            $this->service->importLicenseFile($contents);
        } catch (InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        }

        Response::success($this->service->status(), 'License activated successfully');
    }
}
