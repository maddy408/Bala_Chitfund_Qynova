<?php

namespace App\Controllers;

use App\Core\Controller;
use App\Core\Request;
use App\Core\Response;
use App\Helpers\Paginator;
use App\Repositories\InstallmentRepository;
use App\Services\PaymentService;
use InvalidArgumentException;

class InstallmentController extends Controller
{
    private InstallmentRepository $repository;

    public function __construct()
    {
        $this->repository = new InstallmentRepository();
    }

    public function index(Request $request): void
    {
        $p = Paginator::fromRequest($request, [
            'installment_number' => 'i.installment_number',
            'due_date' => 'i.due_date',
            'due_amount' => 'i.due_amount',
            'status' => 'i.status',
        ], 'installment_number', 'ASC');

        $ticketId = $request->input('group_ticket_id') ? (int) $request->input('group_ticket_id') : null;
        $status = trim((string) $request->input('status', ''));
        if ($status !== '' && !in_array($status, ['pending', 'partial', 'paid', 'overdue', 'all'], true)) {
            $status = '';
        }

        $result = $this->repository->forGroupPaginated(
            (int) $request->params['groupId'],
            $ticketId,
            ['search' => $p['search'], 'status' => $status],
            $p['page'],
            $p['limit'],
            $p['sort_expr'],
            $p['sort_dir']
        );

        Response::success(Paginator::format($result['data'], $result['total'], $p['page'], $p['limit']));
    }

    public function due(Request $request): void
    {
        $p = Paginator::fromRequest($request, [
            'due_date' => 'i.due_date',
            'installment_number' => 'i.installment_number',
            'due_amount' => 'i.due_amount',
            'status' => 'i.status',
            'member_name' => 'm.name',
            'group_name' => 'g.name',
        ], 'due_date', 'ASC');

        $groupId = $request->input('group_id') ? (int) $request->input('group_id') : null;
        $status = trim((string) $request->input('status', ''));
        if ($status !== '' && !in_array($status, ['unpaid', 'pending', 'partial', 'overdue', 'paid', 'collected', 'all'], true)) {
            $status = '';
        }
        $view = trim((string) $request->input('view', ''));
        if (!in_array($view, ['month', 'overdue', 'all'], true)) {
            $view = '';
        }
        $month = trim((string) $request->input('month', ''));
        if ($month !== '' && !preg_match('/^\d{4}-\d{2}$/', $month)) {
            $month = '';
        }
        $toDate = trim((string) $request->input('to_date', ''));
        if ($toDate !== '' && !preg_match('/^\d{4}-\d{2}-\d{2}$/', $toDate)) {
            $toDate = '';
        }

        $grouped = in_array((string) $request->input('grouped', ''), ['1', 'true'], true);

        $filters = [
            'group_id' => $groupId,
            'status' => $status,
            'view' => $view,
            'month' => $month,
            'to_date' => $toDate,
            'search' => $p['search'],
            'grouped' => $grouped,
        ];

        $result = $this->repository->dueListPaginated(
            $filters,
            $p['page'],
            $p['limit'],
            $p['sort_expr'],
            $p['sort_dir']
        );

        $summaryFilters = [
            'view' => $view !== '' ? $view : ($toDate !== '' && $month === '' ? 'all' : 'month'),
            'month' => $month,
            'to_date' => $toDate,
            'group_id' => $groupId,
        ];
        $summary = $this->repository->monthlySummary($summaryFilters);

        Response::success(Paginator::format($result['data'], $result['total'], $p['page'], $p['limit'], [
            'summary' => $summary,
        ]));
    }

    public function forTicket(Request $request): void
    {
        $ticketId = (int) $request->params['ticketId'];
        Response::success($this->repository->forTicket($ticketId));
    }

    public function history(Request $request): void
    {
        try {
            $history = (new PaymentService())->installmentHistory((int) $request->params['id']);
        } catch (InvalidArgumentException $e) {
            Response::error($e->getMessage(), 404);
        }
        Response::success($history);
    }
}
