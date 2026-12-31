-- Money given back on paid website orders (refunded in Square), copied here line by line so royalties
-- go down with it. Amounts are positive; the royalties report subtracts them in the month they're given.

CREATE TABLE web_refund_lines (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id  uuid NOT NULL REFERENCES businesses (id) ON DELETE CASCADE,
  order_id     uuid NOT NULL,
  -- The web_sale_lines row's position on that order.
  position     integer NOT NULL CHECK (position > 0),
  product_id   uuid NOT NULL,
  -- Units and their cost come back only once the whole order is refunded: Square's amount alone
  -- doesn't say which items a part refund was for.
  qty          integer NOT NULL CHECK (qty >= 0),
  amount_cents integer NOT NULL CHECK (amount_cents >= 0),
  cost_cents   integer NOT NULL CHECK (cost_cents >= 0),
  refunded_at  timestamptz NOT NULL,
  is_demo      boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (business_id, product_id) REFERENCES products (business_id, id) ON DELETE CASCADE
);
CREATE INDEX web_refund_lines_order ON web_refund_lines (business_id, order_id);
CREATE INDEX web_refund_lines_when ON web_refund_lines (business_id, refunded_at);

ALTER TABLE web_refund_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE web_refund_lines FORCE ROW LEVEL SECURITY;
CREATE POLICY web_refund_lines_own ON web_refund_lines
  USING (business_id = current_business_id())
  WITH CHECK (business_id = current_business_id());
CREATE TRIGGER web_refund_lines_updated_at BEFORE UPDATE ON web_refund_lines
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
GRANT SELECT, INSERT, DELETE ON web_refund_lines TO pos_app;
REVOKE UPDATE ON web_refund_lines FROM pos_app;
