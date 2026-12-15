<?php

namespace App\Controllers;

use App\Core\Controller;
use App\Core\Request;
use App\Core\Response;
use App\Helpers\Paginator;
use App\Services\PrizePaymentService;
use InvalidArgumentException;

class PrizePaymentController extends Controller
{
    private PrizePaymentService $service;

    public function __construct()
    {
        $this->service = new PrizePaymentService();
    }

    public function index(Request $request): void
    {
        $p = Paginator::fromRequest($request, [
            'finalized_at' => 'a.finalized_at',
            'prize_amount' => 'a.prize_amount',
            'group_name' => 'g.name',
            'winning_member_name' => 'm.name',
        ], 'finalized_at', 'DESC');

        $workflowStatus = trim((string) $request->input('workflow_status', ''));
        if ($workflowStatus !== '' && !in_array($workflowStatus, ['pending_approval', 'approved_pending_disbursement', 'partially_paid', 'disbursed', 'all'], true)) {
            $workflowStatus = '';
        }

        $fromDate = trim((string) $request->input('from_date', ''));
        if ($fromDate !== '' && !preg_match('/^\d{4}-\d{2}-\d{2}$/', $fromDate)) {
            $fromDate = '';
        }
        $toDate = trim((string) $request->input('to_date', ''));
        if ($toDate !== '' && !preg_match('/^\d{4}-\d{2}-\d{2}$/', $toDate)) {
            $toDate = '';
        }

        $result = $this->service->list([
            'group_id' => $request->input('group_id') ? (int) $request->input('group_id') : null,
            'workflow_status' => $workflowStatus,
            'from_date' => $fromDate,
            'to_date' => $toDate,
            'search' => $p['search'],
        ], $p['page'], $p['limit'], $p['sort_expr'], $p['sort_dir']);

        Response::success(Paginator::format($result['data'], $result['total'], $p['page'], $p['limit']));
    }

    public function approve(Request $request): void
    {
        try {
            $result = $this->service->approve((int) $request->params['auctionId'], $request->user['user_id'] ?? null);
        } catch (InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        }

        Response::success($result, 'Prize payment approved');
    }

    public function revokeApproval(Request $request): void
    {
        $reason = trim((string) $request->input('reason', ''));
        try {
            $result = $this->service->revokeApproval((int) $request->params['auctionId'], $request->user['user_id'] ?? null, $reason);
        } catch (InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        }

        Response::success($result, 'Prize approval revoked');
    }

    public function disburse(Request $request): void
    {
        $data = $this->validate($request->body, [
            'payment_mode' => 'required|in:cash,upi,bank_transfer,cheque',
            'payment_date' => 'required|date',
            'amount' => 'numeric',
        ]);
        $data['bank_account_id'] = $request->body['bank_account_id'] ?? null;
        $data['transaction_reference'] = $request->body['transaction_reference'] ?? null;
        $data['cheque_number'] = $request->body['cheque_number'] ?? null;
        $data['cheque_date'] = $request->body['cheque_date'] ?? null;
        $data['cheque_bank'] = $request->body['cheque_bank'] ?? null;
        $data['verification_notes'] = $request->body['verification_notes'] ?? null;
        $data['client_uuid'] = $request->body['client_uuid'] ?? null;

        try {
            $payment = $this->service->disburse((int) $request->params['auctionId'], $data, $request->user['user_id'] ?? null);
        } catch (InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        }

        Response::success($payment, 'Prize disbursed');
    }
}
