<?php

namespace App\Controllers;

use App\Core\Controller;
use App\Core\Request;
use App\Core\Response;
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
        Response::success($this->service->list((int) $request->params['groupId']));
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
}
