ALTER TABLE chit_groups ADD COLUMN winner_extra_monthly_amount REAL NOT NULL DEFAULT 0;
ALTER TABLE chit_groups ADD COLUMN winner_extra_effective_date TEXT NULL;

ALTER TABLE auctions ADD COLUMN winner_extra_monthly_amount REAL NOT NULL DEFAULT 0;

ALTER TABLE installments ADD COLUMN winner_extra_amount REAL NOT NULL DEFAULT 0;
