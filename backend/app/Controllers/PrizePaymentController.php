<?php

namespace App\Controllers;

use App\Core\Controller;
use App\Core\Request;
use App\Core\Response;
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
        Response::success($this->service->list());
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

    public function disburse(Request $request): void
    {
        $data = $this->validate($request->body, [
            'payment_mode' => 'required|in:cash,upi,bank_transfer',
            'payment_date' => 'required|date',
            'amount' => 'numeric',
        ]);

        try {
            $payment = $this->service->disburse((int) $request->params['auctionId'], $data, $request->user['user_id'] ?? null);
        } catch (InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        }

        Response::success($payment, 'Prize disbursed');
    }
}
