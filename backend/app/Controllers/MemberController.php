<?php

namespace App\Controllers;

use App\Core\Controller;
use App\Core\Request;
use App\Core\Response;
use App\Helpers\Paginator;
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
        $p = Paginator::fromRequest($request, [
            'name' => 'm.name',
            'member_code' => 'm.member_code',
            'phone' => 'm.phone',
            'created_at' => 'm.created_at',
        ], 'name', 'ASC');

        $statusParam = trim((string) $request->input('status', 'active'));
        $isActive = match ($statusParam) {
            'inactive', '0' => 0,
            'all' => null,
            default => 1,
        };

        $result = $this->service->list(
            $p['search'],
            $p['page'],
            $p['limit'],
            $p['sort_expr'],
            $p['sort_dir'],
            $isActive,
            $p['cursor']
        );

        $extra = [];
        if ($p['cursor'] !== null && !empty($result['data'])) {
            $last = end($result['data']);
            $extra['next_cursor'] = (int) $last['id'];
        }

        Response::success(Paginator::format($result['data'], $result['total'], $p['page'], $p['limit'], $extra));
    }

    public function options(Request $request): void
    {
        $search = trim((string) $request->input('search', ''));
        Response::success($this->service->options($search));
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
        $p = Paginator::fromRequest($request, [
            'payment_date' => 'p.payment_date',
            'amount' => 'p.amount',
            'payment_type' => 'p.payment_type',
            'payment_mode' => 'p.payment_mode',
            'created_at' => 'p.created_at',
        ], 'payment_date', 'DESC');

        $filters = [
            'search' => $p['search'],
            'payment_type' => trim((string) $request->input('payment_type', '')),
            'payment_mode' => trim((string) $request->input('payment_mode', '')),
        ];

        $ledger = $this->service->ledger(
            (int) $request->params['id'],
            $filters,
            $p['page'],
            $p['limit'],
            $p['sort_expr'],
            $p['sort_dir']
        );
        if (!$ledger) {
            Response::error('Member not found', 404);
        }

        $payPage = $ledger['payments_page'];
        Response::success([
            'tickets' => $ledger['tickets'],
            'payments' => Paginator::format($payPage['data'], $payPage['total'], $p['page'], $p['limit']),
        ]);
    }

    public function store(Request $request): void
    {
        $data = $this->validate($request->body, [
            'name' => 'required|max:150',
            'phone' => 'required|phone',
            'alt_phone' => 'phone',
            'email' => 'email|max:150',
            'nominee_phone' => 'phone',
            'guarantor_phone' => 'phone',
        ]);

        try {
            $member = $this->service->create($data, $request->user['user_id'] ?? null);
        } catch (InvalidArgumentException $e) {
            $existing = $this->service->findByPhone((string) ($data['phone'] ?? ''));
            if (!$existing && !empty($data['id_proof_type']) && !empty($data['id_proof_number'])) {
                $existing = $this->service->findByIdProof((string) $data['id_proof_type'], (string) $data['id_proof_number']);
            }
            Response::error(
                $e->getMessage(),
                422,
                $existing ? ['existing_member' => $existing, 'phone' => [$e->getMessage()]] : null
            );
        }
        Response::success($member, 'Member created', 201);
    }

    public function update(Request $request): void
    {
        $data = $this->validate($request->body, [
            'name' => 'required|max:150',
            'phone' => 'required|phone',
            'alt_phone' => 'phone',
            'email' => 'email|max:150',
            'nominee_phone' => 'phone',
            'guarantor_phone' => 'phone',
        ]);

        try {
            $member = $this->service->update((int) $request->params['id'], $data, $request->user['user_id'] ?? null);
        } catch (InvalidArgumentException $e) {
            $code = str_contains(strtolower($e->getMessage()), 'not found') ? 404 : 422;
            Response::error($e->getMessage(), $code);
        }

        Response::success($member, 'Member updated');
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

        Response::success(null, 'Member deleted');
    }

    public function deactivate(Request $request): void
    {
        $reason = trim((string) $request->input('reason', ''));
        try {
            $member = $this->service->deactivate((int) $request->params['id'], $request->user['user_id'] ?? null, $reason);
        } catch (InvalidArgumentException $e) {
            $code = str_contains(strtolower($e->getMessage()), 'not found') ? 404 : 422;
            Response::error($e->getMessage(), $code);
        }

        Response::success($member, 'Member deactivated');
    }

    public function activate(Request $request): void
    {
        $reason = trim((string) $request->input('reason', ''));
        try {
            $member = $this->service->activate((int) $request->params['id'], $request->user['user_id'] ?? null, $reason);
        } catch (InvalidArgumentException $e) {
            $code = str_contains(strtolower($e->getMessage()), 'not found') ? 404 : 422;
            Response::error($e->getMessage(), $code);
        }

        Response::success($member, 'Member activated');
    }
}
