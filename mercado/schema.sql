-- OnlyStar Pro · Mercado (etapa 1). Solo crea tablas nuevas (prefijo mk_).
CREATE TABLE IF NOT EXISTS mk_sellers (
  id TEXT PRIMARY KEY,
  handle TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  headline TEXT DEFAULT '',
  bio TEXT DEFAULT '',
  avatar_url TEXT DEFAULT '',
  country TEXT DEFAULT '',
  contact_email TEXT DEFAULT '',
  payout_wallet TEXT DEFAULT '',          -- wallet USDT del vendedor (pagos manuales)
  verified INTEGER DEFAULT 0,
  status TEXT DEFAULT 'pending',          -- pending | active | blocked
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS mk_listings (
  id TEXT PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  seller_id TEXT NOT NULL,
  category TEXT NOT NULL,                 -- diseno | clipping | video | ecommerce
  title TEXT NOT NULL,
  summary TEXT DEFAULT '',
  description TEXT DEFAULT '',
  cover_url TEXT DEFAULT '',
  packages_json TEXT NOT NULL DEFAULT '[]',  -- [{name,price,days,includes}]
  tags TEXT DEFAULT '',
  status TEXT DEFAULT 'pending',          -- pending | active | paused | rejected
  orders_count INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS mk_listings_cat ON mk_listings(category, status);

CREATE TABLE IF NOT EXISTS mk_orders (
  id TEXT PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,              -- código que ve el comprador
  listing_id TEXT NOT NULL,
  seller_id TEXT NOT NULL,
  package_name TEXT NOT NULL,
  price_usd REAL NOT NULL,                -- precio del paquete
  buyer_fee_usd REAL NOT NULL DEFAULT 0,
  total_usd REAL NOT NULL,                -- lo que paga el comprador
  seller_net_usd REAL NOT NULL,           -- lo que recibe el vendedor
  buyer_name TEXT NOT NULL,
  buyer_email TEXT NOT NULL,
  brief TEXT DEFAULT '',
  status TEXT DEFAULT 'pendiente_pago',   -- pendiente_pago | pagado_retenido | entregado | liberado | cancelado | reembolsado
  pay_provider TEXT DEFAULT '',
  pay_invoice_id TEXT DEFAULT '',
  pay_status TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS mk_messages (
  id TEXT PRIMARY KEY,
  order_id TEXT DEFAULT '',
  listing_id TEXT DEFAULT '',
  sender TEXT NOT NULL,                   -- buyer | seller | admin
  body TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);
