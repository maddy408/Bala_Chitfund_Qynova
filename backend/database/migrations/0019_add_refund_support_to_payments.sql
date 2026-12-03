-- Add 'refund' to payment_type and link refunds to the original payment transaction
ALTER TABLE payments
    MODIFY COLUMN payment_type ENUM('collection', 'prize', 'refund') NOT NULL,
    ADD COLUMN refund_of_payment_id INT UNSIGNED NULL AFTER auction_id,
    ADD KEY idx_payments_refund_of (refund_of_payment_id),
    ADD CONSTRAINT fk_payments_refund_of FOREIGN KEY (refund_of_payment_id) REFERENCES payments (id) ON DELETE RESTRICT;
