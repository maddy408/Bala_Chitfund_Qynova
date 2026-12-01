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

    public function publicBranding(Request $request): void
    {
        Response::success([
            'company_name' => $this->settings->getCompanyName(),
        ]);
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
        $validated = $this->validate($request->body, [
            'company_phone' => 'phone',
            'company_email' => 'email|max:150',
        ]);

        $values = [];
        foreach (self::KEYS as $key) {
            if (array_key_exists($key, $validated)) {
                $values[$key] = $validated[$key];
            }
        }
        if (array_key_exists('company_name', $values) && is_string($values['company_name'])) {
            $values['company_name'] = trim($values['company_name']);
        }

        $this->settings->setMany($values);
        Audit::log($request->user['user_id'] ?? null, 'update', 'app_settings');

        Response::success($values, 'Settings updated');
    }
}
