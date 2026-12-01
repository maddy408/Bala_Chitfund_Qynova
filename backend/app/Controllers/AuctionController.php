<?php

namespace App\Controllers;

use App\Core\Controller;
use App\Core\Request;
use App\Core\Response;
use App\Services\AuctionService;
use InvalidArgumentException;

class AuctionController extends Controller
{
    private AuctionService $service;

    public function __construct()
    {
        $this->service = new AuctionService();
    }

    public function index(Request $request): void
    {
        $groupId = $request->input('group_id') ? (int) $request->input('group_id') : null;
        Response::success($this->service->list($groupId));
    }

    public function show(Request $request): void
    {
        $auction = $this->service->find((int) $request->params['id']);
        if (!$auction) {
            Response::error('Auction not found', 404);
        }
        Response::success($auction);
    }

    public function store(Request $request): void
    {
        $data = $this->validate($request->body, [
            'group_id' => 'required|integer',
            'installment_number' => 'required|integer',
            'auction_date' => 'required|date',
            'auction_type' => 'in:physical,online',
            'min_starting_amount' => 'required|numeric',
            'max_starting_amount' => 'required|numeric',
            'expected_discount_amount' => 'numeric',
        ]);

        try {
            $auction = $this->service->schedule($data, $request->user['user_id'] ?? null);
        } catch (InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        }

        Response::success($auction, 'Auction scheduled', 201);
    }

    public function addBid(Request $request): void
    {
        $data = $this->validate($request->body, [
            'group_ticket_id' => 'required|integer',
            'bid_amount' => 'required|numeric',
        ]);

        try {
            $bid = $this->service->addBid((int) $request->params['id'], $data, $request->user['user_id'] ?? null);
        } catch (InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        }

        Response::success($bid, 'Bid recorded', 201);
    }

    public function finalize(Request $request): void
    {
        $data = $this->validate($request->body, [
            'winning_bid_id' => 'required|integer',
        ]);

        try {
            $auction = $this->service->finalize(
                (int) $request->params['id'],
                (int) $data['winning_bid_id'],
                $request->user['user_id'] ?? null
            );
        } catch (InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        }

        Response::success($auction, 'Auction finalized');
    }
}
