<?php

namespace App\Controllers;

use App\Core\Controller;
use App\Core\Request;
use App\Core\Response;
use App\Helpers\Audit;
use App\Repositories\AppSettingsRepository;

class SettingsController extends Controller
{
    private const KEYS = [
        'company_name', 'company_address', 'company_phone', 'company_email',
        'receipt_footer_note', 'default_country_code',
    ];

    private AppSettingsRepository $settings;

    public function __construct()
    {
        $this->settings = new AppSettingsRepository();
    }

    public function index(Request $request): void
    {
        $all = $this->settings->all();
        $result = [];
        foreach (self::KEYS as $key) {
            $result[$key] = $all[$key] ?? null;
        }
        Response::success($result);
    }

    public function update(Request $request): void
    {
        $values = [];
        foreach (self::KEYS as $key) {
            if (array_key_exists($key, $request->body)) {
                $values[$key] = $request->body[$key];
            }
        }

        $this->settings->setMany($values);
        Audit::log($request->user['user_id'] ?? null, 'update', 'app_settings');

        Response::success($values, 'Settings updated');
    }
}
