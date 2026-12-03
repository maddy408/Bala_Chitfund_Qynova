<?php

namespace App\Controllers;

use App\Core\Controller;
use App\Core\Request;
use App\Core\Response;
use App\Helpers\Paginator;
use App\Services\ChitGroupService;
use InvalidArgumentException;

class ChitGroupController extends Controller
{
    private ChitGroupService $service;

    public function __construct()
    {
        $this->service = new ChitGroupService();
    }

    public function index(Request $request): void
    {
        $p = Paginator::fromRequest($request, [
            'created_at' => 'g.created_at',
            'name' => 'g.name',
            'group_code' => 'g.group_code',
            'chit_value' => 'g.chit_value',
            'start_date' => 'g.start_date',
            'status' => 'g.status',
        ], 'created_at', 'DESC');

        $status = trim((string) $request->input('status', ''));
        if ($status !== '' && !in_array($status, ['active', 'completed', 'cancelled', 'all'], true)) {
            $status = '';
        }

        $result = $this->service->list([
            'search' => $p['search'],
            'status' => $status,
        ], $p['page'], $p['limit'], $p['sort_expr'], $p['sort_dir']);

        Response::success(Paginator::format($result['data'], $result['total'], $p['page'], $p['limit']));
    }

    public function options(Request $request): void
    {
        Response::success($this->service->options());
    }

    public function show(Request $request): void
    {
        $group = $this->service->find((int) $request->params['id']);
        if (!$group) {
            Response::error('Chit group not found', 404);
        }
        Response::success($group);
    }

    public function store(Request $request): void
    {
        $data = $this->validate($request->body, [
            'name' => 'required|max:150',
            'chit_value' => 'required|numeric',
            'ticket_count' => 'required|integer',
            'duration_months' => 'required|integer',
            'monthly_installment' => 'required|numeric',
            'winner_extra_monthly_amount' => 'numeric',
            'winner_extra_effective_date' => 'date',
            'start_date' => 'required|date',
        ]);

        if (array_key_exists('assignments', $request->body) && $request->body['assignments'] !== null && !is_array($request->body['assignments'])) {
            Response::error('assignments must be an array', 422);
        }

        try {
            $group = $this->service->create($data, $request->user['user_id'] ?? null);
        } catch (InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        }

        Response::success($group, 'Chit group created', 201);
    }

    public function update(Request $request): void
    {
        $data = $this->validate($request->body, [
            'name' => 'required|max:150',
            'chit_value' => 'numeric',
            'ticket_count' => 'integer',
            'duration_months' => 'integer',
            'monthly_installment' => 'numeric',
            'winner_extra_monthly_amount' => 'numeric',
            'winner_extra_effective_date' => 'date',
            'start_date' => 'date',
            'status' => 'in:active,completed,cancelled',
            'auction_day_of_month' => 'integer',
        ]);

        try {
            $group = $this->service->update((int) $request->params['id'], $data, $request->user['user_id'] ?? null);
        } catch (InvalidArgumentException $e) {
            $code = str_contains($e->getMessage(), 'not found') ? 404 : 422;
            Response::error($e->getMessage(), $code);
        }

        Response::success($group, 'Chit group updated');
    }

    public function destroy(Request $request): void
    {
        $reason = trim((string) $request->input('reason', ''));
        try {
            $this->service->delete((int) $request->params['id'], $request->user['user_id'] ?? null, $reason);
        } catch (InvalidArgumentException $e) {
            $code = str_contains(strtolower($e->getMessage()), 'not found') ? 404 : 422;
            Response::error($e->getMessage(), $code);
        }

        Response::success(null, 'Chit group deleted');
    }

    public function cancel(Request $request): void
    {
        $reason = trim((string) $request->input('reason', ''));
        try {
            $group = $this->service->cancel((int) $request->params['id'], $request->user['user_id'] ?? null, $reason);
        } catch (InvalidArgumentException $e) {
            $code = str_contains(strtolower($e->getMessage()), 'not found') ? 404 : 422;
            Response::error($e->getMessage(), $code);
        }

        Response::success($group, 'Chit group cancelled');
    }

    public function restore(Request $request): void
    {
        $reason = trim((string) $request->input('reason', ''));
        try {
            $group = $this->service->restore((int) $request->params['id'], $request->user['user_id'] ?? null, $reason);
        } catch (InvalidArgumentException $e) {
            $code = str_contains(strtolower($e->getMessage()), 'not found') ? 404 : 422;
            Response::error($e->getMessage(), $code);
        }

        Response::success($group, 'Chit group restored');
    }
}
