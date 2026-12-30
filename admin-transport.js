(function(root) {
  'use strict';
  function createAdminTransport(options) {
    const fetchImpl = options.fetch || root.fetch.bind(root);
    const storage = options.storage || root.localStorage;
    const crypto = options.crypto || root.crypto;
    const notice = options.onStatus || function() {};
    const account = () => options.getSessionOwner && options.getSessionOwner();
    const confirmReconciled = options.confirmReconciled || (() => false);
    const longRequests = new Set(['getClassroomVvipYear','saveClassroomVvipYear','getOwnAdjustments','submitOwnAdjustments','withdrawOwnAdjustment','reviewOwnAdjustment',
      'getMonthlyBatches','prepareMonthlyBatch','checkMonthlyBatchItem', 'getAnnualIncomeAdmin', 'getMyAnnualIncome', 'previewAnnualIncomeImport', 'previewAnnualIncomeCorrection', 'correctAnnualIncome',
      'importAnnualIncome', 'saveAnnualIncomeAdmin', 'reviewMyAnnualIncome', 'previewObBatch', 'checkObBatch', 'getPayrollAdminDashboard', 'getClassroomPayrollSourceDrift', 'getClassroomSpecialPlans', 'getClassroomCourseTool', 'getClassroomRecapMonth', 'syncPayrollMonth', 'publishPayroll', 'retryPayrollNotification', 'issueInvoiceBatch',
      'syncInvoicePurchases', 'executeNextDayClosures', 'closeMissingObCancellations', 'closeUnclaimedSubstituteCourses']);
    const storageKey = 'sherry-admin-pending-v1';
    const active = new Map(), pendingCalls = new Map();
    const expiryNoticeFallback = new Map();
    let needsHealth = false, healthPromise = null, resumePromise = null;
    const digest = async value => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))))
      .map(b => b.toString(16).padStart(2, '0')).join('');
    const readRecords = () => {
      const value = JSON.parse(storage.getItem(storageKey) || '[]');
      if (!Array.isArray(value)) throw Error('送出紀錄無法讀取，請先聯繫管理員確認，勿重送。');
      return value;
    };
    const saveRecords = records => {
      const value = JSON.stringify(records);
      storage.setItem(storageKey, value);
      if (storage.getItem(storageKey) !== value) throw Error('無法保存操作確認編號，本次尚未送出。');
    };
    const removeRecord = id => saveRecords(readRecords().filter(r => r.id !== id));
    function operationSignature(owner, action, params) {
      const canonical = Object.keys(params).filter(key => key !== 'sessionToken').sort().map(key => [key, params[key]]);
      return digest(JSON.stringify([owner, action, canonical]));
    }
    function pendingPayrollId(month) {
      const name = account();
      if (!name) return null;
      let records;
      try { records = readRecords().filter(record => record.action === 'syncPayrollMonth'); }
      catch (_) { return null; } // A storage fault must not prevent a dashboard read.
      if (!records.length) return null;
      return digest(name).then(async owner => {
        const signature = await operationSignature(owner, 'syncPayrollMonth', {month});
        const match = records.find(record => record.owner === owner && record.signature === signature);
        return match ? match.id : null;
      });
    }
    function unwrap(payload) {
      if (!payload || payload.status !== 'success') throw Error(payload && payload.message || '操作結果待確認，請勿重複送出。');
      return payload.data;
    }
    async function post(action, params, timeout) {
      const body = new URLSearchParams({ action });
      Object.entries(params).forEach(([key, value]) => body.set(key, typeof value === 'string' ? value : JSON.stringify(value)));
      const controller = new AbortController();
      let timer;
      try {
        return await Promise.race([
          fetchImpl(options.url, { method:'POST', body:body.toString(), credentials:'omit', redirect:'follow',
            headers:{'Content-Type':'application/x-www-form-urlencoded;charset=UTF-8'}, signal:controller.signal })
            .then(async response => { if (!response.ok) throw Error('連線未確認'); return response.json(); }),
          new Promise((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(Error('連線逾時')); }, options.timeoutMs || timeout); })
        ]);
      } finally { clearTimeout(timer); }
    }
    async function ensureHealth(token) {
      if (!needsHealth || !token) return;
      if (!healthPromise) healthPromise = post('getSession', {sessionToken:token}, 15000)
        .then(payload => { unwrap(payload); needsHealth = false; })
        .catch(cause => { throw Object.assign(Error('連線或登入狀態尚未恢復，本次尚未送出；已填內容保留，請確認網路與登入狀態後再試。'), {cause}); })
        .finally(() => { healthPromise = null; });
      return healthPromise;
    }
    async function status(record, token) {
      return unwrap(await post('getAdminOperationStatus', {sessionToken:token,clientOperationId:record.id}, 15000));
    }
    const actionNames = {importAnnualIncome:'年度所得匯入',correctAnnualIncome:'年度匯入金額更正',saveAnnualIncomeAdmin:'年度核對設定',reviewMyAnnualIncome:'年度所得回覆',
      syncPayrollMonth:'薪資同步與試算',savePersonalAppearance:'個人化配色儲存',prepareActivityArrival:'勾選獎品到館',saveActivityInventory:'庫存提醒設定',saveActivityTemplate:'保存活動草稿',createPracticeBooking:'自主練習登記',confirmStudentPracticeQualification:'自主練習資格確認',issueInvoiceBatch:'發票開立',syncInvoicePurchases:'發票購課同步',confirmRaffleImport:'同步領獎資料',mutateRaffleClaim:'獎品到館／領取',sendRaffleMailBatch:'抽獎邀請通知',sendRaffleReadyMailBatch:'領獎通知',executeNextDayClosures:'關課作業'};
    function recordLabel(record){
      const action=actionNames[record.action]||'先前系統操作';
      const at=parseInt(String(record.id).split('_')[0],36);
      const stamp=Number.isFinite(at)?new Date(at).toLocaleString('zh-TW',{timeZone:'Asia/Taipei',hour12:false}):'時間待核對';
      return '先前「'+action+'」（'+stamp+'）：';
    }
    function statusMessage(state) {
      if (state === 'expired') return '已超過確認期限，原操作結果需查閱清單核對；這次沒有重新送出。';
      if (state === 'completed') return '上次送出已取得處理結果，請更新清單查看成功或待確認項目；不要重複送出。';
      if (state === 'running') return '操作仍在處理中，請稍後再確認；不要重複送出。';
      if (state === 'not_received') return '尚未確認系統收到這次操作，內容已保留；再次按送出會沿用原編號確認，避免重複操作。';
      return '操作結果待確認，可能已完成部分內容，請勿重送；請先查閱清單或聯繫管理員。';
    }
    function shouldShowResumeNotice(record, state) {
      const key = 'sherry-admin-expiry-notice-v1:' + JSON.stringify([record.owner, record.id]);
      let wasExpired = expiryNoticeFallback.get(key);
      if (wasExpired === undefined) {
        try { wasExpired = storage.getItem(key) === 'expired'; }
        catch (_) { wasExpired = false; }
      }
      const expired = state === 'expired';
      expiryNoticeFallback.set(key, expired);
      try {
        // Reminder metadata must never rewrite shared pending operation receipts.
        if ((storage.getItem(key) === 'expired') !== expired) {
          const value = expired ? 'expired' : '';
          storage.setItem(key, value);
          if (storage.getItem(key) !== value) throw Error('Reminder metadata was not saved.');
        }
        expiryNoticeFallback.delete(key);
      } catch (_) { /* Keep same-page dedup and state transitions if storage is unavailable. */ }
      return !expired || !wasExpired;
    }
    function consume(record, result) {
      if (result && result.state === 'completed' && result.payload && result.payload.status === 'success') {
        removeRecord(record.id);
        return unwrap(result.payload);
      }
      const message = result && result.payload && result.payload.message
        ? result.payload.message + '（操作結果待確認，請先查閱清單，勿直接重送。）'
        : statusMessage(result && result.state);
      throw Object.assign(Error(message), { operationState: result && result.state, operationId: record.id });
    }
    function acknowledge(record) {
      if (confirmReconciled('上次操作的完整回覆已無法取得。請先取消此視窗，查閱清單核對實際結果。\n\n只有已核對完成，且確定之後的新操作不會重複登記或開立，才按確定解除此確認紀錄。這次不會重新送出。')) {
        removeRecord(record.id);
        throw Error('已解除舊操作的確認紀錄，本次未送出。請依已核對的結果進行下一筆操作。');
      }
      throw Error(statusMessage('uncertain'));
    }
    async function resolvePending(record, params, result, askToAcknowledge=false) {
      const state = result?.state;
      const missingReply = state === 'uncertain' || state === 'expired' || (state === 'completed' && !result.payload);
      if (record.action === 'savePersonalAppearance' && missingReply && options.reconcileAppearance) {
        const owner = account();
        const sameSession = () => owner && account() === owner && options.getSessionToken?.() === params.sessionToken;
        if (!sameSession()) throw Error('帳號已變更，請切回原帳號確認配色。');
        let stored;
        try {
          stored = unwrap(await post('getPersonalAppearance', {sessionToken:params.sessionToken}, 45000));
        } catch (cause) {
          throw Object.assign(Error('暫時讀不到帳號配色，請稍後核對原操作。'), {cause, operationState:state, operationId:record.id});
        }
        if (!sameSession()) throw Error('帳號已變更，請切回原帳號確認配色。');
        // GAS caches a handler error only after the handler has finished.
        const finished = state === 'completed' || (state === 'uncertain' && result.payload?.status === 'error');
        const verified = options.reconcileAppearance(params.preference, stored, finished);
        if (verified) { removeRecord(record.id); return verified; }
      }
      return askToAcknowledge ? acknowledge(record) : consume(record, result);
    }
    async function recover(record, params, responseError) {
      let result;
      try { result = await status(record, params.sessionToken); }
      catch (_) {
        if (responseError) throw responseError;
        result = {state:'uncertain'};
      }
      if (responseError && result.state === 'not_received') throw responseError;
      return resolvePending(record, params, result);
    }
    function call(action, params) {
      const key = JSON.stringify([action, Object.keys(params || {}).sort().map(k => [k,params[k]])]);
      if (pendingCalls.has(key)) return pendingCalls.get(key);
      const promise = executeCall(action, params).finally(() => pendingCalls.delete(key));
      pendingCalls.set(key, promise);
      return promise;
    }
    async function executeCall(action, params) {
      params = params || {};
      const token = params.sessionToken || '';
      // Isolated gifts persist their own request ID and reconcile against their own journal.
      // A second generic uncertain receipt would prevent a safe same-ID retry.
      if (['mutateActivityGift','dispatchRaffleReadyAppDelivery','reconcileRaffleReadyAppDelivery','productionTaskApp'].includes(action)) {
        if (!token || !account() || params.expectedActor !== account()) throw Error('登入帳號已變更，請重新開啟測試送球頁。');
        if (needsHealth) await ensureHealth(token);
        if (params.expectedActor !== account()) throw Error('登入帳號已變更，本次尚未送出。');
        return unwrap(await post(action, params, 45000));
      }
      const write = !!token && !/^(get|preview|export)/.test(action) && action !== 'logout';
      if (needsHealth) await ensureHealth(token);
      const monthlyPayroll = action === 'executeMonthlyOperation' && params.operation === 'publish_payroll_review';
      const regularTimeout = longRequests.has(action) || monthlyPayroll ? 180000 : 45000;
      const timeout = action === 'getSession' ? 10000 : regularTimeout;
      if (!write) {
        const result = unwrap(await post(action, params, timeout));
        if (action === 'getAdminOperationStatus' && result?.state === 'completed' && result.payload?.status === 'success' && account()) {
          const owner = await digest(account());
          try {
            const record = readRecords().find(item => item.id === params.clientOperationId && item.owner === owner && item.action === 'syncPayrollMonth');
            if (record) removeRecord(record.id);
          } catch (_) { /* The confirmed result is still readable if storage is unavailable. */ }
        }
        return result;
      }
      if (!account()) throw Error('無法確認操作帳號，本次尚未送出，請重新登入。');
      const owner = await digest(account());
      const signature = await operationSignature(owner, action, params);
      if (active.has(signature)) return active.get(signature).promise;
      // Reserve the in-page slot before any await; rapid double clicks share one write.
      let resolveRecovered;
      const recovered = new Promise(resolve => { resolveRecovered = resolve; });
      const slot = { resolveRecovered };
      active.set(signature, slot);
      slot.promise = (async () => {
        let record = readRecords().find(r => r.owner === owner && r.signature === signature);
        if (record) {
          if (Date.now() - parseInt(record.id.split('_')[0], 36) > 86400000) return resolvePending(record, params, {state:'expired'}, true);
          let prior;
          try { prior = await status(record, token); } catch (_) { return resolvePending(record, params, {state:'uncertain'}); }
          if (prior.state !== 'not_received') {
            const askToAcknowledge = prior.state === 'uncertain' || (prior.state === 'completed' && !prior.payload);
            return resolvePending(record, params, prior, askToAcknowledge);
          }
          // Explicit user retry only, SAME operation ID: a late first request cannot execute twice.
        } else {
          const records = readRecords();
          if (records.length >= 100) throw Error('待確認操作過多，本次尚未送出，請聯繫管理員。');
          record = {id:Date.now().toString(36)+'_'+crypto.randomUUID(),owner,signature,action};
          saveRecords(records.concat(record));
        }
        let payload;
        try {
          payload = await Promise.race([post(action, {...params,clientOperationId:record.id}, timeout), recovered]);
        } catch (_) { return recover(record, params); }
        if (payload && payload.status === 'success') { removeRecord(record.id); return payload.data; }
        if (payload && payload.status === 'pending') return resolvePending(record, params, payload.data);
        // A handler error may follow partial writes. Preserve the ID instead of allowing blind replay.
        const failure = Error((payload && payload.message || '操作結果待確認') + '；已保留確認編號，請先核對結果。');
        if (record.action === 'savePersonalAppearance' && payload?.status === 'error' && options.reconcileAppearance) {
          return recover(record, params, failure);
        }
        throw failure;
      })().finally(() => active.delete(signature));
      return slot.promise;
    }
    async function resume() {
      needsHealth = true;
      if (resumePromise) return resumePromise;
      resumePromise = (async () => {
        const token = options.getSessionToken && options.getSessionToken();
        if (!token) return;
        try {
          await ensureHealth(token);
          if (!account()) return;
          const owner = await digest(account());
          const records = readRecords().filter(r => r.owner === owner);
          for (const record of records) {
            let result;
            try { result = await status(record, token); } catch (_) { result = {state:'uncertain'}; }
            const showNotice = shouldShowResumeNotice(record, result.state);
            const slot = active.get(record.signature);
            if (slot && result.state === 'completed' && result.payload) slot.resolveRecovered(result.payload);
            else if (showNotice) notice(recordLabel(record) + (result.state === 'completed' && !result.payload ? '系統已執行完成，完整回覆已過期；請核對原清單，勿重複送出。' : statusMessage(result.state)), result.state);
          }
        } catch (error) { notice(error.message, 'uncertain'); }
      })().finally(() => { resumePromise = null; });
      return resumePromise;
    }
    return {call,resume,pendingPayrollId};
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = {createAdminTransport};
  else root.SherryAdminTransport = {createAdminTransport};
})(typeof window !== 'undefined' ? window : globalThis);
