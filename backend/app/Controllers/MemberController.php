<?php

namespace App\Controllers;

use App\Core\Controller;
use App\Core\Request;
use App\Core\Response;
use App\Services\MemberService;
use InvalidArgumentException;

class MemberController extends Controller
{
    private MemberService $service;

    public function __construct()
    {
        $this->service = new MemberService();
    }

    public function index(Request $request): void
    {
        $search = trim((string) $request->input('search', ''));
        $page = max(1, (int) $request->input('page', 1));
        $perPage = min(100, max(1, (int) $request->input('per_page', 20)));

        $result = $this->service->list($search, $page, $perPage);

        Response::success([
            'items' => $result['data'],
            'total' => $result['total'],
            'page' => $page,
            'per_page' => $perPage,
        ]);
    }

    public function show(Request $request): void
    {
        $member = $this->service->find((int) $request->params['id']);
        if (!$member) {
            Response::error('Member not found', 404);
        }
        Response::success($member);
    }

    public function ledger(Request $request): void
    {
        $ledger = $this->service->ledger((int) $request->params['id']);
        if (!$ledger) {
            Response::error('Member not found', 404);
        }
        Response::success($ledger);
    }

    public function store(Request $request): void
    {
        $data = $this->validate($request->body, [
            'name' => 'required|max:150',
            'phone' => 'required|max:20',
            'email' => 'email',
        ]);

        $member = $this->service->create($data, $request->user['user_id'] ?? null);
        Response::success($member, 'Member created', 201);
    }

    public function update(Request $request): void
    {
        $data = $this->validate($request->body, [
            'name' => 'required|max:150',
            'phone' => 'required|max:20',
            'email' => 'email',
        ]);

        try {
            $member = $this->service->update((int) $request->params['id'], $data, $request->user['user_id'] ?? null);
        } catch (InvalidArgumentException $e) {
            Response::error($e->getMessage(), 404);
        }

        Response::success($member, 'Member updated');
    }

    public function destroy(Request $request): void
    {
        try {
            $this->service->deactivate((int) $request->params['id'], $request->user['user_id'] ?? null);
        } catch (InvalidArgumentException $e) {
            Response::error($e->getMessage(), 404);
        }

        Response::success(null, 'Member deactivated');
    }
}
