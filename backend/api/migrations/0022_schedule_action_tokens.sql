-- Tie guarded schedule resolution to the exact acknowledgement written in the transaction.
ALTER TABLE match_schedule_acknowledgements ADD COLUMN action_token TEXT;
