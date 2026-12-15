<?php

namespace App\Controllers;

use App\Core\Controller;
use App\Core\Request;
use App\Core\Response;
use App\Helpers\Paginator;
use App\Services\PaymentService;
use InvalidArgumentException;

class PaymentController extends Controller
{
    private PaymentService $service;

    public function __construct()
    {
        $this->service = new PaymentService();
    }

    public function index(Request $request): void
    {
        $p = Paginator::fromRequest($request, [
            'created_at' => 'p.created_at',
            'payment_date' => 'p.payment_date',
            'amount' => 'p.amount',
            'receipt_number' => 'p.receipt_number',
            'payment_mode' => 'p.payment_mode',
        ], 'created_at', 'DESC');

        $paymentType = trim((string) $request->input('payment_type', ''));
        if ($paymentType !== '' && !in_array($paymentType, ['collection', 'prize', 'refund'], true)) {
            $paymentType = '';
        }
        $paymentMode = trim((string) $request->input('payment_mode', ''));
        if ($paymentMode !== '' && !in_array($paymentMode, ['cash', 'upi', 'bank_transfer', 'cheque'], true)) {
            $paymentMode = '';
        }
        $status = trim((string) $request->input('status', ''));
        if ($status !== '' && !in_array($status, ['pending_approval', 'approved', 'completed', 'cancelled'], true)) {
            $status = '';
        }

        $filters = [
            'payment_type' => $paymentType,
            'payment_mode' => $paymentMode,
            'status' => $status,
            'member_id' => $request->input('member_id'),
            'group_id' => $request->input('group_id'),
            'bank_account_id' => $request->input('bank_account_id'),
            'from_date' => $request->input('from_date'),
            'to_date' => $request->input('to_date'),
            'search' => $p['search'],
        ];

        $result = $this->service->list(
            $filters,
            $p['page'],
            $p['limit'],
            $p['sort_expr'],
            $p['sort_dir'],
            $p['cursor']
        );

        $extra = [];
        if ($p['cursor'] !== null && !empty($result['data'])) {
            $last = end($result['data']);
            $extra['next_cursor'] = (int) $last['id'];
        }

        Response::success(Paginator::format($result['data'], $result['total'], $p['page'], $p['limit'], $extra));
    }

    public function store(Request $request): void
    {
        $data = $this->validate($request->body, [
            'installment_id' => 'required|integer',
            'amount' => 'required|numeric',
            'payment_mode' => 'required|in:cash,upi,bank_transfer,cheque',
            'payment_date' => 'required|date',
        ]);
        $data['bank_account_id'] = $request->body['bank_account_id'] ?? null;
        $data['transaction_reference'] = $request->body['transaction_reference'] ?? null;
        $data['cheque_number'] = $request->body['cheque_number'] ?? null;
        $data['cheque_date'] = $request->body['cheque_date'] ?? null;
        $data['cheque_bank'] = $request->body['cheque_bank'] ?? null;
        $data['client_uuid'] = $request->body['client_uuid'] ?? null;

        try {
            $payment = $this->service->collect($data, $request->user['user_id'] ?? null);
        } catch (InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        }

        Response::success($payment, 'Payment recorded', 201);
    }

    public function storeBulk(Request $request): void
    {
        $data = $this->validate($request->body, [
            'payment_mode' => 'required|in:cash,upi,bank_transfer,cheque',
            'payment_date' => 'required|date',
        ]);
        $data['allocations'] = $request->body['allocations'] ?? null;
        $data['bank_account_id'] = $request->body['bank_account_id'] ?? null;
        $data['transaction_reference'] = $request->body['transaction_reference'] ?? null;
        $data['cheque_number'] = $request->body['cheque_number'] ?? null;
        $data['cheque_date'] = $request->body['cheque_date'] ?? null;
        $data['cheque_bank'] = $request->body['cheque_bank'] ?? null;
        $data['client_uuid'] = $request->body['client_uuid'] ?? null;

        try {
            $payment = $this->service->collectBulk($data, $request->user['user_id'] ?? null);
        } catch (InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        }

        Response::success($payment, 'Payment recorded', 201);
    }

    public function receipt(Request $request): void
    {
        $payment = $this->service->find((int) $request->params['id']);
        if (!$payment) {
            Response::error('Payment not found', 404);
        }
        Response::success($payment);
    }

    public function reverse(Request $request): void
    {
        $reason = trim((string) $request->input('reason', ''));
        try {
            $payment = $this->service->reverse((int) $request->params['id'], $request->user['user_id'] ?? null, $reason);
        } catch (InvalidArgumentException $e) {
            $code = str_contains(strtolower($e->getMessage()), 'not found') ? 404 : 422;
            Response::error($e->getMessage(), $code);
        }

        Response::success($payment, 'Payment reversed');
    }

    public function update(Request $request): void
    {
        $data = $this->validate($request->body, [
            'payment_mode' => 'required|in:cash,upi,bank_transfer,cheque',
            'payment_date' => 'required|date',
            'reason' => 'required',
        ]);
        $data['bank_account_id'] = $request->body['bank_account_id'] ?? null;
        $data['transaction_reference'] = $request->body['transaction_reference'] ?? null;
        $data['cheque_number'] = $request->body['cheque_number'] ?? null;
        $data['cheque_date'] = $request->body['cheque_date'] ?? null;
        $data['cheque_bank'] = $request->body['cheque_bank'] ?? null;

        try {
            $payment = $this->service->updateDetails(
                (int) $request->params['id'],
                $data,
                $request->user['user_id'] ?? null
            );
        } catch (InvalidArgumentException $e) {
            $code = str_contains(strtolower($e->getMessage()), 'not found') ? 404 : 422;
            Response::error($e->getMessage(), $code);
        }

        Response::success($payment, 'Payment details updated');
    }

    public function refundInstallment(Request $request): void
    {
        $data = $this->validate($request->body, [
            'amount' => 'required|numeric',
            'payment_mode' => 'required|in:cash,upi,bank_transfer,cheque',
            'payment_date' => 'required|date',
            'reason' => 'required',
        ]);
        $data['payment_id'] = $request->body['payment_id'] ?? null;
        $data['bank_account_id'] = $request->body['bank_account_id'] ?? null;
        $data['transaction_reference'] = $request->body['transaction_reference'] ?? null;
        $data['cheque_number'] = $request->body['cheque_number'] ?? null;
        $data['cheque_date'] = $request->body['cheque_date'] ?? null;
        $data['cheque_bank'] = $request->body['cheque_bank'] ?? null;
        $data['client_uuid'] = $request->body['client_uuid'] ?? null;

        try {
            $refund = $this->service->refundInstallment(
                (int) $request->params['id'],
                $data,
                $request->user['user_id'] ?? null
            );
        } catch (InvalidArgumentException $e) {
            $code = str_contains(strtolower($e->getMessage()), 'not found') ? 404 : 422;
            Response::error($e->getMessage(), $code);
        }

        Response::success($refund, 'Refund recorded', 201);
    }

    public function destroy(Request $request): void
    {
        Response::error('Payments cannot be permanently deleted. Use payment reversal to cancel the transaction while preserving audit history.', 422);
    }
}
