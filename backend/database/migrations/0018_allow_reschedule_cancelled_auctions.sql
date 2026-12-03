-- Allow re-scheduling an installment_number in a group when a prior auction was cancelled.
-- Uniqueness among non-cancelled auctions is enforced by AuctionService and AuctionRepository.
ALTER TABLE auctions
    ADD INDEX idx_auction_group_installment_status (group_id, installment_number, status),
    DROP INDEX uq_auction_group_installment;
