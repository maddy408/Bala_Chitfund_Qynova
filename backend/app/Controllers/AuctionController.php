<?php

namespace App\Controllers;

use App\Core\Controller;
use App\Core\Request;
use App\Core\Response;
use App\Helpers\Paginator;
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
        $p = Paginator::fromRequest($request, [
            'auction_date' => 'a.auction_date',
            'installment_number' => 'a.installment_number',
            'status' => 'a.status',
            'discount_amount' => 'a.discount_amount',
            'created_at' => 'a.created_at',
            'group_name' => 'g.name',
        ], 'auction_date', 'DESC');

        $status = trim((string) $request->input('status', ''));
        if ($status !== '' && !in_array($status, ['scheduled', 'completed', 'cancelled', 'all'], true)) {
            $status = '';
        }
        $auctionType = trim((string) $request->input('auction_type', ''));
        if ($auctionType !== '' && !in_array($auctionType, ['physical', 'online', 'all'], true)) {
            $auctionType = '';
        }

        $filters = [
            'group_id' => $request->input('group_id') ? (int) $request->input('group_id') : null,
            'status' => $status,
            'auction_type' => $auctionType,
            'from_date' => $request->input('from_date'),
            'to_date' => $request->input('to_date'),
            'search' => $p['search'],
        ];

        $result = $this->service->list($filters, $p['page'], $p['limit'], $p['sort_expr'], $p['sort_dir']);
        Response::success(Paginator::format($result['data'], $result['total'], $p['page'], $p['limit']));
    }

    public function bids(Request $request): void
    {
        $auctionId = (int) $request->params['id'];
        $p = Paginator::fromRequest($request, [
            'bid_amount' => 'b.bid_amount',
            'ticket_number' => 'gt.ticket_number',
            'member_name' => 'm.name',
            'bid_time' => 'b.bid_time',
        ], 'bid_amount', 'DESC');

        $result = $this->service->bids($auctionId, $p['search'], $p['page'], $p['limit'], $p['sort_expr'], $p['sort_dir']);
        Response::success(Paginator::format($result['data'], $result['total'], $p['page'], $p['limit']));
    }

    public function dividends(Request $request): void
    {
        $auctionId = (int) $request->params['id'];
        $p = Paginator::fromRequest($request, [
            'ticket_number' => 'gt.ticket_number',
            'member_name' => 'm.name',
            'amount' => 'd.amount',
        ], 'ticket_number', 'ASC');

        $result = $this->service->dividends($auctionId, $p['search'], $p['page'], $p['limit'], $p['sort_expr'], $p['sort_dir']);
        Response::success(Paginator::format($result['data'], $result['total'], $p['page'], $p['limit']));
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
            'installment_number' => 'integer',
            'auction_date' => 'required|date',
            'auction_type' => 'in:physical,online',
            'min_starting_amount' => 'required|numeric',
            'max_starting_amount' => 'required|numeric',
            'expected_discount_amount' => 'numeric',
        ]);
        $data['interested_ticket_ids'] = $request->body['interested_ticket_ids'] ?? [];

        try {
            $auction = $this->service->schedule($data, $request->user['user_id'] ?? null);
        } catch (InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        }

        Response::success($auction, 'Auction scheduled', 201);
    }

    public function update(Request $request): void
    {
        $data = $this->validate($request->body, [
            'installment_number' => 'integer',
            'auction_date' => 'required|date',
            'auction_type' => 'in:physical,online',
            'min_starting_amount' => 'required|numeric',
            'max_starting_amount' => 'required|numeric',
            'expected_discount_amount' => 'numeric',
        ]);

        try {
            $auction = $this->service->update((int) $request->params['id'], $data, $request->user['user_id'] ?? null);
        } catch (InvalidArgumentException $e) {
            $code = str_contains(strtolower($e->getMessage()), 'not found') ? 404 : 422;
            Response::error($e->getMessage(), $code);
        }

        Response::success($auction, 'Auction updated');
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

    public function addInterestedMembers(Request $request): void
    {
        $auctionId = (int) $request->params['id'];
        $rawIds = $request->body['group_ticket_ids'] ?? null;
        if (!is_array($rawIds) && isset($request->body['group_ticket_id'])) {
            $rawIds = [$request->body['group_ticket_id']];
        }
        if (!is_array($rawIds) || empty($rawIds)) {
            Response::error('Please select at least one eligible ticket', 422);
        }

        try {
            $items = $this->service->addInterestedMembers($auctionId, $rawIds, $request->user['user_id'] ?? null);
        } catch (InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        }

        Response::success($items, 'Interested members updated', 201);
    }

    public function removeInterestedMember(Request $request): void
    {
        $auctionId = (int) $request->params['id'];
        $ticketId = (int) $request->params['ticketId'];

        try {
            $items = $this->service->removeInterestedMember($auctionId, $ticketId, $request->user['user_id'] ?? null);
        } catch (InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        }

        Response::success($items, 'Interested member removed');
    }

    public function finalize(Request $request): void
    {
        $data = $this->validate($request->body, [
            'winning_bid_id' => 'integer',
            'winning_ticket_id' => 'integer',
            'discount_amount' => 'numeric',
            'bid_amount' => 'numeric',
        ]);

        $winningBidId = isset($data['winning_bid_id']) && $data['winning_bid_id'] !== '' ? (int) $data['winning_bid_id'] : 0;
        $winningTicketId = isset($data['winning_ticket_id']) && $data['winning_ticket_id'] !== '' ? (int) $data['winning_ticket_id'] : null;
        $rawDiscount = $data['discount_amount'] ?? ($data['bid_amount'] ?? null);
        $discountAmount = ($rawDiscount !== null && $rawDiscount !== '') ? (float) $rawDiscount : null;

        if ($winningBidId <= 0 && ($winningTicketId === null || $winningTicketId <= 0)) {
            Response::error('Please select a winning chit member/ticket or bid to confirm the auction', 422);
        }

        try {
            $auction = $this->service->finalize(
                (int) $request->params['id'],
                $winningBidId,
                $request->user['user_id'] ?? null,
                $winningTicketId,
                $discountAmount
            );
        } catch (InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        }

        Response::success($auction, 'Auction confirmed and winner approved');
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

        Response::success(null, 'Auction deleted');
    }

    public function cancel(Request $request): void
    {
        $reason = trim((string) $request->input('reason', ''));
        try {
            $auction = $this->service->cancel((int) $request->params['id'], $request->user['user_id'] ?? null, $reason);
        } catch (InvalidArgumentException $e) {
            $code = str_contains(strtolower($e->getMessage()), 'not found') ? 404 : 422;
            Response::error($e->getMessage(), $code);
        }

        Response::success($auction, 'Auction cancelled');
    }

    public function destroyBid(Request $request): void
    {
        $reason = trim((string) $request->input('reason', ''));
        try {
            $this->service->deleteBid(
                (int) $request->params['id'],
                (int) $request->params['bidId'],
                $request->user['user_id'] ?? null,
                $reason
            );
        } catch (InvalidArgumentException $e) {
            $code = str_contains(strtolower($e->getMessage()), 'not found') ? 404 : 422;
            Response::error($e->getMessage(), $code);
        }

        Response::success(null, 'Bid removed');
    }
}
