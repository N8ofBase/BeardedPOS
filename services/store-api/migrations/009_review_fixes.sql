-- What Square has given back on a paid order, tax and shipping included, so a refund's Beard Bucks and
-- royalties are settled once however often Square reports it.
ALTER TABLE store_orders
  ADD COLUMN refunded_cents integer NOT NULL DEFAULT 0 CHECK (refunded_cents >= 0);
CREATE INDEX store_orders_open ON store_orders (business_id, created_at) WHERE status = 'open';

-- A Behind the Beard session started with digits belongs to its device (the register's pos_tablets):
-- removing the device ends it. No foreign key, since the register's tables may not be here.
ALTER TABLE store_staff_sessions ADD COLUMN device_id uuid;

-- Requests counted per visitor and hour. The visitor is a hash of their address, and rows go after a day.
CREATE TABLE store_rate_limits (
  business_id  uuid NOT NULL,
  bucket       text NOT NULL,
  window_start timestamptz NOT NULL,
  hits         integer NOT NULL DEFAULT 0,
  is_demo      boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, bucket, window_start)
);
ALTER TABLE store_rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE store_rate_limits FORCE ROW LEVEL SECURITY;
CREATE POLICY store_rate_limits_own ON store_rate_limits
  USING (business_id = current_business_id())
  WITH CHECK (business_id = current_business_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON store_rate_limits TO pos_app;
CREATE TRIGGER store_rate_limits_updated_at BEFORE UPDATE ON store_rate_limits
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
