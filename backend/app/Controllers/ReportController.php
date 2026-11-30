<?php

namespace App\Controllers;

use App\Core\Controller;
use App\Core\Request;
use App\Core\Response;
use App\Services\ReportService;
use InvalidArgumentException;

class ReportController extends Controller
{
    private ReportService $service;

    public function __construct()
    {
        $this->service = new ReportService();
    }

    public function generate(Request $request): void
    {
        $type = (string) $request->params['type'];
        $filters = [
            'from_date' => $request->input('from_date'),
            'to_date' => $request->input('to_date'),
            'group_id' => $request->input('group_id'),
            'member_id' => $request->input('member_id'),
            'payment_mode' => $request->input('payment_mode'),
        ];

        try {
            $rows = $this->service->generate($type, $filters);
        } catch (InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        }

        header('Content-Type: text/csv; charset=utf-8');
        header("Content-Disposition: attachment; filename=\"$type-report.csv\"");

        $out = fopen('php://output', 'w');

        if (empty($rows)) {
            fputcsv($out, ['No data found for the selected filters']);
        } else {
            fputcsv($out, array_keys($rows[0]));
            foreach ($rows as $row) {
                fputcsv($out, $row);
            }
        }

        fclose($out);
        exit;
    }
}
