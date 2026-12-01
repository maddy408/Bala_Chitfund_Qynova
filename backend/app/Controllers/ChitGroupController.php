<?php

namespace App\Controllers;

use App\Core\Controller;
use App\Core\Request;
use App\Core\Response;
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
        Response::success($this->service->list());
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
            'start_date' => 'required|date',
        ]);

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
}
