<?php

namespace App\Services;

use App\Config\Database;
use App\Helpers\Audit;
use App\Repositories\AuctionBidRepository;
use App\Repositories\AuctionRepository;
use App\Repositories\ChitGroupRepository;
use App\Repositories\DividendRepository;
use App\Repositories\GroupTicketRepository;
use InvalidArgumentException;

class AuctionService
{
    public function __construct(
        private AuctionRepository $auctions = new AuctionRepository(),
        private AuctionBidRepository $bids = new AuctionBidRepository(),
        private DividendRepository $dividends = new DividendRepository(),
        private ChitGroupRepository $groups = new ChitGroupRepository(),
        private GroupTicketRepository $tickets = new GroupTicketRepository(),
    ) {
    }

    public function list(?int $groupId): array
    {
        return $this->auctions->list($groupId);
    }

    public function find(int $id): ?array
    {
        $auction = $this->auctions->find($id);
        if (!$auction) {
            return null;
        }

        $auction['bids'] = $this->bids->forAuction($id);
        $auction['eligible_tickets'] = $this->tickets->activeTicketsForGroup((int) $auction['group_id']);
        $auction['dividends'] = $this->dividends->forAuction($id);

        return $auction;
    }

    public function schedule(array $data, ?int $userId): array
    {
        $minStartingAmount = $this->parseAmount($data['min_starting_amount'] ?? null, 'Minimum starting amount', true);
        $maxStartingAmount = $this->parseAmount($data['max_starting_amount'] ?? null, 'Maximum starting amount', true);
        $expectedDiscountAmount = $this->parseAmount($data['expected_discount_amount'] ?? null, 'Expected discount amount', false);

        if ($maxStartingAmount < $minStartingAmount) {
            throw new InvalidArgumentException('Maximum starting amount must be greater than or equal to minimum starting amount');
        }

        if ($expectedDiscountAmount !== null && ($expectedDiscountAmount < $minStartingAmount || $expectedDiscountAmount > $maxStartingAmount)) {
            throw new InvalidArgumentException('Expected discount amount must be between the minimum and maximum starting amounts');
        }

        $group = $this->groups->find((int) $data['group_id']);
        if (!$group) {
            throw new InvalidArgumentException('Chit group not found');
        }

        $installmentNumber = (int) $data['installment_number'];
        if ($installmentNumber < 1 || $installmentNumber > (int) $group['duration_months']) {
            throw new InvalidArgumentException("Installment number must be between 1 and {$group['duration_months']}");
        }

        if ($this->auctions->isInstallmentNumberUsed((int) $data['group_id'], $installmentNumber)) {
            throw new InvalidArgumentException("An auction for installment #$installmentNumber already exists in this group");
        }

        $data['min_starting_amount'] = $minStartingAmount;
        $data['max_starting_amount'] = $maxStartingAmount;
        $data['expected_discount_amount'] = $expectedDiscountAmount;

        $id = $this->auctions->create($data, $userId);
        Audit::log($userId, 'schedule', 'auction', $id, [
            'group_id' => $data['group_id'],
            'min_starting_amount' => $minStartingAmount,
            'max_starting_amount' => $maxStartingAmount,
            'expected_discount_amount' => $expectedDiscountAmount,
        ]);

        return $this->auctions->find($id);
    }

    /**
     * Validates and normalizes a non-negative monetary input to 2 decimal places.
     */
    private function parseAmount(mixed $value, string $label, bool $required): ?float
    {
        if ($value === null || $value === '') {
            if ($required) {
                throw new InvalidArgumentException("$label is required");
            }
            return null;
        }

        if (is_bool($value) || !is_scalar($value)) {
            throw new InvalidArgumentException("$label must be a valid amount");
        }

        $trimmed = trim((string) $value);
        if ($trimmed === '' || !is_numeric($trimmed)) {
            throw new InvalidArgumentException("$label must be a valid amount");
        }

        if (str_starts_with($trimmed, '-')) {
            throw new InvalidArgumentException("$label cannot be negative");
        }

        $amount = (float) $trimmed;
        if (!is_finite($amount)) {
            throw new InvalidArgumentException("$label must be a valid amount");
        }
        if ($amount < 0) {
            throw new InvalidArgumentException("$label cannot be negative");
        }
        if ($amount > 999999999999.99) {
            throw new InvalidArgumentException("$label exceeds the maximum allowed amount");
        }
        if (!str_contains(strtolower($trimmed), 'e') && str_contains($trimmed, '.')) {
            $fraction = explode('.', $trimmed, 2)[1];
            if (strlen($fraction) > 2) {
                throw new InvalidArgumentException("$label can have at most 2 decimal places");
            }
        }

        $rounded = round($amount, 2);
        return $rounded == 0.0 ? 0.0 : $rounded;
    }

    public function addBid(int $auctionId, array $data, ?int $userId): array
    {
        if (!empty($data['client_uuid'])) {
            $existing = $this->bids->findByClientUuid($data['client_uuid']);
            if ($existing) {
                return $existing;
            }
        }

        $auction = $this->auctions->find($auctionId);
        if (!$auction) {
            throw new InvalidArgumentException('Auction not found');
        }
        if ($auction['status'] !== 'scheduled') {
            throw new InvalidArgumentException('Bids can only be recorded on a scheduled auction');
        }

        $ticket = $this->tickets->find((int) $data['group_ticket_id']);
        if (!$ticket || (int) $ticket['group_id'] !== (int) $auction['group_id']) {
            throw new InvalidArgumentException('Ticket does not belong to this group');
        }
        if ($ticket['status'] !== 'active') {
            throw new InvalidArgumentException('This ticket has already won a previous auction and is permanently excluded');
        }

        $bidAmount = (float) $data['bid_amount'];
        if ($bidAmount <= 0 || $bidAmount >= (float) $auction['chit_value']) {
            throw new InvalidArgumentException('Bid amount must be greater than zero and less than the chit value');
        }

        $id = $this->bids->create([
            'auction_id' => $auctionId,
            'group_ticket_id' => $ticket['id'],
            'bid_amount' => $bidAmount,
            'client_uuid' => $data['client_uuid'] ?? null,
        ], $userId);

        Audit::log($userId, 'bid', 'auction_bid', $id, ['auction_id' => $auctionId, 'amount' => $bidAmount]);

        return $this->bids->find($id);
    }

    /**
     * Finalizes an auction: picks the winning bid, distributes the ENTIRE discount
     * equally across every ticket in the group (including the winner's own ticket),
     * and permanently excludes the winning ticket from future auctions in this group.
     * No commission is deducted. Once finalized, results are frozen (see note below).
     */
    public function finalize(int $auctionId, int $winningBidId, ?int $userId): array
    {
        $auction = $this->auctions->find($auctionId);
        if (!$auction) {
            throw new InvalidArgumentException('Auction not found');
        }
        if ($auction['status'] !== 'scheduled') {
            throw new InvalidArgumentException('This auction has already been finalized or cancelled');
        }

        $winningBid = $this->bids->find($winningBidId);
        if (!$winningBid || (int) $winningBid['auction_id'] !== $auctionId) {
            throw new InvalidArgumentException('Selected bid does not belong to this auction');
        }

        $winningTicket = $this->tickets->find((int) $winningBid['group_ticket_id']);
        if (!$winningTicket || $winningTicket['status'] !== 'active') {
            throw new InvalidArgumentException('Winning ticket is not eligible (already won a previous auction)');
        }

        $discountAmount = (float) $winningBid['bid_amount'];
        $ticketCount = (int) $auction['ticket_count'];
        $dividendPerTicket = round($discountAmount / $ticketCount, 2);
        $prizeAmount = round((float) $auction['chit_value'] - $discountAmount, 2);

        $allTickets = $this->tickets->forGroup((int) $auction['group_id']);

        $pdo = Database::connection();
        $pdo->beginTransaction();

        try {
            $this->bids->markWinner($pdo, $winningBidId);

            $this->auctions->finalize($pdo, $auctionId, [
                'winning_ticket_id' => $winningTicket['id'],
                'discount_amount' => $discountAmount,
                'dividend_per_ticket' => $dividendPerTicket,
                'prize_amount' => $prizeAmount,
            ], (int) $userId);

            $this->tickets->markWon($pdo, $winningTicket['id'], $auctionId);

            // Rule: the discount is split equally across every allocated ticket in
            // the group, including the winner's — a member with multiple tickets
            // receives multiple shares automatically since this loops per ticket.
            foreach ($allTickets as $ticket) {
                $this->dividends->createForTicket($pdo, $auctionId, (int) $ticket['id'], $dividendPerTicket);
            }

            $pdo->commit();
        } catch (\Throwable $e) {
            $pdo->rollBack();
            throw $e;
        }

        Audit::log($userId, 'finalize', 'auction', $auctionId, [
            'winning_ticket_id' => $winningTicket['id'],
            'discount_amount' => $discountAmount,
            'dividend_per_ticket' => $dividendPerTicket,
            'prize_amount' => $prizeAmount,
        ]);

        return $this->find($auctionId);
    }
}
