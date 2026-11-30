ALTER TABLE auctions
    ADD COLUMN prize_approved_at DATETIME NULL AFTER prize_amount,
    ADD COLUMN prize_approved_by INT UNSIGNED NULL AFTER prize_approved_at,
    ADD CONSTRAINT fk_auctions_prize_approved_by FOREIGN KEY (prize_approved_by) REFERENCES users (id) ON DELETE SET NULL;
