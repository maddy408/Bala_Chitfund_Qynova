<?php

namespace App\Services;

use App\Config\Database;
use App\Helpers\Audit;
use App\Repositories\AuctionBidRepository;
use App\Repositories\AuctionInterestedMemberRepository;
use App\Repositories\AuctionRepository;
use App\Repositories\ChitGroupRepository;
use App\Repositories\DividendRepository;
use App\Repositories\GroupTicketRepository;
use App\Repositories\InstallmentRepository;
use InvalidArgumentException;

class AuctionService
{
    public function __construct(
        private AuctionRepository $auctions = new AuctionRepository(),
        private AuctionBidRepository $bids = new AuctionBidRepository(),
        private AuctionInterestedMemberRepository $interestedMembers = new AuctionInterestedMemberRepository(),
        private DividendRepository $dividends = new DividendRepository(),
        private ChitGroupRepository $groups = new ChitGroupRepository(),
        private GroupTicketRepository $tickets = new GroupTicketRepository(),
        private InstallmentRepository $installments = new InstallmentRepository(),
    ) {
    }

    public function list(
        array $filters = [],
        int $page = 1,
        int $limit = 10,
        string $sortExpr = 'a.auction_date',
        string $sortDir = 'DESC'
    ): array {
        return $this->auctions->paginate($filters, $page, $limit, $sortExpr, $sortDir);
    }

    public function bids(
        int $auctionId,
        string $search = '',
        int $page = 1,
        int $limit = 10,
        string $sortExpr = 'b.bid_amount',
        string $sortDir = 'DESC'
    ): array {
        return $this->bids->forAuctionPaginated($auctionId, $search, $page, $limit, $sortExpr, $sortDir);
    }

    public function dividends(
        int $auctionId,
        string $search = '',
        int $page = 1,
        int $limit = 10,
        string $sortExpr = 'gt.ticket_number',
        string $sortDir = 'ASC'
    ): array {
        return $this->dividends->forAuctionPaginated($auctionId, $search, $page, $limit, $sortExpr, $sortDir);
    }

    public function find(int $id): ?array
    {
        $auction = $this->auctions->find($id);
        if (!$auction) {
            return null;
        }

        $auction['bids'] = $this->bids->forAuction($id);
        $auction['interested_members'] = $this->interestedMembers->forAuction($id);
        $auction['eligible_tickets'] = $this->tickets->activeTicketsForGroup((int) $auction['group_id']);
        $auction['dividends'] = $this->dividends->forAuction($id);

        if ($auction['status'] === 'completed' && !empty($auction['winning_ticket_id'])) {
            $prizeRow = $this->auctions->findPrizeWorkflowRow($id);
            if ($prizeRow) {
                $enriched = (new PrizePaymentService($this->auctions))->enrichWorkflowRow($prizeRow);
                $auction['paid_amount'] = $enriched['paid_amount'];
                $auction['remaining_balance'] = $enriched['remaining_balance'];
                $auction['workflow_status'] = $enriched['workflow_status'];
                $auction['payment_status_label'] = $enriched['payment_status_label'];
                $auction['prize_payments'] = $enriched['payments'];
                $auction['prize_payment_id'] = $enriched['payment_id'] ?? null;
                $auction['prize_receipt_number'] = $enriched['receipt_number'] ?? null;
            }
        }

        return $auction;
    }

    public function schedule(array $data, ?int $userId): array
    {
        $minStartingAmount = $this->parseAmount($data['min_starting_amount'] ?? null, 'Minimum auction bid', true);
        $maxStartingAmount = $this->parseAmount($data['max_starting_amount'] ?? null, 'Maximum auction bid', true);
        $expectedDiscountAmount = $this->parseAmount($data['expected_discount_amount'] ?? null, 'Expected bid', false);

        if ($maxStartingAmount < $minStartingAmount) {
            throw new InvalidArgumentException('Maximum auction bid must be greater than or equal to minimum auction bid');
        }

        if ($expectedDiscountAmount !== null && ($expectedDiscountAmount < $minStartingAmount || $expectedDiscountAmount > $maxStartingAmount)) {
            throw new InvalidArgumentException('Expected bid must be between the minimum and maximum auction bids');
        }

        $group = $this->groups->find((int) $data['group_id']);
        if (!$group) {
            throw new InvalidArgumentException('Chit group not found');
        }
        if ($group['status'] !== 'active') {
            throw new InvalidArgumentException('Auctions can only be scheduled for an active chit group');
        }

        $installmentNumber = (isset($data['installment_number']) && $data['installment_number'] !== '' && $data['installment_number'] !== null)
            ? (int) $data['installment_number']
            : $this->auctions->nextInstallmentNumber((int) $data['group_id']);
        $data['installment_number'] = $installmentNumber;

        if ($installmentNumber < 1 || $installmentNumber > (int) $group['duration_months']) {
            throw new InvalidArgumentException("Installment number must be between 1 and {$group['duration_months']}");
        }

        if ($this->auctions->isInstallmentNumberUsed((int) $data['group_id'], $installmentNumber)) {
            throw new InvalidArgumentException("An auction for installment #$installmentNumber already exists in this group");
        }

        $data['min_starting_amount'] = $minStartingAmount;
        $data['max_starting_amount'] = $maxStartingAmount;
        $data['expected_discount_amount'] = $expectedDiscountAmount;

        $interestedTicketIds = $this->validateInterestedTicketIds(
            (int) $data['group_id'],
            is_array($data['interested_ticket_ids'] ?? null) ? $data['interested_ticket_ids'] : []
        );

        $pdo = Database::connection();
        $pdo->beginTransaction();
        try {
            $id = $this->auctions->create($data, $userId);
            if (!empty($interestedTicketIds)) {
                $this->interestedMembers->addMany($pdo, $id, $interestedTicketIds, $userId);
            }
            $pdo->commit();
        } catch (\Throwable $e) {
            $pdo->rollBack();
            throw $e;
        }

        Audit::log($userId, 'schedule', 'auction', $id, [
            'group_id' => $data['group_id'],
            'min_starting_amount' => $minStartingAmount,
            'max_starting_amount' => $maxStartingAmount,
            'expected_discount_amount' => $expectedDiscountAmount,
            'interested_count' => count($interestedTicketIds),
        ]);

        return $this->find($id);
    }

    private function validateInterestedTicketIds(int $groupId, array $rawIds): array
    {
        $cleanIds = [];
        foreach ($rawIds as $rawId) {
            $tid = (int) $rawId;
            if ($tid <= 0 || in_array($tid, $cleanIds, true)) {
                continue;
            }
            $ticket = $this->tickets->find($tid);
            if (!$ticket || (int) $ticket['group_id'] !== $groupId) {
                throw new InvalidArgumentException('Selected interested ticket does not belong to this chit group');
            }
            if ($ticket['status'] !== 'active') {
                throw new InvalidArgumentException("Ticket #{$ticket['ticket_number']} has already won an auction in this group and cannot be added");
            }
            $cleanIds[] = $tid;
        }
        return $cleanIds;
    }

    public function addInterestedMembers(int $auctionId, array $rawTicketIds, ?int $userId): array
    {
        $auction = $this->auctions->find($auctionId);
        if (!$auction) {
            throw new InvalidArgumentException('Auction not found');
        }
        if (($auction['group_status'] ?? 'active') !== 'active') {
            throw new InvalidArgumentException('Cannot update interested members for a closed or cancelled chit group');
        }
        if ($auction['status'] !== 'scheduled') {
            throw new InvalidArgumentException('Interested members can only be updated before auction confirmation');
        }

        $ticketIds = $this->validateInterestedTicketIds((int) $auction['group_id'], $rawTicketIds);
        if (empty($ticketIds)) {
            throw new InvalidArgumentException('Please select at least one eligible ticket');
        }

        if (count($ticketIds) === 1 && $this->interestedMembers->exists($auctionId, $ticketIds[0])) {
            throw new InvalidArgumentException('This ticket is already added to interested members');
        }

        $pdo = Database::connection();
        $pdo->beginTransaction();
        try {
            $this->interestedMembers->addMany($pdo, $auctionId, $ticketIds, $userId);
            $pdo->commit();
        } catch (\Throwable $e) {
            $pdo->rollBack();
            throw $e;
        }

        Audit::log($userId, 'add_interested_members', 'auction', $auctionId, [
            'group_ticket_ids' => $ticketIds,
        ]);

        return $this->interestedMembers->forAuction($auctionId);
    }

    public function removeInterestedMember(int $auctionId, int $ticketId, ?int $userId): array
    {
        $auction = $this->auctions->find($auctionId);
        if (!$auction) {
            throw new InvalidArgumentException('Auction not found');
        }
        if (($auction['group_status'] ?? 'active') !== 'active') {
            throw new InvalidArgumentException('Cannot update interested members for a closed or cancelled chit group');
        }
        if ($auction['status'] !== 'scheduled') {
            throw new InvalidArgumentException('Interested members can only be removed before auction confirmation');
        }

        $this->interestedMembers->remove($auctionId, $ticketId);
        Audit::log($userId, 'remove_interested_member', 'auction', $auctionId, [
            'group_ticket_id' => $ticketId,
        ]);

        return $this->interestedMembers->forAuction($auctionId);
    }

    public function update(int $id, array $data, ?int $userId): array
    {
        $auction = $this->auctions->find($id);
        if (!$auction) {
            throw new InvalidArgumentException('Auction not found');
        }
        if (($auction['group_status'] ?? 'active') !== 'active') {
            throw new InvalidArgumentException('Cannot edit an auction belonging to a closed or cancelled chit group');
        }
        if ($auction['status'] !== 'scheduled') {
            throw new InvalidArgumentException("Only scheduled auctions can be edited (current status: {$auction['status']}). Use cancellation or reversal workflows instead.");
        }

        $minStartingAmount = $this->parseAmount($data['min_starting_amount'] ?? null, 'Minimum auction bid', true);
        $maxStartingAmount = $this->parseAmount($data['max_starting_amount'] ?? null, 'Maximum auction bid', true);
        $expectedDiscountAmount = $this->parseAmount($data['expected_discount_amount'] ?? null, 'Expected bid', false);

        if ($maxStartingAmount < $minStartingAmount) {
            throw new InvalidArgumentException('Maximum auction bid must be greater than or equal to minimum auction bid');
        }
        if ($expectedDiscountAmount !== null && ($expectedDiscountAmount < $minStartingAmount || $expectedDiscountAmount > $maxStartingAmount)) {
            throw new InvalidArgumentException('Expected bid must be between the minimum and maximum auction bids');
        }

        $group = $this->groups->find((int) $auction['group_id']);
        $installmentNumber = isset($data['installment_number']) ? (int) $data['installment_number'] : (int) $auction['installment_number'];
        if ($group && ($installmentNumber < 1 || $installmentNumber > (int) $group['duration_months'])) {
            throw new InvalidArgumentException("Installment number must be between 1 and {$group['duration_months']}");
        }
        if ($installmentNumber !== (int) $auction['installment_number'] && $this->auctions->isInstallmentNumberUsed((int) $auction['group_id'], $installmentNumber, $id)) {
            throw new InvalidArgumentException("An auction for installment #$installmentNumber already exists in this group");
        }

        $existingBids = $this->bids->forAuction($id);
        foreach ($existingBids as $bid) {
            $amt = (float) $bid['bid_amount'];
            if ($amt < $minStartingAmount || $amt > $maxStartingAmount) {
                throw new InvalidArgumentException("Existing bid of {$amt} falls outside the new auction bid range ({$minStartingAmount} – {$maxStartingAmount}).");
            }
        }

        $this->auctions->update($id, [
            'installment_number' => $installmentNumber,
            'auction_date' => $data['auction_date'] ?? $auction['auction_date'],
            'auction_time' => $data['auction_time'] ?? $auction['auction_time'],
            'auction_type' => $data['auction_type'] ?? $auction['auction_type'],
            'min_starting_amount' => $minStartingAmount,
            'max_starting_amount' => $maxStartingAmount,
            'expected_discount_amount' => $expectedDiscountAmount,
            'notes' => $data['notes'] ?? $auction['notes'],
        ]);

        Audit::log($userId, 'update', 'auction', $id, [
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
        if (($auction['group_status'] ?? 'active') !== 'active') {
            throw new InvalidArgumentException('Bids cannot be recorded for a closed or cancelled chit group');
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
        if ($this->bids->findForAuctionAndTicket($auctionId, (int) $ticket['id'])) {
            throw new InvalidArgumentException('A bid has already been recorded for this ticket in this auction');
        }

        $bidAmount = (float) $data['bid_amount'];
        if ($bidAmount <= 0 || $bidAmount >= (float) $auction['chit_value']) {
            throw new InvalidArgumentException('Bid amount must be greater than zero and less than the chit value');
        }
        $minBid = $auction['min_starting_amount'] !== null ? (float) $auction['min_starting_amount'] : null;
        $maxBid = $auction['max_starting_amount'] !== null ? (float) $auction['max_starting_amount'] : null;
        if ($minBid !== null && $bidAmount < $minBid) {
            throw new InvalidArgumentException("Bid amount cannot be less than the minimum auction bid ({$minBid})");
        }
        if ($maxBid !== null && $maxBid > 0 && $bidAmount > $maxBid) {
            throw new InvalidArgumentException("Bid amount cannot exceed the maximum auction bid ({$maxBid})");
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
     * Confirms/finalizes an auction: picks the winning bid or eligible ticket,
     * auto-approves the selected winner, distributes the ENTIRE discount equally
     * across every ticket in the group (including the winner's own ticket),
     * and permanently excludes the winning ticket from future auctions in this group.
     * Payment settlement remains a separate operation.
     */
    public function finalize(
        int $auctionId,
        int $winningBidId,
        ?int $userId,
        ?int $winningTicketId = null,
        ?float $discountOverride = null
    ): array {
        $auction = $this->auctions->find($auctionId);
        if (!$auction) {
            throw new InvalidArgumentException('Auction not found');
        }
        if (($auction['group_status'] ?? 'active') !== 'active') {
            throw new InvalidArgumentException('Cannot finalize an auction in a closed or cancelled chit group');
        }
        if ($auction['status'] !== 'scheduled') {
            throw new InvalidArgumentException('This auction has already been finalized or cancelled');
        }

        $winningBid = null;
        $winningTicket = null;
        $discountAmount = 0.0;

        if ($winningBidId > 0) {
            $winningBid = $this->bids->find($winningBidId);
            if (!$winningBid || (int) $winningBid['auction_id'] !== $auctionId) {
                throw new InvalidArgumentException('Selected bid does not belong to this auction');
            }
            $winningTicket = $this->tickets->find((int) $winningBid['group_ticket_id']);
            $discountAmount = (float) $winningBid['bid_amount'];
        } elseif ($winningTicketId !== null && $winningTicketId > 0) {
            $winningTicket = $this->tickets->find($winningTicketId);
            if (!$winningTicket || (int) $winningTicket['group_id'] !== (int) $auction['group_id']) {
                throw new InvalidArgumentException('Selected ticket does not belong to this group');
            }

            $existingForTicket = array_values(array_filter(
                $this->bids->forAuction($auctionId),
                fn (array $b) => (int) $b['group_ticket_id'] === $winningTicketId
            ));

            if ($discountOverride !== null) {
                $parsedDiscount = $this->parseAmount($discountOverride, 'Bid / Discount amount', true);
                if ($parsedDiscount <= 0 || $parsedDiscount >= (float) $auction['chit_value']) {
                    throw new InvalidArgumentException('Bid amount must be greater than zero and less than the chit value');
                }
                $minBid = $auction['min_starting_amount'] !== null ? (float) $auction['min_starting_amount'] : null;
                $maxBid = $auction['max_starting_amount'] !== null ? (float) $auction['max_starting_amount'] : null;
                if ($minBid !== null && $parsedDiscount < $minBid) {
                    throw new InvalidArgumentException("Bid amount cannot be less than the minimum auction bid ({$minBid})");
                }
                if ($maxBid !== null && $maxBid > 0 && $parsedDiscount > $maxBid) {
                    throw new InvalidArgumentException("Bid amount cannot exceed the maximum auction bid ({$maxBid})");
                }
                $discountAmount = $parsedDiscount;
                foreach ($existingForTicket as $b) {
                    if (abs((float) $b['bid_amount'] - $discountAmount) < 0.005) {
                        $winningBidId = (int) $b['id'];
                        break;
                    }
                }
            } elseif (!empty($existingForTicket)) {
                $winningBid = $existingForTicket[0]; // forAuction orders by bid_amount DESC
                $winningBidId = (int) $winningBid['id'];
                $discountAmount = (float) $winningBid['bid_amount'];
            } else {
                throw new InvalidArgumentException('Please enter a bid/discount amount or select a recorded bid for the winning ticket');
            }
        } else {
            throw new InvalidArgumentException('Please select a winning chit member/ticket or bid to confirm the auction');
        }

        if (!$winningTicket || $winningTicket['status'] !== 'active') {
            throw new InvalidArgumentException('Winning ticket is not eligible (already won a previous auction)');
        }

        $allTickets = $this->tickets->forGroup((int) $auction['group_id']);
        $actualTicketCount = count($allTickets);
        if ($actualTicketCount <= 0) {
            throw new InvalidArgumentException('Cannot finalize auction: no allocated tickets found in this group');
        }

        // Split the discount across every ticket ACTUALLY allocated in the group, not
        // the group's configured ticket_count (which may exceed how many tickets have
        // been sold/assigned) — dividing by the configured count previously left most
        // of the discount unaccounted for whenever a group wasn't fully subscribed.
        // Amounts are computed in integer paise so the per-ticket dividends always sum
        // to exactly the discount amount; any leftover paisa from rounding is assigned
        // to the first tickets in ticket-number order.
        $totalPaise = (int) round($discountAmount * 100);
        $basePaise = intdiv($totalPaise, $actualTicketCount);
        $remainderPaise = $totalPaise - ($basePaise * $actualTicketCount);
        $dividendPerTicket = round($discountAmount / $actualTicketCount, 2);
        $prizeAmount = round((float) $auction['chit_value'] - $discountAmount, 2);
        $collectionPerTicket = round($prizeAmount / $actualTicketCount, 2);

        $group = $this->groups->find((int) $auction['group_id']);
        $configuredExtra = round((float) ($group['winner_extra_monthly_amount'] ?? 0), 2);
        $winnerExtraAmount = $configuredExtra > 0 ? $configuredExtra : 0.0;
        $completionDate = date('Y-m-d');

        $pdo = Database::connection();
        $pdo->beginTransaction();
        $adjustedInstallments = 0;

        try {
            $lock = $pdo->getAttribute(\PDO::ATTR_DRIVER_NAME) === 'sqlite' ? '' : ' FOR UPDATE';
            $lockStmt = $pdo->prepare("SELECT status FROM auctions WHERE id = :id$lock");
            $lockStmt->execute(['id' => $auctionId]);
            $lockedAuction = $lockStmt->fetch();
            if (!$lockedAuction || $lockedAuction['status'] !== 'scheduled') {
                throw new InvalidArgumentException('This auction has already been finalized or cancelled');
            }

            if ($winningBidId <= 0) {
                $winningBidId = $this->bids->create([
                    'auction_id' => $auctionId,
                    'group_ticket_id' => (int) $winningTicket['id'],
                    'bid_amount' => $discountAmount,
                ], $userId);
            }

            $this->bids->markWinner($pdo, $winningBidId);

            $this->auctions->finalize($pdo, $auctionId, [
                'winning_ticket_id' => $winningTicket['id'],
                'discount_amount' => $discountAmount,
                'dividend_per_ticket' => $dividendPerTicket,
                'prize_amount' => $prizeAmount,
                'winner_extra_monthly_amount' => $winnerExtraAmount,
            ], $userId);

            $this->tickets->markWon($pdo, $winningTicket['id'], $auctionId);

            if ($winnerExtraAmount > 0) {
                $adjustedInstallments = $this->installments->applyWinnerExtraAmount(
                    $pdo,
                    (int) $winningTicket['id'],
                    (int) $auction['installment_number'],
                    $winnerExtraAmount,
                    $completionDate
                );
            }

            // Rule: the discount is split equally across every allocated ticket in
            // the group, including the winner's — a member with multiple tickets
            // receives multiple shares automatically since this loops per ticket.
            foreach ($allTickets as $index => $ticket) {
                $ticketPaise = $basePaise + ($index < $remainderPaise ? 1 : 0);
                $this->dividends->createForTicket($pdo, $auctionId, (int) $ticket['id'], round($ticketPaise / 100, 2));
            }

            $updatedInstallments = $this->installments->setInstallmentPeriodBaseDue(
                $pdo,
                (int) $auction['group_id'],
                (int) $auction['installment_number'],
                $collectionPerTicket
            );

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
            'collection_per_ticket' => $collectionPerTicket,
            'winner_extra_monthly_amount' => $winnerExtraAmount,
            'adjusted_installments' => $adjustedInstallments,
            'updated_installments' => $updatedInstallments,
        ]);

        (new ChitGroupService())->evaluateCompletion((int) $auction['group_id'], $userId);

        return $this->find($auctionId);
    }

    public function delete(int $id, ?int $userId, string $reason = ''): void
    {
        $auction = $this->auctions->find($id);
        if (!$auction) {
            throw new InvalidArgumentException('Auction not found');
        }
        if ($auction['status'] !== 'scheduled') {
            throw new InvalidArgumentException('Completed or cancelled auctions cannot be permanently deleted. Use controlled cancellation instead.');
        }
        if ((int) ($auction['bids_count'] ?? 0) > 0) {
            throw new InvalidArgumentException('Cannot delete an auction that already has bids recorded. Cancel the auction or remove bids first.');
        }

        $this->auctions->delete($id);
        Audit::log($userId, 'delete', 'auction', $id, [
            'group_id' => (int) $auction['group_id'],
            'group_code' => $auction['group_code'],
            'installment_number' => (int) $auction['installment_number'],
            'reason' => trim($reason) !== '' ? trim($reason) : 'Removed unused scheduled auction',
        ]);
    }

    public function cancel(int $id, ?int $userId, string $reason = ''): array
    {
        $auction = $this->auctions->find($id);
        if (!$auction) {
            throw new InvalidArgumentException('Auction not found');
        }
        if ($auction['status'] === 'cancelled') {
            throw new InvalidArgumentException('Auction is already cancelled');
        }
        if (($auction['group_status'] ?? 'active') === 'completed') {
            throw new InvalidArgumentException('Cannot cancel an auction in a completed chit group');
        }

        $cleanReason = trim($reason);
        if ($auction['status'] === 'scheduled') {
            $this->auctions->cancelScheduled($id);
            Audit::log($userId, 'cancel', 'auction', $id, [
                'group_id' => (int) $auction['group_id'],
                'group_code' => $auction['group_code'],
                'installment_number' => (int) $auction['installment_number'],
                'reason' => $cleanReason !== '' ? $cleanReason : 'Scheduled auction cancelled',
            ]);
            return $this->find($id);
        }

        // Completed auction: controlled reversal/cancellation with strict prize check and audit snapshot
        if ($cleanReason === '') {
            throw new InvalidArgumentException('A reason is required to cancel a completed auction');
        }
        if ((int) ($auction['active_prize_payments_count'] ?? 0) > 0) {
            throw new InvalidArgumentException('Cannot cancel this auction because the prize has already been disbursed. Reverse the prize payment first.');
        }

        $existingDividends = $this->dividends->forAuction($id);

        $pdo = Database::connection();
        $pdo->beginTransaction();
        try {
            if (!empty($auction['winning_ticket_id'])) {
                if ((float) ($auction['winner_extra_monthly_amount'] ?? 0) > 0) {
                    $this->installments->reverseWinnerExtraAmount(
                        $pdo,
                        (int) $auction['winning_ticket_id'],
                        (int) $auction['installment_number']
                    );
                }
                $this->tickets->resetWin($pdo, (int) $auction['winning_ticket_id']);
            }
            $this->bids->clearWinnerForAuction($pdo, $id);
            $this->dividends->deleteForAuction($pdo, $id);
            $this->installments->setInstallmentPeriodBaseDue(
                $pdo,
                (int) $auction['group_id'],
                (int) $auction['installment_number'],
                (float) $auction['monthly_installment']
            );
            $this->auctions->cancelCompleted($pdo, $id);
            $pdo->commit();
        } catch (\Throwable $e) {
            $pdo->rollBack();
            throw $e;
        }

        Audit::log($userId, 'cancel_completed', 'auction', $id, [
            'group_id' => (int) $auction['group_id'],
            'group_code' => $auction['group_code'],
            'installment_number' => (int) $auction['installment_number'],
            'previous_winning_ticket_id' => $auction['winning_ticket_id'] ? (int) $auction['winning_ticket_id'] : null,
            'previous_discount_amount' => $auction['discount_amount'],
            'previous_prize_amount' => $auction['prize_amount'],
            'reversed_dividends_count' => count($existingDividends),
            'reason' => $cleanReason,
        ]);

        return $this->find($id);
    }

    public function deleteBid(int $auctionId, int $bidId, ?int $userId, string $reason = ''): void
    {
        $auction = $this->auctions->find($auctionId);
        if (!$auction) {
            throw new InvalidArgumentException('Auction not found');
        }
        if ($auction['status'] !== 'scheduled') {
            throw new InvalidArgumentException('Bids can only be removed from a scheduled auction before finalization');
        }

        $bid = $this->bids->find($bidId);
        if (!$bid || (int) $bid['auction_id'] !== $auctionId) {
            throw new InvalidArgumentException('Bid not found for this auction');
        }
        if ((int) $bid['is_winner'] === 1) {
            throw new InvalidArgumentException('Winning bids cannot be deleted');
        }

        $this->bids->delete($bidId);
        Audit::log($userId, 'delete', 'auction_bid', $bidId, [
            'auction_id' => $auctionId,
            'group_ticket_id' => (int) $bid['group_ticket_id'],
            'bid_amount' => (float) $bid['bid_amount'],
            'reason' => trim($reason) !== '' ? trim($reason) : 'Removed mistaken bid before finalization',
        ]);
    }
}
