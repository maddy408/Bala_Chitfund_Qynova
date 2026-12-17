<?php

namespace App\Controllers;

use App\Core\Controller;
use App\Core\Request;
use App\Core\Response;
use App\Helpers\Paginator;
use App\Services\GroupTicketService;
use InvalidArgumentException;

class GroupTicketController extends Controller
{
    private GroupTicketService $service;

    public function __construct()
    {
        $this->service = new GroupTicketService();
    }

    public function index(Request $request): void
    {
        $p = Paginator::fromRequest($request, [
            'ticket_number' => 'gt.ticket_number',
            'member_name' => 'm.name',
            'status' => 'gt.status',
            'allocated_at' => 'gt.allocated_at',
        ], 'ticket_number', 'ASC');

        $status = trim((string) $request->input('status', ''));
        if ($status !== '' && !in_array($status, ['active', 'won', 'completed', 'all'], true)) {
            $status = '';
        }

        $result = $this->service->list(
            (int) $request->params['groupId'],
            ['search' => $p['search'], 'status' => $status],
            $p['page'],
            $p['limit'],
            $p['sort_expr'],
            $p['sort_dir']
        );

        Response::success(Paginator::format($result['data'], $result['total'], $p['page'], $p['limit']));
    }

    public function all(Request $request): void
    {
        Response::success($this->service->allForGroup((int) $request->params['groupId']));
    }

    public function store(Request $request): void
    {
        $data = $this->validate($request->body, [
            'member_id' => 'required|integer',
        ]);

        try {
            $ticket = $this->service->allocate((int) $request->params['groupId'], $data, $request->user['user_id'] ?? null);
        } catch (InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        }

        Response::success($ticket, 'Ticket allocated', 201);
    }

    public function storeBulk(Request $request): void
    {
        $assignments = $request->body['assignments'] ?? null;
        if (!is_array($assignments)) {
            Response::error('assignments must be an array', 422);
        }

        try {
            $tickets = $this->service->allocateBulk(
                (int) $request->params['groupId'],
                $assignments,
                $request->user['user_id'] ?? null
            );
        } catch (InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        }

        Response::success($tickets, count($tickets) . ' ticket(s) allocated', 201);
    }

    public function replace(Request $request): void
    {
        $data = $this->validate($request->body, [
            'member_id' => 'required|integer',
        ]);
        $payload = [
            'member_id' => (int) $data['member_id'],
            'effective_date' => $request->input('effective_date', date('Y-m-d')),
            'transfer_outstanding_balance' => (bool) $request->input('transfer_outstanding_balance', false),
            'approve_winner_transfer' => (bool) $request->input('approve_winner_transfer', false),
            'reason' => trim((string) $request->input('reason', '')),
            'client_uuid' => $request->input('client_uuid'),
        ];

        try {
            $ticket = $this->service->replaceMember(
                (int) $request->params['groupId'],
                (int) $request->params['ticketId'],
                $payload,
                $request->user['user_id'] ?? null,
                (string) ($request->user['role'] ?? 'staff')
            );
        } catch (InvalidArgumentException $e) {
            $code = str_contains(strtolower($e->getMessage()), 'not found') ? 404 : 422;
            Response::error($e->getMessage(), $code);
        }

        Response::success($ticket, 'Member replaced on ticket');
    }

    public function replacePreview(Request $request): void
    {
        $effectiveDate = trim((string) $request->input('effective_date', date('Y-m-d')));
        try {
            $preview = $this->service->replacePreview(
                (int) $request->params['groupId'],
                (int) $request->params['ticketId'],
                $effectiveDate
            );
        } catch (InvalidArgumentException $e) {
            $code = str_contains(strtolower($e->getMessage()), 'not found') ? 404 : 422;
            Response::error($e->getMessage(), $code);
        }

        Response::success($preview);
    }

    public function transfers(Request $request): void
    {
        $ticketId = $request->input('ticket_id') ? (int) $request->input('ticket_id') : null;
        Response::success($this->service->transferHistory((int) $request->params['groupId'], $ticketId));
    }

    public function destroy(Request $request): void
    {
        $reason = trim((string) $request->input('reason', ''));
        try {
            $this->service->delete(
                (int) $request->params['groupId'],
                (int) $request->params['ticketId'],
                $request->user['user_id'] ?? null,
                $reason
            );
        } catch (InvalidArgumentException $e) {
            $code = str_contains(strtolower($e->getMessage()), 'not found') ? 404 : 422;
            Response::error($e->getMessage(), $code);
        }

        Response::success(null, 'Ticket removed');
    }
}
