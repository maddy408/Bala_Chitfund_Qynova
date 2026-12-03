ALTER TABLE chit_groups
    ADD COLUMN winner_extra_monthly_amount DECIMAL(14, 2) NOT NULL DEFAULT 0.00 AFTER monthly_installment,
    ADD COLUMN winner_extra_effective_date DATE NULL AFTER winner_extra_monthly_amount;

ALTER TABLE auctions
    ADD COLUMN winner_extra_monthly_amount DECIMAL(14, 2) NOT NULL DEFAULT 0.00 AFTER prize_amount;

ALTER TABLE installments
    ADD COLUMN winner_extra_amount DECIMAL(14, 2) NOT NULL DEFAULT 0.00 AFTER due_amount;
