-- Add 'cheque' to payment_mode and store cheque metadata (number, date, issuing bank).
-- Preserves all existing payment records.
ALTER TABLE payments
    MODIFY COLUMN payment_mode ENUM('cash', 'upi', 'bank_transfer', 'cheque') NOT NULL,
    ADD COLUMN cheque_number VARCHAR(50) NULL AFTER transaction_reference,
    ADD COLUMN cheque_date DATE NULL AFTER cheque_number,
    ADD COLUMN cheque_bank VARCHAR(120) NULL AFTER cheque_date;
