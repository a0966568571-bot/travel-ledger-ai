// 用 Node 內建的 SQLite 模擬 Cloudflare D1（prepare / bind / first / all / run / batch）
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

class Stmt {
  constructor(db, sql) { this.db = db; this.sql = sql; this.args = []; }
  bind(...a) { this.args = a.map((v) => (typeof v === 'boolean' ? (v ? 1 : 0) : v)); return this; }
  _exec() {
    const s = this.db.prepare(this.sql);
    if (/^\s*select/i.test(this.sql)) return { results: s.all(...this.args).map((r) => ({ ...r })), success: true };
    s.run(...this.args); return { results: [], success: true };
  }
  async all() { return this._exec(); }
  async run() { return this._exec(); }
  async first() { return this._exec().results[0] || null; }
}

export class FakeD1 {
  constructor() {
    this.db = new DatabaseSync(':memory:');
    this.db.exec(readFileSync(new URL('../../migrations/0001_init.sql', import.meta.url), 'utf8'));
  }
  prepare(sql) { return new Stmt(this.db, sql); }
  async batch(stmts) {
    this.db.exec('BEGIN');
    try { const r = stmts.map((s) => s._exec()); this.db.exec('COMMIT'); return r; }
    catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
}
