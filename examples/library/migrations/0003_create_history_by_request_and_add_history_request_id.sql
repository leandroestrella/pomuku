ALTER TABLE history ADD COLUMN request_id TEXT;
CREATE INDEX history_by_request ON history (request_id) WHERE request_id IS NOT NULL;
