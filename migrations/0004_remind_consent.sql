-- Conversion step 8 (recovery, consent-gated): a payment reminder is sent only
-- when the buyer explicitly opted in on the checkout-failed or payment-returned
-- notice page, at most once per order. remind_consent is stored only for
-- signed-in buyers with a verified email on the account; guest orders can never
-- be reminded (identity unverified). remind_sent_at is written first, in the
-- same statement that claims the send, so a reminder can never fire twice.
ALTER TABLE orders ADD COLUMN remind_consent INTEGER DEFAULT 0;
ALTER TABLE orders ADD COLUMN remind_sent_at TEXT;
