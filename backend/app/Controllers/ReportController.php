<?php

namespace App\Controllers;

use App\Core\Controller;
use App\Core\Request;
use App\Core\Response;
use App\Helpers\Paginator;
use App\Repositories\AppSettingsRepository;
use App\Services\ReportService;
use InvalidArgumentException;

class ReportController extends Controller
{
    private const REPORT_TITLES = [
        'collections' => 'Group Collections Report',
        'refunds' => 'Installment Refunds Report',
        'dues' => 'Monthly Dues (Outstanding) Report',
        'auctions' => 'Auction History Report',
        'dividends' => 'Dividend Allocations Report',
        'prizes' => 'Prize Payments Report',
        'payment_mode_summary' => 'Cash / UPI / Bank Summary Report',
        'member_ledger' => 'Member Ledger Report',
    ];

    private ReportService $service;
    private AppSettingsRepository $settings;

    public function __construct()
    {
        $this->service = new ReportService();
        $this->settings = new AppSettingsRepository();
    }

    public function records(Request $request): void
    {
        $type = (string) $request->params['type'];
        $filters = [
            'from_date' => $request->input('from_date'),
            'to_date' => $request->input('to_date'),
            'group_id' => $request->input('group_id'),
            'member_id' => $request->input('member_id'),
            'payment_mode' => $request->input('payment_mode'),
            'bank_account_id' => $request->input('bank_account_id'),
        ];

        $p = Paginator::fromRequest($request);
        $sortKey = trim((string) $request->input('sort_by', ''));

        try {
            $result = $this->service->paginate(
                $type,
                $filters,
                $p['page'],
                $p['limit'],
                $p['search'],
                $sortKey,
                $p['sort_dir']
            );
        } catch (InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        }

        Response::success(Paginator::format(
            $result['data'],
            $result['total'],
            $p['page'],
            $p['limit'],
            [
                'report_type' => $type,
                'title' => self::REPORT_TITLES[$type] ?? ucwords(str_replace('_', ' ', $type)) . ' Report',
                'columns' => $result['columns'],
            ]
        ));
    }

    public function generate(Request $request): void
    {
        if (strtolower((string) $request->input('format', '')) === 'json') {
            $this->records($request);
        }

        $type = (string) $request->params['type'];
        $filters = [
            'from_date' => $request->input('from_date'),
            'to_date' => $request->input('to_date'),
            'group_id' => $request->input('group_id'),
            'member_id' => $request->input('member_id'),
            'payment_mode' => $request->input('payment_mode'),
            'bank_account_id' => $request->input('bank_account_id'),
        ];

        try {
            $rows = $this->service->generate($type, $filters);
        } catch (InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        }

        $companyName = $this->settings->getCompanyName();
        $reportTitle = self::REPORT_TITLES[$type] ?? ucwords(str_replace('_', ' ', $type)) . ' Report';

        header('Content-Type: text/csv; charset=utf-8');
        header("Content-Disposition: attachment; filename=\"$type-report.csv\"");

        $out = fopen('php://output', 'w');

        fputcsv($out, [$companyName]);
        fputcsv($out, [$reportTitle]);

        if (empty($rows)) {
            fputcsv($out, ['No data found for the selected filters']);
        } else {
            fputcsv($out, array_keys($rows[0]));
            foreach ($rows as $row) {
                fputcsv($out, array_map([self::class, 'sanitizeCsvCell'], $row));
            }
        }

        fclose($out);
        exit;
    }

    private static function sanitizeCsvCell(mixed $value): mixed
    {
        if (!is_string($value) || $value === '') {
            return $value;
        }
        $first = $value[0];
        if (in_array($first, ['=', '+', '-', '@', "\t", "\r"], true)) {
            return "'" . $value;
        }
        return $value;
    }
}
