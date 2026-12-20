// d1.js — 讀進全部資料表、把寫入紀錄批次寫回 D1
import { TABLES } from './core.gen.js';

const LOADED = Object.keys(TABLES);            // receipts 不讀進記憶體（圖片很大），用到才查
const COLS = { ...TABLES, receipts: ['id', 'expense_id', 'mime', 'data', 'created_at'] };

export async function loadTables(db) {
  const res = await db.batch(LOADED.map((t) => db.prepare(`SELECT * FROM ${t}`)));
  const out = {};
  LOADED.forEach((t, i) => { out[t] = res[i].results || []; });
  return out;
}

function checkCol(table, col) {
  if (!COLS[table] || !COLS[table].includes(col)) throw new Error(`不允許的欄位 ${table}.${col}`);
}
const val = (v) => (v === undefined ? null : v);

export function journalToStatements(db, journal) {
  return journal.map((j) => {
    if (!COLS[j.table]) throw new Error('不允許的資料表 ' + j.table);
    if (j.op === 'insert') {
      const cols = Object.keys(j.row);
      cols.forEach((c) => checkCol(j.table, c));
      return db.prepare(`INSERT INTO ${j.table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`)
               .bind(...cols.map((c) => val(j.row[c])));
    }
    if (j.op === 'update') {
      const cols = Object.keys(j.patch);
      cols.forEach((c) => checkCol(j.table, c));
      return db.prepare(`UPDATE ${j.table} SET ${cols.map((c) => c + '=?').join(',')} WHERE id=?`)
               .bind(...cols.map((c) => val(j.patch[c])), j.id);
    }
    if (j.op === 'delete') {
      checkCol(j.table, j.field);
      return db.prepare(`DELETE FROM ${j.table} WHERE ${j.field}=?`).bind(j.value);
    }
    throw new Error('未知的寫入動作 ' + j.op);
  });
}

export async function flush(db, journal) {
  if (!journal.length) return;
  // D1 的 batch 是一個交易：全部成功或全部失敗
  await db.batch(journalToStatements(db, journal));
}
