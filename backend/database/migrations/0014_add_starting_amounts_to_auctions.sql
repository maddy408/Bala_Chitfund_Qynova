ALTER TABLE auctions
    ADD COLUMN min_starting_amount DECIMAL(14, 2) NULL AFTER auction_type,
    ADD COLUMN max_starting_amount DECIMAL(14, 2) NULL AFTER min_starting_amount,
    ADD COLUMN expected_discount_amount DECIMAL(14, 2) NULL AFTER max_starting_amount;
