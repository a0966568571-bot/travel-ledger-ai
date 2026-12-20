/**
 * Api.js — 前端呼叫的所有端點（google.script.run 會用到）
 *
 * 每個端點都回傳 { ok: true, data } 或 { ok: false, error: '中文訊息' }，
 * 前端只要看 ok 就好，不會看到 Apps Script 的原始 stack trace。
 */

function respond_(fn) {
  try {
    return { ok: true, data: fn() };
  } catch (e) {
    var msg = (e && e.message) ? e.message : String(e);
    console.error(msg + '\n' + (e && e.stack ? e.stack : ''));
    return { ok: false, error: msg };
  }
}

// ---------- 身分 ----------

function currentUserEmail_() {
  try {
    var e = Session.getActiveUser().getEmail();
    return e || '';
  } catch (err) {
    return '';   // 消費者 Google 帳號在某些部署設定下拿不到，屬正常
  }
}

/**
 * 決定「我是誰」，依序：
 * 1. Google 帳號 email 對得上某位成員
 * 2. 旅程上存的 me_member_id（建立旅程時預設第一位成員，可在設定改；存在資料庫，手機電腦同步）
 * 3. 舊版前端記在瀏覽器的選擇（前端讀到後會自動寫回資料庫）
 * 4. 都沒有就當作第一位成員，不再每次詢問
 * 回傳 { id, source }
 */
function resolveMe_(members, claimedMemberId, tripMeId) {
  function has(id) {
    return !!id && members.some(function (m) { return String(m.id) === String(id); });
  }
  var email = currentUserEmail_();
  if (email) {
    for (var i = 0; i < members.length; i++) {
      if (str_(members[i].email).toLowerCase() === email.toLowerCase()) return { id: members[i].id, source: 'email' };
    }
  }
  if (has(tripMeId)) return { id: String(tripMeId), source: 'trip' };
  if (has(claimedMemberId)) return { id: String(claimedMemberId), source: 'claimed' };
  if (members.length) return { id: members[0].id, source: 'default' };
  return { id: null, source: '' };
}

// ---------- 讀取 ----------

function apiBootstrap() {
  return respond_(function () {
    var core = cachedJson_('boot', buildBootCore_);
    // 因人、因日而異的欄位不放進快取
    core.email = currentUserEmail_();
    core.timezone = tripTimeZone_();
    core.today = todayStr_();
    return core;
  });
}

function buildBootCore_() {
  var trips = readTable_('trips').filter(function (t) { return !isDeleted_(t); });

  // 首頁要顯示每趟旅程的摘要，這裡一次算完，避免前端逐趟再問一次
  var allMembers = readTable_('members');
  var allExpenses = readTable_('expenses').filter(function (e) { return !isDeleted_(e); });

  var byTrip = {};
  allExpenses.forEach(function (e) {
    var k = str_(e.trip_id);
    if (!byTrip[k]) byTrip[k] = { n: 0, sum: 0, last: '' };
    byTrip[k].n += 1;
    byTrip[k].sum += num_(e.amount_base_minor);
    var d = dateStr_(e.date);
    if (d > byTrip[k].last) byTrip[k].last = d;
  });

  var tripList = trips.map(function (t) {
    var k = str_(t.id);
    var st = byTrip[k] || { n: 0, sum: 0, last: '' };
    return {
      id: k, name: str_(t.name),
      startDate: dateStr_(t.start_date), endDate: dateStr_(t.end_date),
      createdAt: str_(t.created_at),
      memberNames: allMembers.filter(function (m) { return String(m.trip_id) === k; })
                             .map(function (m) { return str_(m.name); }),
      expenseCount: st.n, totalBaseMinor: st.sum, lastDate: st.last
    };
  }).sort(function (a, b) {
    var ka = a.startDate || a.createdAt, kb = b.startDate || b.createdAt;
    return ka < kb ? 1 : (ka > kb ? -1 : 0);   // 新的旅程排前面
  });

  // 建立新旅程時「用過的幣別排前面」：依旅程新到舊，不重複，刪掉的旅程不算
  var order = {};
  tripList.forEach(function (t, i) { order[t.id] = i; });
  var usedCurrencies = [];
  readTable_('trip_currencies')
    .filter(function (c) { return order[str_(c.trip_id)] !== undefined && str_(c.code).trim(); })
    .sort(function (a, b) { return order[str_(a.trip_id)] - order[str_(b.trip_id)]; })
    .forEach(function (c) {
      var code = str_(c.code).trim().toUpperCase();
      if (usedCurrencies.indexOf(code) < 0) usedCurrencies.push(code);
    });

  return { categories: DEFAULT_CATEGORIES, trips: tripList, usedCurrencies: usedCurrencies };
}

function apiGetTrip(tripId, claimedMemberId) {
  return respond_(function () { return buildTripBundle_(tripId, claimedMemberId); });
}

/** 讀取整趟旅程：共用資料走快取，「我是誰」依每次請求各自判斷 */
function buildTripBundle_(tripId, claimedMemberId) {
  var core = cachedJson_('trip:' + tripId, function () { return buildTripCore_(tripId); });
  var me = resolveMe_(core.members, claimedMemberId, core.trip.meMemberId);
  core.meId = me.id;
  core.meSource = me.source;
  core.myEmail = currentUserEmail_();
  return core;
}

function buildTripCore_(tripId) {
  var trip = findById_('trips', tripId);
  if (!trip || isDeleted_(trip)) throw new Error('找不到這趟旅程');

  var currencies = readTable_('trip_currencies')
    .filter(function (c) { return String(c.trip_id) === String(tripId); })
    .map(function (c) { return { id: str_(c.id), code: str_(c.code).toUpperCase(), rate: num_(c.rate_to_base) }; });

  var members = readTable_('members')
    .filter(function (m) { return String(m.trip_id) === String(tripId); })
    .map(function (m) {
      return { id: str_(m.id), name: str_(m.name), email: str_(m.email),
               active: String(m.active) !== 'false' && String(m.active) !== 'FALSE' };
    });

  var rawExpenses = readTable_('expenses')
    .filter(function (e) { return String(e.trip_id) === String(tripId) && !isDeleted_(e); });

  var expenseIds = {};
  rawExpenses.forEach(function (e) { expenseIds[str_(e.id)] = true; });

  var allSplits = readTable_('splits')
    .filter(function (s) { return expenseIds[str_(s.expense_id)]; })
    .map(function (s) {
      return { expenseId: str_(s.expense_id), memberId: str_(s.member_id), shareMinor: num_(s.share_minor) };
    });

  var splitsByExpense = {};
  allSplits.forEach(function (s) {
    (splitsByExpense[s.expenseId] = splitsByExpense[s.expenseId] || []).push(s);
  });

  var expenses = rawExpenses.map(function (e, rowOrder) {
    var meta = {};
    try { meta = e.split_meta ? JSON.parse(e.split_meta) : {}; } catch (x) { meta = {}; }
    return {
      id: str_(e.id),
      date: dateStr_(e.date),
      item: str_(e.item),
      amountMinor: num_(e.amount_minor),
      currency: str_(e.currency).toUpperCase(),
      rateUsed: num_(e.rate_used),
      amountBaseMinor: num_(e.amount_base_minor),
      payerMemberId: str_(e.payer_member_id),
      category: str_(e.category),
      note: str_(e.note),
      splitMethod: str_(e.split_method),
      splitMeta: meta,
      prepaid: bool_(e.prepaid),
      receiptId: str_(e.receipt_id),
      receiptUrl: str_(e.receipt_url),
      createdBy: str_(e.created_by),
      createdAt: tsKey_(e.created_at),
      updatedAt: tsKey_(e.updated_at),
      _i: rowOrder,
      splits: splitsByExpense[str_(e.id)] || []
    };
  });
  // 日期新的在前；同一天內最後編輯的在前（沒有編輯時間就用建立時間，都相同就依試算表列序）
  expenses.sort(function (a, b) {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    var ka = a.updatedAt || a.createdAt, kb = b.updatedAt || b.createdAt;
    if (ka !== kb) return ka < kb ? 1 : -1;
    return b._i - a._i;
  });
  expenses.forEach(function (e) { delete e._i; });

  var settlements = readTable_('settlements')
    .filter(function (s) { return String(s.trip_id) === String(tripId) && !isDeleted_(s); })
    .map(function (s) {
      return { id: str_(s.id), date: dateStr_(s.date), fromMemberId: str_(s.from_member_id),
               toMemberId: str_(s.to_member_id), amountMinor: num_(s.amount_minor), note: str_(s.note) };
    });

  var catRows = readTable_('categories')
    .filter(function (c) { return String(c.trip_id) === String(tripId) && !isDeleted_(c); })
    .sort(function (a, b) { return num_(a.sort) - num_(b.sort); });
  var categories = catRows.length
    ? catRows.map(function (c) { return { id: str_(c.id), name: str_(c.name) }; })
    : DEFAULT_CATEGORIES.map(function (n) { return { id: '', name: n }; });

  var budgets = readTable_('budgets')
    .filter(function (b) { return String(b.trip_id) === String(tripId); })
    .map(function (b) { return { id: str_(b.id), category: str_(b.category), amountBaseMinor: num_(b.amount_base_minor) }; });

  var balances = computeBalances(members, expenses, allSplits, settlements);
  var transfers = suggestTransfers(balances);

  return {
    trip: {
      id: str_(trip.id), name: str_(trip.name),
      startDate: dateStr_(trip.start_date), endDate: dateStr_(trip.end_date),
      baseCurrency: str_(trip.base_currency) || BASE_CURRENCY,
      ownerEmail: str_(trip.owner_email),
      meMemberId: str_(trip.me_member_id)
    },
    currencies: currencies,
    members: members,
    expenses: expenses,
    settlements: settlements,
    budgets: budgets,
    categories: categories,
    balances: balances,
    transfers: transfers
  };
}

/** 把時間欄位轉成可排序的 ISO 字串（試算表可能把寫進去的 ISO 字串自動轉成日期） */
function tsKey_(v) {
  if (v instanceof Date) return isNaN(v.getTime()) ? '' : v.toISOString();
  var s = str_(v);
  var t = Date.parse(s);
  return isNaN(t) ? s : new Date(t).toISOString();
}

function findById_(table, id) {
  var rows = readTable_(table);
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].id) === String(id)) return rows[i];
  }
  return null;
}

// ---------- 旅程 ----------

function apiCreateTrip(p) {
  return respond_(function () {
    return withLock_(function () {
      var name = str_(p.name).trim();
      if (!name) throw new Error('請填旅程名稱');

      var currencies = (p.currencies || []).filter(function (c) { return str_(c.code).trim(); });
      currencies.forEach(function (c) {
        if (!(Number(c.rate) > 0)) throw new Error('幣別 ' + c.code + ' 的匯率必須大於 0');
      });

      var memberNames = (p.members || []).map(function (m) { return str_(m.name || m).trim(); })
                                         .filter(function (n) { return n; });
      if (memberNames.length === 0) throw new Error('請至少加入一位成員');
      var seen = {};
      memberNames.forEach(function (n) {
        if (seen[n]) throw new Error('成員名稱重複：' + n);
        seen[n] = true;
      });

      var tripId = uuid_();
      var memberRows = (p.members || []).map(function (m) {
        return { id: uuid_(), trip_id: tripId, name: str_(m.name || m).trim(),
                 email: str_(m.email || '').trim(), active: true, created_at: nowIso_() };
      }).filter(function (m) { return m.name; });

      insert_('trips', {
        id: tripId, name: name,
        start_date: str_(p.startDate) || todayStr_(),
        end_date: str_(p.endDate),
        base_currency: BASE_CURRENCY,
        owner_email: currentUserEmail_(),
        me_member_id: memberRows[0].id,   // 預設第一位成員是「我」，之後可在設定改
        created_at: nowIso_(), deleted_at: ''
      });

      insertMany_('trip_currencies', currencies.map(function (c) {
        return { id: uuid_(), trip_id: tripId, code: str_(c.code).trim().toUpperCase(),
                 rate_to_base: Number(c.rate) };
      }));

      insertMany_('categories', DEFAULT_CATEGORIES.map(function (n, i) {
        return { id: uuid_(), trip_id: tripId, name: n, sort: i, deleted_at: '' };
      }));

      insertMany_('members', memberRows);

      return { tripId: tripId };
    });
  });
}

function apiUpdateTrip(tripId, patch) {
  return respond_(function () {
    return withLock_(function () {
      var p = {};
      if (patch.name !== undefined) {
        if (!str_(patch.name).trim()) throw new Error('旅程名稱不可空白');
        p.name = str_(patch.name).trim();
      }
      if (patch.startDate !== undefined) p.start_date = str_(patch.startDate);
      if (patch.endDate !== undefined) p.end_date = str_(patch.endDate);
      if (Object.keys(p).length) update_('trips', tripId, p);

      // 匯率調整只影響「之後」新增的帳，既有紀錄的 rate_used 不動
      if (patch.currencies) {
        var existing = readTable_('trip_currencies')
          .filter(function (c) { return String(c.trip_id) === String(tripId); });
        var byCode = {};
        existing.forEach(function (c) { byCode[str_(c.code).toUpperCase()] = c; });

        patch.currencies.forEach(function (c) {
          var code = str_(c.code).trim().toUpperCase();
          if (!code) return;
          if (!(Number(c.rate) > 0)) throw new Error('幣別 ' + code + ' 的匯率必須大於 0');
          if (byCode[code]) {
            update_('trip_currencies', byCode[code].id, { rate_to_base: Number(c.rate) });
          } else {
            insert_('trip_currencies', { id: uuid_(), trip_id: tripId, code: code, rate_to_base: Number(c.rate) });
          }
        });
      }
      return true;
    });
  });
}

function apiDeleteTrip(tripId) {
  return respond_(function () {
    return withLock_(function () {
      update_('trips', tripId, { deleted_at: nowIso_() });
      return true;
    });
  });
}

// ---------- 成員 ----------

function apiAddMember(tripId, name, email) {
  return respond_(function () {
    return withLock_(function () {
      var n = str_(name).trim();
      if (!n) throw new Error('成員名稱不可空白');
      var dupe = readTable_('members').some(function (m) {
        return String(m.trip_id) === String(tripId) && str_(m.name).trim() === n;
      });
      if (dupe) throw new Error('這趟旅程已經有叫「' + n + '」的成員了');
      var id = uuid_();
      insert_('members', { id: id, trip_id: tripId, name: n, email: str_(email).trim(),
                           active: true, created_at: nowIso_() });
      return { memberId: id };
    });
  });
}

/** 改名不會動到任何歷史帳，因為所有紀錄存的是 member id 而不是名字 */
function apiUpdateMember(memberId, patch) {
  return respond_(function () {
    return withLock_(function () {
      var p = {};
      if (patch.name !== undefined) {
        if (!str_(patch.name).trim()) throw new Error('成員名稱不可空白');
        p.name = str_(patch.name).trim();
      }
      if (patch.email !== undefined) p.email = str_(patch.email).trim();
      if (patch.active !== undefined) p.active = !!patch.active;
      update_('members', memberId, p);
      return true;
    });
  });
}

function apiRemoveMember(memberId) {
  return respond_(function () {
    return withLock_(function () {
      var used = readTable_('expenses').some(function (e) {
        return String(e.payer_member_id) === String(memberId) && !isDeleted_(e);
      }) || readTable_('splits').some(function (s) { return String(s.member_id) === String(memberId); });
      if (used) {
        update_('members', memberId, { active: false });
        return { softDeleted: true };
      }
      deleteWhere_('members', 'id', memberId);
      return { softDeleted: false };
    });
  });
}

// ---------- 支出 ----------

/** 設定這趟旅程裡「我」是哪位成員（存在資料庫，手機與電腦同步） */
function apiSetMe(tripId, memberId) {
  return respond_(function () {
    return withLock_(function () {
      var trip = findById_('trips', tripId);
      if (!trip || isDeleted_(trip)) throw new Error('找不到這趟旅程');
      var ok = readTable_('members').some(function (m) {
        return String(m.trip_id) === String(tripId) && String(m.id) === String(memberId);
      });
      if (!ok) throw new Error('這位不是這趟旅程的成員');
      update_('trips', tripId, { me_member_id: String(memberId) });
      return true;
    });
  });
}

function todayStr_() {
  return Utilities.formatDate(new Date(), tripTimeZone_(), 'yyyy-MM-dd');
}

function rateForCurrency_(tripId, code) {
  var c = String(code).toUpperCase();
  if (c === BASE_CURRENCY) return 1;
  var rows = readTable_('trip_currencies').filter(function (r) {
    return String(r.trip_id) === String(tripId) && str_(r.code).toUpperCase() === c;
  });
  if (!rows.length) throw new Error('這趟旅程沒有設定 ' + c + ' 的匯率，請先到「設定」新增');
  var rate = num_(rows[0].rate_to_base);
  if (!(rate > 0)) throw new Error(c + ' 的匯率不正確');
  return rate;
}

/**
 * 新增或更新一筆支出。
 * 匯率快照規則：新增時取當下的旅程匯率並存進 rate_used；
 * 編輯時若幣別沒變就沿用原本的 rate_used，之後改旅程匯率不會回溯改寫這筆。
 */
function apiSaveExpense(p) {
  return respond_(function () {
    return withLock_(function () {
      var tripId = str_(p.tripId);
      if (!tripId) throw new Error('缺少旅程');
      var item = str_(p.item).trim();
      if (!item) throw new Error('請填消費項目');

      var currency = str_(p.currency).toUpperCase() || BASE_CURRENCY;
      var amountMinor = toMinor(p.amount, currency);
      if (amountMinor === 0) throw new Error('金額不可為 0');

      var members = readTable_('members').filter(function (m) { return String(m.trip_id) === String(tripId); });
      var memberIds = {};
      members.forEach(function (m) { memberIds[str_(m.id)] = true; });

      var payerId = str_(p.payerMemberId);
      if (!memberIds[payerId]) throw new Error('付款人不是這趟旅程的成員');

      var existing = p.id ? findById_('expenses', p.id) : null;
      if (p.id && (!existing || isDeleted_(existing))) throw new Error('找不到要修改的紀錄，它可能已被刪除');
      if (existing && String(existing.trip_id) !== tripId) throw new Error('這筆紀錄不屬於目前的旅程');

      var rate;
      if (p.rateUsed !== undefined && p.rateUsed !== null && p.rateUsed !== '') {
        rate = Number(p.rateUsed);
        if (!(rate > 0)) throw new Error('匯率必須大於 0');
      } else if (existing && str_(existing.currency).toUpperCase() === currency) {
        rate = num_(existing.rate_used) || rateForCurrency_(tripId, currency);
      } else {
        rate = rateForCurrency_(tripId, currency);
      }

      var amountBaseMinor = convertToBase(amountMinor, currency, rate);

      // 分帳輸入若用原幣別填寫，先換算成台幣，再把換算誤差補回去
      var exactBase = null;
      if (p.splitMethod === SPLIT_EXACT) {
        exactBase = (p.exact || []).map(function (x) {
          return { memberId: str_(x.memberId),
                   shareMinor: convertToBase(toMinor(x.amount, currency), currency, rate) };
        }).filter(function (x) { return x.shareMinor !== 0; });
        var sum = exactBase.reduce(function (s, x) { return s + x.shareMinor; }, 0);
        var diff = amountBaseMinor - sum;
        if (diff !== 0 && exactBase.length) {
          if (Math.abs(diff) > exactBase.length) {
            throw new Error('自訂金額加總與總金額不符，請檢查（差 ' + fromMinor(diff, BASE_CURRENCY) + ' 元）');
          }
          exactBase[0].shareMinor += diff;   // 只吸收換算的進位誤差
        }
      }

      (p.participants || []).concat(
        (p.shares || []).map(function (s) { return s.memberId; })
      ).concat(p.targetMemberId ? [p.targetMemberId] : []).forEach(function (id) {
        if (id && !memberIds[str_(id)]) throw new Error('分攤者不是這趟旅程的成員');
      });

      var splits = computeSplits({
        amountBaseMinor: amountBaseMinor,
        method: p.splitMethod,
        payerMemberId: payerId,
        participants: p.participants,
        shares: p.shares,
        exact: exactBase,
        targetMemberId: p.targetMemberId
      });
      assertSplitsBalance(splits, amountBaseMinor);

      // 把分帳的輸入原樣存起來，之後編輯才還原得回來
      var splitMeta = JSON.stringify({
        participants: p.participants || [],
        shares: p.shares || [],
        exact: p.exact || [],
        targetMemberId: p.targetMemberId || ''
      });

      var expenseId;
      var common = {
        trip_id: tripId, date: str_(p.date) || todayStr_(), item: item,
        amount_minor: amountMinor, currency: currency, rate_used: rate,
        amount_base_minor: amountBaseMinor, payer_member_id: payerId,
        category: str_(p.category), note: str_(p.note),
        split_method: p.splitMethod, split_meta: splitMeta,
        prepaid: !!p.prepaid,
        updated_at: nowIso_()
      };

      if (existing) {
        expenseId = str_(existing.id);
        update_('expenses', expenseId, common);
        deleteWhere_('splits', 'expense_id', expenseId);
      } else {
        expenseId = uuid_();
        common.id = expenseId;
        common.created_by = currentUserEmail_();
        common.created_at = nowIso_();
        common.receipt_id = '';
        common.receipt_url = '';
        common.deleted_at = '';
        insert_('expenses', common);
      }

      insertMany_('splits', splits.map(function (s) {
        return { id: uuid_(), expense_id: expenseId, member_id: s.memberId, share_minor: s.shareMinor };
      }));

      return { expenseId: expenseId, bundle: buildTripBundle_(tripId, p.claimedMemberId) };
    });
  });
}

function apiDeleteExpense(expenseId) {
  return respond_(function () {
    return withLock_(function () {
      update_('expenses', expenseId, { deleted_at: nowIso_(), updated_at: nowIso_() });
      return true;
    });
  });
}

function apiRestoreExpense(expenseId) {
  return respond_(function () {
    return withLock_(function () {
      update_('expenses', expenseId, { deleted_at: '', updated_at: nowIso_() });
      return true;
    });
  });
}

// ---------- 還款 ----------

function apiAddSettlement(p) {
  return respond_(function () {
    return withLock_(function () {
      var amt = toMinor(p.amount, BASE_CURRENCY);
      if (amt <= 0) throw new Error('還款金額必須大於 0');
      if (str_(p.fromMemberId) === str_(p.toMemberId)) throw new Error('付款人與收款人不能是同一個人');
      var id = uuid_();
      insert_('settlements', {
        id: id, trip_id: str_(p.tripId), date: str_(p.date) || todayStr_(),
        from_member_id: str_(p.fromMemberId), to_member_id: str_(p.toMemberId),
        amount_minor: amt, note: str_(p.note), created_at: nowIso_(), deleted_at: ''
      });
      return { settlementId: id };
    });
  });
}

function apiDeleteSettlement(id) {
  return respond_(function () {
    return withLock_(function () {
      update_('settlements', id, { deleted_at: nowIso_() });
      return true;
    });
  });
}

// ---------- 預算 ----------

function apiSetBudget(tripId, category, amount) {
  return respond_(function () {
    return withLock_(function () {
      var amt = toMinor(amount, BASE_CURRENCY);
      var rows = readTable_('budgets').filter(function (b) {
        return String(b.trip_id) === String(tripId) && str_(b.category) === str_(category);
      });
      if (rows.length) update_('budgets', rows[0].id, { amount_base_minor: amt });
      else insert_('budgets', { id: uuid_(), trip_id: tripId, category: str_(category), amount_base_minor: amt });
      return true;
    });
  });
}

// ---------- 已刪除的紀錄 ----------

function apiListDeleted(tripId) {
  return respond_(function () {
    return readTable_('expenses')
      .filter(function (e) { return String(e.trip_id) === String(tripId) && isDeleted_(e); })
      .map(function (e) {
        return { id: str_(e.id), date: dateStr_(e.date), item: str_(e.item),
                 amountBaseMinor: num_(e.amount_base_minor), deletedAt: str_(e.deleted_at) };
      })
      .sort(function (a, b) { return a.deletedAt < b.deletedAt ? 1 : -1; });
  });
}

// ---------- 分類（可自訂）----------

/**
 * 舊旅程一開始沒有分類資料列，第一次要改動時才把預設分類寫進去，
 * 之後就都以資料庫為準。
 */
function ensureCategories_(tripId) {
  var rows = readTable_('categories').filter(function (c) {
    return String(c.trip_id) === String(tripId) && !isDeleted_(c);
  });
  if (rows.length) return rows;
  insertMany_('categories', DEFAULT_CATEGORIES.map(function (n, i) {
    return { id: uuid_(), trip_id: tripId, name: n, sort: i, deleted_at: '' };
  }));
  return readTable_('categories').filter(function (c) {
    return String(c.trip_id) === String(tripId) && !isDeleted_(c);
  });
}

function apiAddCategory(tripId, name) {
  return respond_(function () {
    return withLock_(function () {
      var n = str_(name).trim();
      if (!n) throw new Error('分類名稱不可空白');
      if (n.length > 12) throw new Error('分類名稱請控制在 12 個字以內');
      var rows = ensureCategories_(tripId);
      if (rows.some(function (c) { return str_(c.name) === n; })) {
        throw new Error('已經有「' + n + '」這個分類了');
      }
      var maxSort = rows.reduce(function (m, c) { return Math.max(m, num_(c.sort)); }, -1);
      var id = uuid_();
      insert_('categories', { id: id, trip_id: tripId, name: n, sort: maxSort + 1, deleted_at: '' });
      return { id: id, name: n };
    });
  });
}

function apiRenameCategory(tripId, categoryId, newName) {
  return respond_(function () {
    return withLock_(function () {
      var n = str_(newName).trim();
      if (!n) throw new Error('分類名稱不可空白');
      var rows = ensureCategories_(tripId);
      var target = rows.filter(function (c) { return String(c.id) === String(categoryId); })[0];
      if (!target) throw new Error('找不到這個分類');
      var oldName = str_(target.name);
      if (oldName === n) return true;
      if (rows.some(function (c) { return str_(c.name) === n; })) {
        throw new Error('已經有「' + n + '」這個分類了');
      }
      update_('categories', target.id, { name: n });

      // 已經記過的帳一起改名，統計才不會分裂成兩個分類
      readTable_('expenses').forEach(function (e) {
        if (String(e.trip_id) === String(tripId) && str_(e.category) === oldName) {
          update_('expenses', e.id, { category: n });
        }
      });
      readTable_('budgets').forEach(function (b) {
        if (String(b.trip_id) === String(tripId) && str_(b.category) === oldName) {
          update_('budgets', b.id, { category: n });
        }
      });
      return true;
    });
  });
}

/** 刪除分類不會動到已經記過的帳，那些帳仍保留原本的分類文字 */
function apiDeleteCategory(tripId, categoryId) {
  return respond_(function () {
    return withLock_(function () {
      var rows = ensureCategories_(tripId);
      if (rows.length <= 1) throw new Error('至少要保留一個分類');
      var target = rows.filter(function (c) { return String(c.id) === String(categoryId); })[0];
      if (!target) throw new Error('找不到這個分類');
      var used = readTable_('expenses').filter(function (e) {
        return String(e.trip_id) === String(tripId) && !isDeleted_(e) &&
               str_(e.category) === str_(target.name);
      }).length;
      update_('categories', target.id, { deleted_at: nowIso_() });
      return { removed: str_(target.name), stillUsedBy: used };
    });
  });
}

// ---------- 收據照片 ----------

var RECEIPT_FOLDER_NAME = '旅遊分帳收據';
var RECEIPT_MAX_BYTES = 4 * 1024 * 1024;

function getReceiptFolder_() {
  var it = DriveApp.getFoldersByName(RECEIPT_FOLDER_NAME);
  return it.hasNext() ? it.next() : DriveApp.createFolder(RECEIPT_FOLDER_NAME);
}

/**
 * 上傳收據照片。前端已經先把圖片壓到長邊 1600px 以內再送過來。
 *
 * 注意：照片必須設成「知道連結的人可檢視」，同行的朋友才看得到圖，
 * 因為圖是他們的瀏覽器直接向 Drive 抓的。連結是亂數，不會被搜尋到，
 * 但這仍然代表拿到網址的人看得到那張照片。
 */
function apiUploadReceipt(expenseId, dataUrl, filename) {
  return respond_(function () {
    return withLock_(function () {
      var e = findById_('expenses', expenseId);
      if (!e || isDeleted_(e)) throw new Error('找不到這筆紀錄');

      var m = /^data:([^;]+);base64,(.*)$/.exec(String(dataUrl));
      if (!m) throw new Error('照片格式不正確');
      var mime = m[1];
      if (mime.indexOf('image/') !== 0) throw new Error('只能上傳圖片');
      var bytes = Utilities.base64Decode(m[2]);
      if (bytes.length > RECEIPT_MAX_BYTES) {
        throw new Error('照片太大（' + Math.round(bytes.length / 1024 / 1024 * 10) / 10 + ' MB），請重拍或選小一點的圖');
      }

      if (str_(e.receipt_id)) { try { DriveApp.getFileById(str_(e.receipt_id)).setTrashed(true); } catch (x) {} }

      var name = str_(filename) || ('receipt-' + expenseId + '.jpg');
      var blob = Utilities.newBlob(bytes, mime, name);
      var file = getReceiptFolder_().createFile(blob);
      file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);

      var url = 'https://drive.google.com/thumbnail?id=' + file.getId() + '&sz=w1000';
      update_('expenses', expenseId, { receipt_id: file.getId(), receipt_url: url, updated_at: nowIso_() });
      return { receiptId: file.getId(), receiptUrl: url };
    });
  });
}

function apiDeleteReceipt(expenseId) {
  return respond_(function () {
    return withLock_(function () {
      var e = findById_('expenses', expenseId);
      if (!e) throw new Error('找不到這筆紀錄');
      if (str_(e.receipt_id)) { try { DriveApp.getFileById(str_(e.receipt_id)).setTrashed(true); } catch (x) {} }
      update_('expenses', expenseId, { receipt_id: '', receipt_url: '', updated_at: nowIso_() });
      return true;
    });
  });
}

// ---------- 分享結算結果 ----------

/** 產生一段可以直接貼到 LINE 群組的純文字 */
function apiShareText(tripId, claimedMemberId) {
  return respond_(function () {
    var b = buildTripBundle_(tripId, claimedMemberId);
    var names = {};
    b.members.forEach(function (m) { names[m.id] = m.name; });

    var total = b.expenses.reduce(function (s, e) { return s + e.amountBaseMinor; }, 0);
    var lines = [];
    lines.push('【' + b.trip.name + '】結算結果');
    lines.push('總花費 ' + fromMinor(total, BASE_CURRENCY) + ' 元　共 ' + b.expenses.length + ' 筆');
    lines.push('');
    lines.push('— 每人收支 —');
    b.balances.forEach(function (x) {
      var tag = x.netMinor > 0 ? '可收回 ' : (x.netMinor < 0 ? '要付出 ' : '打平');
      lines.push('・' + x.name + '：墊付 ' + fromMinor(x.paidMinor, BASE_CURRENCY) +
                 '／應付 ' + fromMinor(x.owedMinor, BASE_CURRENCY) +
                 '　→ ' + tag + (x.netMinor === 0 ? '' : fromMinor(Math.abs(x.netMinor), BASE_CURRENCY)));
    });
    lines.push('');
    if (b.transfers.length) {
      lines.push('— 這樣轉就結清了 —');
      b.transfers.forEach(function (t) {
        lines.push('・' + t.fromName + ' → ' + t.toName + '　' + fromMinor(t.amountMinor, BASE_CURRENCY) + ' 元');
      });
    } else {
      lines.push('已經全部結清 🎉');
    }
    return { text: lines.join('\n') };
  });
}
