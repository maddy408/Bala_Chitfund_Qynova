<?php

namespace App\Controllers;

use App\Core\Controller;
use App\Core\Request;
use App\Core\Response;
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
        $filters = [
            'payment_type' => $request->input('payment_type'),
            'member_id' => $request->input('member_id'),
            'from_date' => $request->input('from_date'),
            'to_date' => $request->input('to_date'),
        ];
        Response::success($this->service->list($filters));
    }

    public function store(Request $request): void
    {
        $data = $this->validate($request->body, [
            'installment_id' => 'required|integer',
            'amount' => 'required|numeric',
            'payment_mode' => 'required|in:cash,upi,bank_transfer',
            'payment_date' => 'required|date',
        ]);

        try {
            $payment = $this->service->collect($data, $request->user['user_id'] ?? null);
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
}
