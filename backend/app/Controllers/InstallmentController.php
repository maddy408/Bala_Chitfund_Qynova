<?php

namespace App\Controllers;

use App\Core\Controller;
use App\Core\Request;
use App\Core\Response;
use App\Helpers\Paginator;
use App\Repositories\InstallmentRepository;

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
        if ($status !== '' && !in_array($status, ['pending', 'partial', 'overdue', 'all'], true)) {
            $status = '';
        }

        $result = $this->repository->dueListPaginated(
            [
                'group_id' => $groupId,
                'status' => $status,
                'search' => $p['search'],
            ],
            $p['page'],
            $p['limit'],
            $p['sort_expr'],
            $p['sort_dir']
        );

        Response::success(Paginator::format($result['data'], $result['total'], $p['page'], $p['limit']));
    }
}
