-- 欄位不指定型別：SQLite 會照寫入時的型別保存（數字就是數字），和原本試算表的行為一致
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value);
CREATE TABLE IF NOT EXISTS trips (id TEXT PRIMARY KEY, name, start_date, end_date, base_currency, owner_email, created_at, deleted_at, me_member_id);
CREATE TABLE IF NOT EXISTS trip_currencies (id TEXT PRIMARY KEY, trip_id, code, rate_to_base);
CREATE TABLE IF NOT EXISTS members (id TEXT PRIMARY KEY, trip_id, name, email, active, created_at);
CREATE TABLE IF NOT EXISTS expenses (id TEXT PRIMARY KEY, trip_id, date, item, amount_minor, currency, rate_used, amount_base_minor, payer_member_id, category, note, split_method, split_meta, prepaid, receipt_id, receipt_url, created_by, created_at, updated_at, deleted_at);
CREATE TABLE IF NOT EXISTS splits (id TEXT PRIMARY KEY, expense_id, member_id, share_minor);
CREATE TABLE IF NOT EXISTS settlements (id TEXT PRIMARY KEY, trip_id, date, from_member_id, to_member_id, amount_minor, note, created_at, deleted_at);
CREATE TABLE IF NOT EXISTS budgets (id TEXT PRIMARY KEY, trip_id, category, amount_base_minor);
CREATE TABLE IF NOT EXISTS categories (id TEXT PRIMARY KEY, trip_id, name, sort, deleted_at);
CREATE TABLE IF NOT EXISTS receipts (id TEXT PRIMARY KEY, expense_id, mime, data, created_at);
CREATE INDEX IF NOT EXISTS idx_splits_expense ON splits(expense_id);
INSERT OR IGNORE INTO meta (key, value) VALUES ('schema_version', 1);
