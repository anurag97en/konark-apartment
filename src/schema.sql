-- All money is stored in paise (1 rupee = 100 paise) so totals never drift.

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value JSONB NOT NULL
);

CREATE TABLE IF NOT EXISTS flats (
  id             SERIAL PRIMARY KEY,
  code           TEXT NOT NULL UNIQUE,
  floor          INT  NOT NULL,
  side           TEXT NOT NULL CHECK (side IN ('front','back','parking')),
  type           TEXT NOT NULL,
  monthly_amount BIGINT,                         -- null = use the society amount
  opening_due    BIGINT NOT NULL DEFAULT 0,      -- old arrears (+) or advance (-)
  billing_from   TEXT,                           -- 'YYYY-MM'
  active         BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS users (
  id              SERIAL PRIMARY KEY,
  name            TEXT NOT NULL,
  phone           TEXT NOT NULL UNIQUE,
  role            TEXT NOT NULL CHECK (role IN ('admin','owner','guard')),
  flat_id         INT REFERENCES flats(id),
  pin_hash        TEXT NOT NULL,
  must_change_pin BOOLEAN NOT NULL DEFAULT TRUE,
  active          BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS dues (
  id      SERIAL PRIMARY KEY,
  flat_id INT NOT NULL REFERENCES flats(id),
  month   TEXT NOT NULL,
  amount  BIGINT NOT NULL CHECK (amount >= 0),
  UNIQUE (flat_id, month)
);

CREATE TABLE IF NOT EXISTS files (
  id         SERIAL PRIMARY KEY,
  kind       TEXT NOT NULL CHECK (kind IN ('bill','visitor')),
  mime       TEXT NOT NULL,
  bytes      BYTEA NOT NULL,
  created_by INT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS payments (
  id           SERIAL PRIMARY KEY,
  flat_id      INT NOT NULL REFERENCES flats(id),
  amount       BIGINT NOT NULL CHECK (amount > 0),
  method       TEXT NOT NULL CHECK (method IN ('upi','cash','bank')),
  reference    TEXT,
  paid_on      DATE NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('pending','confirmed','rejected','void')),
  reason       TEXT,
  submitted_by INT NOT NULL REFERENCES users(id),
  decided_by   INT REFERENCES users(id),
  decided_at   TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS expenses (
  id           SERIAL PRIMARY KEY,
  title        TEXT NOT NULL,
  category     TEXT NOT NULL,
  amount       BIGINT NOT NULL CHECK (amount > 0),
  spent_on     DATE NOT NULL,
  paid_by_flat INT REFERENCES flats(id),         -- null = paid from the society fund
  note         TEXT,
  bill_id      INT REFERENCES files(id),
  status       TEXT NOT NULL CHECK (status IN ('pending','approved','rejected','void')),
  reason       TEXT,
  submitted_by INT NOT NULL REFERENCES users(id),
  decided_by   INT REFERENCES users(id),
  decided_at   TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS incomes (
  id          SERIAL PRIMARY KEY,
  title       TEXT NOT NULL,
  amount      BIGINT NOT NULL CHECK (amount > 0),
  received_on DATE NOT NULL,
  status      TEXT NOT NULL DEFAULT 'approved' CHECK (status IN ('approved','void')),
  reason      TEXT,
  created_by  INT NOT NULL REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS passes (
  id          SERIAL PRIMARY KEY,
  flat_id     INT NOT NULL REFERENCES flats(id),
  guest_name  TEXT NOT NULL,
  purpose     TEXT NOT NULL,
  code        TEXT NOT NULL,
  regular     BOOLEAN NOT NULL DEFAULT FALSE,
  valid_from  DATE NOT NULL,
  valid_until DATE NOT NULL,
  used_at     TIMESTAMPTZ,
  cancelled   BOOLEAN NOT NULL DEFAULT FALSE,
  created_by  INT NOT NULL REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS visitors (
  id          SERIAL PRIMARY KEY,
  flat_id     INT NOT NULL REFERENCES flats(id),
  name        TEXT NOT NULL,
  phone       TEXT,
  purpose     TEXT NOT NULL,
  vehicle     TEXT,
  photo_id    INT REFERENCES files(id),
  pass_id     INT REFERENCES passes(id),
  status      TEXT NOT NULL CHECK (status IN ('waiting','approved','denied','inside','exited','cancelled')),
  via         TEXT CHECK (via IN ('app','phone','pass')),
  created_by  INT NOT NULL REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_by  INT REFERENCES users(id),
  decided_at  TIMESTAMPTZ,
  entered_at  TIMESTAMPTZ,
  exited_at   TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS notifications (
  id         SERIAL PRIMARY KEY,
  user_id    INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type       TEXT NOT NULL,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL,
  link       TEXT,
  data       JSONB,
  read_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS reminder_log (
  flat_id INT  NOT NULL REFERENCES flats(id),
  kind    TEXT NOT NULL,
  sent_on DATE NOT NULL,
  PRIMARY KEY (flat_id, kind, sent_on)
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint   TEXT PRIMARY KEY,
  user_id    INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  keys       JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS visitors_flat_idx      ON visitors (flat_id, created_at DESC);
CREATE INDEX IF NOT EXISTS visitors_status_idx    ON visitors (status);
CREATE INDEX IF NOT EXISTS payments_flat_idx      ON payments (flat_id, status);
CREATE INDEX IF NOT EXISTS expenses_spent_idx     ON expenses (spent_on, status);
CREATE INDEX IF NOT EXISTS notifications_user_idx ON notifications (user_id, id DESC);
