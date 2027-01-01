(function(global) {
  'use strict';

  var STORAGE_KEY = 'sherry_student_practice_token_v2';
  var INVITATION_STORAGE_KEY = 'sherry_student_practice_invitations_v1';
  var RECEIPT_STORAGE_KEY = 'sherry_student_practice_receipts_v1';
  var invitePattern = /^c01ab1e0-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
  var PUBLIC_ROUTES = {
    status: { method: 'POST', path: '/api/student-practice/status', protected: false },
    availability: { method: 'GET', path: '/api/student-practice/availability', protected: false },
    submit: { method: 'POST', path: '/api/student-practice/submit', protected: true }
  };

  function readMetaContent(name) {
    if (!global.document || !global.document.querySelector) return '';
    var node = global.document.querySelector('meta[name="' + name + '"]');
    return node ? String(node.content || '').trim() : '';
  }

  function getPublicConfig(options) {
    options = options || {};
    var fetchImpl = options.fetchImpl;
    if (!fetchImpl && typeof global.fetch === 'function') {
      fetchImpl = global.fetch.bind(global);
    }
    return {
      gatewayUrl: String(options.gatewayUrl || global.SHERRY_PUBLIC_GATEWAY_URL || readMetaContent('sherry-public-gateway-url') || '').replace(/\/+$/, ''),
      fetchImpl: fetchImpl
    };
  }

  async function readGatewayPayload(response) {
    var payload;
    try {
      payload = await response.json();
    } catch (_error) {
      throw new Error('服務回覆格式錯誤，請稍後再試。');
    }
    if (!response.ok || !payload || payload.status !== 'success') {
      var error = new Error(payload && payload.error && payload.error.message || payload && payload.message || '服務暫時無法使用。');
      error.code = payload && payload.error && payload.error.code || '';
      throw error;
    }
    return payload.data;
  }

  async function callPublicApi(routeName, params, turnstileToken, options) {
    var route = PUBLIC_ROUTES[routeName];
    if (!route) throw new Error('不支援的公開服務。');
    var config = getPublicConfig(options);
    if (!config.gatewayUrl || typeof config.fetchImpl !== 'function') throw new Error('服務尚未完成設定。');
    var token = String(turnstileToken || '').trim();
    if (route.protected && !token) {
      var missingVerification = new Error('請先完成人機驗證。');
      missingVerification.code = 'turnstile_required';
      throw missingVerification;
    }

    var url = new URL(config.gatewayUrl + route.path);
    var request = { method: route.method, cache: 'no-store', redirect: 'error', credentials: 'omit' };
    if (route.method === 'GET') {
      Object.keys(params || {}).forEach(function(key) { url.searchParams.set(key, params[key]); });
    } else {
      request.headers = { 'Content-Type': 'application/json;charset=UTF-8' };
      request.body = JSON.stringify(Object.assign({}, params || {}, { turnstileToken: token }));
    }
    var controller = typeof global.AbortController === 'function' ? new global.AbortController() : null;
    var timer;
    if (controller) {
      request.signal = controller.signal;
      timer = global.setTimeout(function() { controller.abort(); }, 30000);
    }
    try {
      var data = await readGatewayPayload(await config.fetchImpl(url.toString(), request));
      return routeName === 'availability' ? applyRecentBookings(data) : data;
    } finally {
      if (timer) global.clearTimeout(timer);
    }
  }

  // An in-flight read or a different edge cache can still show the old slots.
  // Keep only the booked times, and only for the gateway's 30s TTL.
  var recentBookings = [];
  function rememberBooking(result) {
    if (result && result.participantId && result.date && result.room && result.startTime && result.endTime) {
      recentBookings.push({ participantId: result.participantId, date: result.date, room: result.room, startTime: result.startTime,
        endTime: result.endTime, expires: Date.now() + 30000 });
    }
    return result;
  }

  function applyRecentBookings(day) {
    recentBookings = recentBookings.filter(function(item) { return item.expires > Date.now(); });
    if (!day || !day.rooms || !recentBookings.length) return day;
    function minutes(time) { return Number(time.slice(0, 2)) * 60 + Number(time.slice(3)); }
    function clock(value) { return String(Math.floor(value / 60)).padStart(2, '0') + ':' + String(value % 60).padStart(2, '0'); }
    recentBookings.forEach(function(item) {
      if (item.date !== day.date) return;
      var room = day.rooms.find(function(entry) { return entry.room === item.room; });
      if (!room) return;
      var from = minutes(item.startTime) - 15;
      var to = minutes(item.endTime) + 15;
      room.slots = room.slots.flatMap(function(slot) {
        var start = minutes(slot.startTime), end = minutes(slot.endTime);
        if (slot.type !== 'empty' || end <= from || start >= to) return [slot];
        return [[start, from], [to, end]].flatMap(function(pair) {
          var durations = slot.durations.filter(function(n) { return n <= pair[1] - pair[0]; });
          return durations.length ? [Object.assign({}, slot, {
            startTime: clock(pair[0]), endTime: clock(pair[1]), durations: durations
          })] : [];
        });
      });
    });
    return day;
  }

  async function submitWithReceipt(payload, token, options) {
    options = options || {};
    var call = options.call || callPublicApi;
    var wait = options.wait || function() { return new Promise(function(resolve) { global.setTimeout(resolve, 3000); }); };
    try {
      return rememberBooking(await call('submit', { practice: payload }, token));
    } catch (error) {
      if (['upstream_rejected', 'turnstile_required', 'turnstile_failed', 'turnstile_invalid',
        'turnstile_rejected', 'rate_limited', 'origin_not_allowed', 'gateway_not_configured', 'invalid_request'].indexOf(error.code) !== -1) throw error;
      if (options.onChecking) options.onChecking();
      for (var attempt = 0; attempt < 3; attempt++) {
        await wait();
        try {
          var receipt = await call('status', { requestId: payload.requestId });
          if (receipt && receipt.found && receipt.result && receipt.result.participantId) return rememberBooking(receipt.result);
        } catch (_lookupError) { /* A failed lookup does not prove the write failed. */ }
      }
      throw new Error('尚未確認登記結果，請勿重複送出。請聯繫官方 LINE，提供姓名與練習時段協助查詢。');
    }
  }

  function buildSlotCards(data) {
    var date = String(data && data.date || '');
    var cards = [];
    (data && data.rooms || []).forEach(function(roomValue) {
      var room = String(roomValue && roomValue.room || '');
      (roomValue && roomValue.slots || []).forEach(function(slot) {
        var type = slot.type === 'shared' ? 'shared' : 'empty';
        cards.push({
          key: room + '|' + slot.startTime + '|' + type,
          room: room,
          type: type,
          time: slot.startTime + '–' + slot.endTime,
          title: type === 'shared'
            ? '已有學生自主練習，可登記一起使用'
            : '空教室，可選擇練習時長',
          durations: (slot.durations || []).map(Number),
          groupId: type === 'shared' ? String(slot.groupId || '') : '',
          date: date,
          startTime: String(slot.startTime || ''),
          endTime: String(slot.endTime || '')
        });
      });
    });
    return cards;
  }

  function buildSubmissionPayload(slot, durationValue, identity, noteValue) {
    var payload = {
      studentToken: String(identity && identity.studentToken || ''),
      note: String(noteValue || '').trim()
    };
    if (!payload.studentToken) {
      payload.appName = String(identity && identity.appName || '').trim();
      payload.email = String(identity && identity.email || '').trim();
    }
    if (slot.inviteId) {
      payload.inviteId = slot.inviteId;
      payload.inviteRole = 'guest';
      return payload;
    }
    if (slot.type === 'shared') {
      payload.groupId = String(slot.groupId || '');
      return payload;
    }
    payload.date = String(slot.date || '');
    payload.room = String(slot.room || '');
    payload.startTime = String(slot.selectedStartTime || slot.startTime || '');
    payload.durationMinutes = Number(durationValue);
    return payload;
  }

  function newPracticeInviteId() {
    return 'c01ab1e0' + global.crypto.randomUUID().slice(8);
  }

  function buildPracticeInviteUrl(href, id) {
    if (!invitePattern.test(id)) throw new Error('同行邀請編號不正確。');
    var url = new URL(href);
    url.search = '';
    url.hash = 'invite=' + id;
    return url.toString();
  }

  function practiceDayOffset(date, days) {
    var dateMs = Date.parse(date.replace(/\//g, '-') + 'T00:00:00Z');
    return new Date(dateMs + days * 86400000).toISOString().slice(0, 10).replace(/-/g, '/');
  }

  function practiceVenue(room) {
    return room === 'A' || room === 'B' ? '晴光' : '劍潭';
  }

  function eligiblePracticeCards(data, nowMs) {
    var dayStart = Date.parse(String(data.date).replace(/\//g, '-') + 'T00:00:00+08:00');
    if (!Number.isFinite(dayStart)) return [];
    var firstMinute = Math.ceil((nowMs + 7200000 - dayStart) / 300000) * 5;
    return buildSlotCards(data).filter(function(card) {
      var start = Number(card.startTime.slice(0, 2)) * 60 + Number(card.startTime.slice(3));
      var end = Number(card.endTime.slice(0, 2)) * 60 + Number(card.endTime.slice(3));
      if (card.type === 'shared') return !!card.groupId && start >= firstMinute && end > start;
      start = Math.max(start, firstMinute);
      card.durations = card.durations.filter(function(duration) { return duration > 0 && start + duration <= end; });
      if (!card.durations.length) return false;
      card.startTime = String(Math.floor(start / 60)).padStart(2, '0') + ':' + String(start % 60).padStart(2, '0');
      card.time = card.startTime + '–' + card.endTime;
      return true;
    });
  }

  async function findPracticeAlternatives(options) {
    var cards = [];
    var incomplete = false;
    var from = options.from || 0;
    var through = from + options.days;
    var limit = options.limit || 3;
    for (var offset = from; offset <= through && cards.length < limit; offset++) {
      if (options.active && !options.active()) break;
      var date = practiceDayOffset(options.day.date, offset);
      var current;
      try { current = offset === 0 ? options.day : await options.load(date); }
      catch (error) { incomplete = true; continue; }
      if (!current || current.courseSource !== 'live' || current.date !== date) {
        incomplete = true;
        continue;
      }
      var available = eligiblePracticeCards(current, options.nowMs == null ? Date.now() : options.nowMs)
        .filter(function(card) { return practiceVenue(card.room) === practiceVenue(options.room); })
        .sort(function(a, b) { return a.startTime.localeCompare(b.startTime) || a.room.localeCompare(b.room); });
      cards = cards.concat(available.slice(0, limit - cards.length));
    }
    return { cards: cards, incomplete: incomplete, nextOffset: offset };
  }

  function buildBookingFormState(card) {
    var shared = card && card.type === 'shared';
    return {
      title: shared ? '登記一起使用' : '登記自主練習',
      startFieldHidden: false,
      startDisabled: shared,
      startOptions: shared ? [String(card.startTime || '')].filter(Boolean) : [],
      durationFieldHidden: shared
    };
  }

  global.StudentPracticePage = {
    submitWithReceipt: submitWithReceipt,
    buildSlotCards: buildSlotCards,
    buildSubmissionPayload: buildSubmissionPayload,
    buildBookingFormState: buildBookingFormState,
    findPracticeAlternatives: findPracticeAlternatives,
    newPracticeInviteId: newPracticeInviteId,
    buildPracticeInviteUrl: buildPracticeInviteUrl,
    callPublicApi: callPublicApi
  };

  if (!global.document) return;
  var document = global.document;
  var state = {
    date: '', room: 'A', data: null, cards: [], selected: null,
    loadId: 0, searchId: 0, alternatives: [], invitations: [], inviteId: '', inviteReadId: 0
  };
  var studentTurnstileWidgetId = null;
  var revokeWidgetId = null;
  var byId = function(id) { return document.getElementById(id); };

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function normalizeDateInput(date) {
    return String(date || '').replace(/\//g, '-');
  }

  function storedStudentToken() {
    try { return localStorage.getItem(STORAGE_KEY) || ''; }
    catch (_error) { return ''; }
  }

  // A registration receipt only grants access to that registration. The
  // older device token, names and unverified addresses are never credentials here.
  function practiceReceipts() {
    try {
      var saved = JSON.parse(localStorage.getItem(RECEIPT_STORAGE_KEY) || '[]');
      return Array.isArray(saved) ? saved.filter(function(id) {
        return typeof id === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id) && !invitePattern.test(id);
      }).slice(0, 20) : [];
    } catch (_error) { return []; }
  }

  function rememberPracticeReceipt(id) {
    var receipts = [id].concat(practiceReceipts().filter(function(previous) { return previous !== id; }));
    try { localStorage.setItem(RECEIPT_STORAGE_KEY, JSON.stringify(receipts.slice(0, 20))); }
    catch (_error) { /* Email verification remains available. */ }
  }

  var desk = { mode: '', session: '', rows: [], selected: null, widget: null, busy: false, timeout: null };

  function practiceLabel(row) {
    return row.date + ' · ' + practiceVenue(row.room) + '館 ' + row.room + ' 教室 · ' + row.startTime + '–' + row.endTime;
  }

  function practiceClockMinutes(time) {
    return Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
  }

  function practiceMoveChoices(day, original) {
    var duration = practiceClockMinutes(original.endTime) - practiceClockMinutes(original.startTime);
    if (!day || !Array.isArray(day.rooms) || ![60,90,120].includes(duration) || day.durationMinutes !== duration)
      throw new Error('無法核對空檔，請重新查詢。');
    return day.rooms.map(function(room) {
      var slots = [];
      room.slots.forEach(function(card) {
        buildStartOptions(card, duration).forEach(function(start) {
          if (day.date === original.date && room.room === original.room && start === original.startTime) return;
          var end = practiceClockMinutes(start) + duration;
          slots.push({ date: day.date, room: room.room, startTime: start,
            endTime: String(Math.floor(end / 60)).padStart(2, '0') + ':' + String(end % 60).padStart(2, '0') });
        });
      });
      return { room: room.room, slots: slots };
    }).filter(function(room) { return room.slots.length && /^[A-D]$/.test(room.room); });
  }

  function currentMoveChoice() {
    var selected = desk.options.find(function(r) { return r.room === byId('self-move-room').value; });
    return selected && selected.slots.find(function(s) { return s.startTime === byId('self-move-start').value; });
  }

  function renderMoveChoice() {
    var slot = currentMoveChoice();
    byId('self-unbilled').checked = false;
    byId('self-move-choice').textContent = slot ? '改至 ' + practiceLabel(slot) : '請選擇新時段。';
  }

  function renderMoveTimes() {
    var room = desk.options.find(function(r) { return r.room === byId('self-move-room').value; });
    var select = byId('self-move-start');
    select.innerHTML = '<option value="">請選擇時段</option>' + room.slots.map(function(slot) {
      return '<option value="' + escapeHtml(slot.startTime) + '">' + escapeHtml(slot.startTime + '–' + slot.endTime) + '</option>';
    }).join('');
    select.value = '';
    renderMoveChoice();
  }

  var cancelPolicy = '距開始至少 2 小時取消免扣。不足 2 小時取消或未到照常計點，VVIP 仍依每月額度折抵。';

  function cancelLabel(row) {
    return row && row.lateCharge === true ? '確認取消並照常計點' : '確認取消';
  }

  function cancelNotice(row) {
    if (!row) return '';
    if (row.lateCharge === true) return '距開始不足 2 小時，取消仍照常計點，VVIP 仍依每月額度折抵。確定要取消嗎？';
    if (row.status === '待確認資格') return '這筆預約尚未成立，取消免扣。確定要取消嗎？';
    return cancelPolicy + '確定要取消嗎？';
  }

  function selfMode(mode, message) {
    desk.mode = mode;
    var verifying = mode === 'verify';
    var identifying = mode === 'email' || verifying;
    var confirming = mode === 'confirm';
    var listing = mode === 'list';
    var moving = mode === 'moveDate' || mode === 'moveConfirm';
    if (!confirming && !moving) desk.selected = null;
    byId('self-move').hidden = !moving;
    byId('self-move-original').textContent = moving ? '原預約 ' + practiceLabel(desk.selected) : '';
    if (!moving) byId('self-move-date').value = '';
    byId('self-move-options').hidden = mode !== 'moveConfirm';
    if (mode !== 'moveConfirm') {
      desk.options = [];
      byId('self-unbilled').checked = false;
      byId('self-move-choice').textContent = '';
      byId('self-move-room').innerHTML = '';
      byId('self-move-start').innerHTML = '';
    }
    byId('self-message').textContent = message || '';
    byId('self-intro').className = confirming && desk.selected.lateCharge === true ? 'late-charge' : '';
    byId('self-intro').textContent = {
      device: '可查詢這台裝置最近 20 筆登記中尚未開始的預約。找不到時請改用 Email 驗證。',
      email: '用原登記信箱驗證，即可查看尚未開始的自主練習。',
      verify: '請在 10 分鐘內輸入驗證碼。若未收到，請檢查垃圾郵件，或等 60 秒再重新寄送。',
      list: desk.rows.length ? '已成立的預約' + cancelPolicy : '目前查無尚未開始的登記。',
      confirm: cancelNotice(desk.selected),
      moveDate: '練習時長維持不變。改期時，原時段和新時段都須距開始至少 2 小時。',
      moveConfirm: '只列出已確認場館資格、可容納原練習時長的空教室。',
      check: '請先更新預約狀態。若仍無法確認，請聯繫官方 LINE。'
    }[mode] || '';
    byId('self-identify').hidden = !identifying;
    byId('self-email').readOnly = verifying;
    byId('self-code-field').hidden = !verifying;
    byId('self-code').disabled = !verifying;
    byId('self-code').value = '';
    byId('self-confirm').hidden = !confirming;
    byId('self-billing').checked = false;
    byId('self-slot').textContent = confirming ? practiceLabel(desk.selected) : '';
    byId('self-list').innerHTML = listing ? desk.rows.map(function(row, index) {
      var canCancel = row.participantId && row.expectedSlot && !row.reviewPending;
      return '<div class="practice-row"><div><strong>' + escapeHtml(row.date + ' · ' + row.startTime + '–' + row.endTime) +
        '</strong><span>' + escapeHtml(practiceVenue(row.room) + '館 ' + row.room + ' 教室 · ' + row.status) + '</span>' +
        (row.reviewPending ? '<em>待 Tako 老師確認，原登記保留</em>' :
          row.lateCharge === true ? '<em>現在取消照常計點，已無法改期</em>' :
          row.status === '待確認資格' ? '<em>尚未成立，取消免扣</em>' :
          row.canMove === false ? '<em>如需改期請聯繫官方 LINE</em>' : '') + '</div>' +
        (canCancel ? '<div class="row-actions">' +
          (row.canMove && row.lateCharge !== true ? '<button type="button" class="btn primary" data-self-index="' + index +
            '" data-move="yes" aria-label="改期 ' + escapeHtml(practiceLabel(row)) + '">改期</button>' : '') +
          '<button type="button" class="btn" data-self-index="' + index + '" aria-label="取消登記 ' +
          escapeHtml(practiceLabel(row)) + '">取消登記</button></div>' : '') + '</div>';
    }).join('') : '';
    byId('self-action').textContent = {
      device: '查詢本機登記', email: '寄送驗證碼', verify: '驗證並查詢', list: '更新狀態', confirm: cancelLabel(desk.selected), check: '更新狀態',
      moveDate: '查看空檔', moveConfirm: '確認改期'
    }[mode] || '';
    byId('self-back').hidden = !confirming && !verifying && !moving;
    byId('self-back').textContent = (confirming || moving) ? '保留預約' : '重填或重寄';
    byId('self-email-mode').hidden = identifying || confirming || moving;
    byId('self-email-mode').textContent = desk.session ? '重新驗證 Email' : '改用 Email 驗證';
  }

  function resetSelfDesk(useEmail) {
    if (desk.timeout !== null) global.clearTimeout(desk.timeout);
    desk.timeout = null;
    desk.session = '';
    desk.rows = [];
    byId('self-email').value = '';
    selfMode(useEmail || !practiceReceipts().length ? 'email' : 'device');
  }

  function expireSelfDesk() {
    if (desk.busy) {
      desk.timeout = global.setTimeout(expireSelfDesk, 500);
      return;
    }
    resetSelfDesk();
    byId('self-message').textContent = '查詢已逾時，請重新驗證。';
  }

  function ensureSelfWidget() {
    if (desk.widget !== null) return;
    var key = global.SHERRY_TURNSTILE_SITE_KEY || readMetaContent('sherry-turnstile-site-key');
    if (!key || !global.turnstile || !global.turnstile.render) throw new Error('人機驗證正在載入，請稍後再試。');
    desk.widget = global.turnstile.render('#self-turnstile', {
      sitekey: key, action: 'student_practice_submit', theme: 'auto',
      size: byId('self-turnstile').clientWidth < 300 ? 'compact' : 'normal'
    });
  }

  function selfPayload(mode) {
    if (mode === 'device') return { selfAction: 'list', receipts: practiceReceipts() };
    if (mode === 'email') return { selfAction: 'sendCode', email: byId('self-email').value.trim() };
    if (mode === 'verify') return { selfAction: 'list', email: byId('self-email').value.trim(), code: byId('self-code').value.trim() };
    if (mode === 'moveDate' || mode === 'moveConfirm') {
      var date = byId('self-move-date').value.replace(/-/g, '/');
      var request = { selfAction: 'moveOptions', sessionToken: desk.session, participantId: desk.selected.participantId,
        expectedSlot: desk.selected.expectedSlot, date: date };
      if (mode === 'moveDate') return request;
      var slot = currentMoveChoice();
      if (!slot || slot.date !== date) throw new Error('請先選擇新時段。');
      if (!byId('self-unbilled').checked) throw new Error('請先核對新時段並確認尚未扣點。若已扣點，請聯繫官方 LINE。');
      return Object.assign(request, { selfAction: 'move', room: slot.room, startTime: slot.startTime, unbilled: true });
    }
    if (mode === 'confirm') return {
      selfAction: 'cancel', sessionToken: desk.session, participantId: desk.selected.participantId,
      expectedSlot: desk.selected.expectedSlot, billingConcern: byId('self-billing').checked,
      ...(desk.selected.lateCharge === true ? { lateAccepted: true } : {})
    };
    return { selfAction: 'list', sessionToken: desk.session };
  }

  async function submitSelfDesk() {
    var mode = desk.mode;
    if (desk.busy || !mode) return;
    if ((mode === 'email' || mode === 'verify') && !byId('self-identify').reportValidity()) return;
    if (mode === 'moveDate' && !byId('self-move-date').reportValidity()) return;
    var message = byId('self-message');
    var attempted = false;
    desk.busy = true;
    var controls = byId('my-practice').querySelectorAll('button, input, select');
    controls.forEach(function(item) { item.disabled = true; });
    try {
      var payload = selfPayload(mode);
      ensureSelfWidget();
      var token = global.turnstile.getResponse(desk.widget);
      if (!token) throw new Error('請先完成人機驗證。');
      message.textContent = '處理中，請稍候…';
      attempted = true;
      // Never replay a cancellation or move after a transport failure.
      var data = await callPublicApi('submit', { practice: payload }, token);
      if (!byId('my-practice').open) return;
      if (mode === 'email') {
        if (!data || data.accepted !== true) throw new Error('尚未確認寄送結果，請稍後查看信箱。');
        selfMode('verify', '驗證碼申請已收到，請查看信箱。');
      } else if (mode === 'moveDate') {
        if (!data || data.date !== payload.date) throw new Error('無法核對日期，請重新查詢。');
        desk.options = practiceMoveChoices(data, desk.selected);
        if (!desk.options.length) {
          selfMode('moveDate', '這天沒有可改的空教室，原預約仍保留。請換一天看看。');
        } else {
          selfMode('moveConfirm');
          var rooms = byId('self-move-room');
          rooms.innerHTML = desk.options.map(function(r) {
            return '<option value="' + r.room + '">' + practiceVenue(r.room) + '館 ' + r.room + ' 教室</option>';
          }).join('');
          rooms.value = desk.options.some(function(r) { return r.room === desk.selected.room; })
            ? desk.selected.room : desk.options[0].room;
          renderMoveTimes();
        }
      } else if (mode === 'moveConfirm') {
        var booking = data && data.booking;
        var choice = currentMoveChoice();
        if (!booking || data.outcome !== 'moved' || data.participantId !== payload.participantId ||
            booking.participantId !== payload.participantId || booking.date !== payload.date || booking.room !== payload.room ||
            booking.startTime !== payload.startTime || !choice || booking.endTime !== choice.endTime ||
            !booking.expectedSlot || booking.expectedSlot === payload.expectedSlot || booking.status !== '已成立') {
          throw new Error('尚未確認改期結果。');
        }
        desk.rows = desk.rows.map(function(row) {
          return row.participantId === booking.participantId ? booking : row;
        }).sort(function(a,b) { return (a.date+a.startTime).localeCompare(b.date+b.startTime); });
        recentBookings = recentBookings.filter(function(row) { return row.participantId !== booking.participantId; });
        rememberBooking(booking);
        selfMode('list', '已改期至 ' + practiceLabel(booking) + '。');
        loadAvailability();
        if (state.inviteId) refreshInvitation();
      } else if (mode === 'confirm') {
        if (!data || data.participantId !== payload.participantId || !['cancelled', 'review'].includes(data.outcome)) {
          throw new Error('尚未確認取消結果。');
        }
        var label = practiceLabel(desk.selected);
        if (data.outcome === 'review') {
          desk.selected.reviewPending = true;
          selfMode('list', label + '｜待 Tako 老師確認，原登記先保留，請勿重複申請。');
        } else {
          desk.rows = desk.rows.filter(function(row) { return row.participantId !== data.participantId; });
          recentBookings = recentBookings.filter(function(row) { return row.participantId !== data.participantId; });
          var receipt = data.lateCharge === true ? '已取消，這次仍照常計點，VVIP 仍依每月額度折抵。' :
            data.lateCharge === false ? '已取消，這次免扣。' : '已取消。';
          selfMode('list', label + '｜' + receipt);
          loadAvailability();
          if (state.inviteId) refreshInvitation();
        }
      } else {
        if (!data || !data.sessionToken || !Array.isArray(data.bookings)) throw new Error('無法確認登記，請重新查詢。');
        // A refresh uses the same server session and never extends its lifetime.
        if (!desk.session) desk.timeout = global.setTimeout(expireSelfDesk, 15 * 60 * 1000);
        desk.session = data.sessionToken;
        desk.rows = data.bookings;
        byId('self-email').value = '';
        selfMode('list');
      }
    } catch (error) {
      if (mode === 'moveConfirm' && attempted) {
        selfMode('check', error.code === 'upstream_rejected' ? error.message : '尚未確認改期結果，請更新狀態，勿重複送出。');
      } else if (mode === 'confirm' && attempted) {
        selfMode('check', error.code === 'upstream_rejected' ? error.message : '尚未確認取消結果，請勿重複送出。');
      } else {
        message.textContent = error.message || '無法確認結果，請稍後再試。';
      }
    } finally {
      desk.busy = false;
      controls.forEach(function(item) { item.disabled = false; });
      byId('self-code').disabled = desk.mode !== 'verify';
      if (attempted && desk.widget !== null) global.turnstile.reset(desk.widget);
      if (!byId('my-practice').open) resetSelfDesk();
      else byId('my-practice').scrollIntoView({ block: 'start' });
    }
  }

  function initSelfDesk() {
    var panel = byId('my-practice');
    panel.querySelector('summary').addEventListener('click', function(event) { if (desk.busy) event.preventDefault(); });
    panel.addEventListener('toggle', function() {
      resetSelfDesk();
      if (panel.open) {
        try { ensureSelfWidget(); } catch (error) { byId('self-message').textContent = error.message; }
      }
    });
    byId('self-action').addEventListener('click', submitSelfDesk);
    byId('self-identify').addEventListener('submit', function(event) {
      event.preventDefault();
      if (desk.mode === 'email' || desk.mode === 'verify') submitSelfDesk();
    });
    byId('self-email-mode').addEventListener('click', function() { resetSelfDesk(true); });
    byId('self-back').addEventListener('click', function() { selfMode(desk.mode === 'verify' ? 'email' : 'list'); });
    byId('self-move-date').addEventListener('change', function() {
      if (desk.mode === 'moveConfirm' || desk.mode === 'moveDate') selfMode('moveDate');
    });
    byId('self-move-room').addEventListener('change', renderMoveTimes);
    byId('self-move-start').addEventListener('change', renderMoveChoice);
    byId('self-list').addEventListener('click', function(event) {
      var button = event.target.closest('[data-self-index]');
      var row = button && desk.rows[button.dataset.selfIndex];
      if (!row || row.reviewPending || desk.busy || !desk.session || desk.mode !== 'list') return;
      if (button.dataset.move === 'yes' && (!row.canMove || row.lateCharge === true)) return;
      desk.selected = row;
      if (button.dataset.move === 'yes') {
        selfMode('moveDate');
        byId('self-move-date').min = byId('practice-date').min || '';
        byId('self-move-date').value = normalizeDateInput(row.date);
      } else {
        selfMode('confirm');
      }
      panel.scrollIntoView({ block: 'start' });
      byId('self-back').focus();
    });
    byId('self-billing').addEventListener('change', function(event) {
      byId('self-action').textContent = event.target.checked ? '送請 Tako 老師確認' : cancelLabel(desk.selected);
    });
    global.addEventListener('pagehide', function() { panel.open = false; resetSelfDesk(); });
    global.addEventListener('load', function() {
      if (panel.open && desk.widget === null && global.turnstile) {
        try { ensureSelfWidget(); byId('self-message').textContent = ''; }
        catch (error) { byId('self-message').textContent = error.message; }
      }
    });
    global.addEventListener('hashchange', function() {
      if (global.location.hash === '#my-practice') panel.open = true;
    });
    if (global.location.hash === '#my-practice') panel.open = true;
  }

  function showNotice(message, type) {
    var notice = byId('notice');
    notice.textContent = message || '';
    notice.className = 'notice ' + (message ? 'visible ' + (type || '') : '');
  }

  function ensureStudentTurnstile() {
    if (studentTurnstileWidgetId !== null) return studentTurnstileWidgetId;
    var siteKey = String(global.SHERRY_TURNSTILE_SITE_KEY || readMetaContent('sherry-turnstile-site-key') || '').trim();
    if (!siteKey) throw new Error('服務尚未完成設定。');
    if (!global.turnstile || typeof global.turnstile.render !== 'function') throw new Error('人機驗證尚未載入，請稍後再試。');
    studentTurnstileWidgetId = global.turnstile.render('#student-turnstile', {
      sitekey: siteKey,
      action: 'student_practice_submit',
      theme: 'auto'
    });
    return studentTurnstileWidgetId;
  }

  function getStudentTurnstileToken() {
    var widgetId = ensureStudentTurnstile();
    return String(global.turnstile.getResponse(widgetId) || '').trim();
  }

  function resetStudentTurnstile() {
    if (studentTurnstileWidgetId !== null && global.turnstile && typeof global.turnstile.reset === 'function') {
      global.turnstile.reset(studentTurnstileWidgetId);
    }
  }

  function renderRooms() {
    byId('rooms').innerHTML = ['A', 'B', 'C', 'D'].map(function(room) {
      var count = state.cards.filter(function(card) { return card.room === room; }).length;
      return '<button type="button" class="room-tab ' + (room === state.room ? 'active' : '') +
        '" data-room="' + room + '"><b>' + room + '</b><span>' + count + ' 個時段</span></button>';
    }).join('');
  }

  function renderSlots() {
    var slots = state.cards.filter(function(card) { return card.room === state.room; });
    var container = byId('slots');
    if (!slots.length) {
      container.innerHTML = state.data
        ? '<div class="empty-state"><b>這間教室當天沒有可登記時段</b></div>' : '';
      return;
    }
    container.innerHTML = slots.map(function(card) {
      var durations = card.type === 'shared'
        ? '使用原時段'
        : card.durations.map(function(minutes) { return minutes + ' 分'; }).join(' · ');
      return '<button type="button" class="slot-card ' + card.type + '" data-slot-key="' + escapeHtml(card.key) + '">' +
        '<span class="slot-time">' + escapeHtml(card.time) + '</span>' +
        '<strong>' + escapeHtml(card.title) + '</strong>' +
        '<span class="slot-meta">' + escapeHtml(durations) + '</span>' +
        '<span class="slot-action">' + (card.type === 'shared' ? '加入使用' : '選擇這個空檔') + ' <i>›</i></span></button>';
    }).join('');
  }

  function render() {
    renderRooms();
    renderSlots();
  }

  function updateAlternatives(more) {
    var id = ++state.searchId;
    var panel = byId('alternative-panel');
    var message = byId('alternative-message');
    var moreButton = byId('more-alternatives');
    if (!more) {
      state.alternatives = [];
      state.nextOffset = 0;
      state.partialSearch = false;
      byId('alternative-slots').innerHTML = '';
    }
    panel.hidden = !state.data || state.cards.some(function(card) { return card.room === state.room; });
    if (panel.hidden) return;
    byId('alternative-heading').textContent = practiceVenue(state.room) + '館最近可登記時段';
    message.textContent = '正在從所選日期往後查詢…';
    moreButton.hidden = true;
    findPracticeAlternatives({
      day: state.data, room: state.room, from: state.nextOffset, days: 7, limit: 3 - state.alternatives.length,
      active: function() { return id === state.searchId; },
      load: function(date) { return callPublicApi('availability', { date: date }); }
    }).then(function(result) {
      if (id !== state.searchId) return;
      state.nextOffset = result.nextOffset;
      state.partialSearch = state.partialSearch || result.incomplete;
      state.alternatives = state.alternatives.concat(result.cards);
      byId('alternative-slots').innerHTML = state.alternatives.map(function(card, index) {
        return '<button type="button" class="slot-card ' + card.type + '" data-alternative="' + index + '">' +
          '<strong>' + escapeHtml(card.date + ' · ' + card.room + ' 教室') + '</strong>' +
          '<span class="slot-time">' + escapeHtml(card.time) + '</span>' +
          '<span class="slot-meta">' + escapeHtml(card.title) + '</span><span class="slot-action">選擇 <i>›</i></span></button>';
      }).join('');
      var checkedThrough = practiceDayOffset(state.date, state.nextOffset - 1);
      message.textContent = (state.alternatives.length < 3 ? '已查到 ' + checkedThrough + '。' : '') +
        (state.partialSearch ? '部分日期暫時無法確認課表。' : '');
      // Continue in weekly batches across the regular three-month schedule. Stop
      // on an unread date so a service outage does not cause unbounded requests.
      if (state.alternatives.length < 3 && !result.incomplete && state.nextOffset < 90) {
        updateAlternatives(true);
        return;
      }
      moreButton.hidden = state.alternatives.length >= 3;
    }).catch(function() {
      if (id !== state.searchId) return;
      message.textContent = '暫時無法查詢同館時段。';
      moreButton.hidden = false;
    });
  }

  async function loadAvailability() {
    var id = ++state.loadId;
    state.searchId++;
    state.data = null;
    state.cards = [];
    byId('alternative-panel').hidden = true;
    showNotice('正在更新可登記時段…', 'loading');
    byId('slots').innerHTML = '<div class="loading-card"></div><div class="loading-card"></div>';
    try {
      var data = await callPublicApi('availability', { date: state.date });
      if (id !== state.loadId) return false;
      state.data = data;
      state.cards = eligiblePracticeCards(data, Date.now());
      showNotice('', '');
      render();
      updateAlternatives(false);
      return true;
    } catch (error) {
      if (id !== state.loadId) return false;
      state.data = null;
      render();
      showNotice(error.message || '暫時無法讀取空檔，請稍後再試。', 'error');
      return false;
    }
  }

  async function selectAlternative(card) {
    state.room = card.room;
    state.date = card.date;
    byId('practice-date').value = normalizeDateInput(card.date);
    if (!await loadAvailability() || state.room !== card.room || state.date !== card.date) return;
    var fresh = state.cards.find(function(item) {
      if (item.room !== card.room || item.type !== card.type) return false;
      return item.type === 'shared'
        ? item.groupId === card.groupId && item.startTime === card.startTime && item.endTime === card.endTime
        : item.startTime <= card.startTime && buildStartOptions(item, card.durations[0]).includes(card.startTime);
    });
    if (!fresh || state.data.courseSource !== 'live') {
      showNotice('這個時段目前無法確認，請重新選擇。', 'error');
      return;
    }
    openBooking(fresh);
    if (fresh.type === 'empty') byId('start-time').value = card.startTime;
  }

  function buildStartOptions(card, duration) {
    var start = Number(card.startTime.slice(0, 2)) * 60 + Number(card.startTime.slice(3));
    var end = Number(card.endTime.slice(0, 2)) * 60 + Number(card.endTime.slice(3));
    var values = [];
    for (var minute = start; minute + duration <= end; minute += 5) {
      values.push(String(Math.floor(minute / 60)).padStart(2, '0') + ':' + String(minute % 60).padStart(2, '0'));
    }
    return values;
  }

  function syncStartOptions() {
    var card = state.selected;
    if (!card || card.type === 'shared') return;
    var duration = Number(byId('duration').value);
    var options = buildStartOptions(card, duration);
    var select = byId('start-time');
    select.innerHTML = options.map(function(value) { return '<option>' + value + '</option>'; }).join('');
    select.value = options[0] || '';
  }

  function openBooking(card) {
    state.selected = card;
    state.draftInviteId = '';
    byId('booking-notice').textContent = '';
    byId('host-invite-field').hidden = !!card.inviteId;
    byId('host-invite').checked = false;
    byId('student-note').value = '';
    byId('app-name').value = '';
    byId('app-email').value = '';
    var formState = buildBookingFormState(card);
    byId('dialog-title').textContent = card.inviteId ? '填寫我的同行登記' : formState.title;
    byId('dialog-summary').textContent = normalizeDateInput(card.date).replace(/-/g, '/') + ' · ' + card.room + ' 教室 · ' + card.time;
    byId('duration-field').hidden = formState.durationFieldHidden;
    byId('start-field').hidden = formState.startFieldHidden;
    byId('start-time').disabled = formState.startDisabled;
    byId('duration').innerHTML = card.durations.map(function(value) {
      return '<option value="' + value + '">' + value + ' 分鐘</option>';
    }).join('');
    byId('duration').value = String(card.durations[0] || 60);
    if (formState.startOptions.length) {
      byId('start-time').innerHTML = formState.startOptions.map(function(value) {
        return '<option value="' + value + '">' + value + '</option>';
      }).join('');
      byId('start-time').value = formState.startOptions[0];
    } else {
      syncStartOptions();
    }
    state.usingOtherIdentity = false;
    var hasToken = !!storedStudentToken();
    byId('device-identity').hidden = !hasToken;
    byId('identity-fields').hidden = hasToken;
    byId('app-name').required = !hasToken;
    byId('app-email').required = !hasToken;
    byId('booking-dialog').showModal();
    try {
      ensureStudentTurnstile();
    } catch (error) {
      byId('booking-notice').textContent = error.message;
    }
  }

  function localInvitation() {
    return state.invitations.find(function(item) { return item.id === state.inviteId; });
  }

  function rememberInvitation(id, role, requestId, slot) {
    state.invitations = state.invitations.filter(function(item) { return item.id !== id; });
    state.invitations.unshift({
      id: id, role: role, requestId: requestId, date: slot.date, room: slot.room,
      startTime: slot.startTime, endTime: slot.endTime
    });
    try { localStorage.setItem(INVITATION_STORAGE_KEY, JSON.stringify(state.invitations)); } catch (_error) {}
    state.inviteId = id;
  }

  function readSavedInvitations() {
    try {
      var saved = JSON.parse(localStorage.getItem(INVITATION_STORAGE_KEY) || '[]');
      if (Array.isArray(saved)) state.invitations = saved.filter(function(item) {
        return item && invitePattern.test(item.id) && item.date >= state.date;
      });
    } catch (_error) {}
    var hash = new URLSearchParams(global.location.hash.slice(1));
    var id = hash.get('invite');
    state.inviteId = id || (state.invitations[0] && state.invitations[0].id) || '';
    if (state.inviteId) refreshInvitation();
  }

  function updateInvitationList() {
    var options = state.invitations.map(function(item) {
      return { id: item.id, label: item.date + ' · ' + item.room + ' 教室 · ' + item.startTime + (item.role === 'host' ? '（我發起）' : '（我同行）') };
    });
    if (!localInvitation()) options.unshift({ id: state.inviteId, label: '目前開啟的邀請' });
    byId('invitation-list-field').hidden = options.length < 2;
    byId('invitation-list').innerHTML = options.map(function(option) {
      return '<option value="' + escapeHtml(option.id) + '">' + escapeHtml(option.label) + '</option>';
    }).join('');
    byId('invitation-list').value = state.inviteId;
  }

  async function refreshInvitation() {
    var id = state.inviteId;
    var readId = ++state.inviteReadId;
    if (!id) return;
    state.invitation = null;
    byId('invitation-panel').hidden = false;
    updateInvitationList();
    ['invitation-progress', 'join-invitation', 'copy-invitation', 'open-revoke', 'invitation-link-field'].forEach(function(key) {
      byId(key).hidden = true;
    });
    byId('invitation-slot').textContent = '';
    byId('invitation-message').textContent = '正在確認同行登記…';
    try {
      if (!invitePattern.test(id)) throw new Error('這個同行邀請連結無效。');
      var result = await callPublicApi('status', { requestId: id });
      if (readId !== state.inviteReadId) return;
      if (!result || result.kind !== 'practiceInvitation' || !result.invitation) throw new Error('找不到這個同行邀請。');
      var invitation = result.invitation;
      var mine = localInvitation();
      state.invitation = invitation;
      byId('invitation-slot').textContent = practiceVenue(invitation.room) + '館 ' + invitation.room + ' 教室 · ' +
        invitation.date + ' · ' + invitation.startTime + '–' + invitation.endTime;
      byId('host-complete').textContent = invitation.hostCompleted ? '已送出' : '無有效登記';
      byId('guest-complete').textContent = invitation.guestCompleted ? '已送出' : '尚無有效登記';
      byId('invitation-progress').hidden = false;
      byId('copy-invitation').hidden = !mine || mine.role !== 'host' || invitation.state !== 'open';
      byId('open-revoke').hidden = byId('copy-invitation').hidden;
      byId('join-invitation').hidden = !!mine || invitation.state !== 'open';
      var messages = {
        open: mine && mine.role === 'host' ? '請只將連結傳給同行同學，由對方填寫自己的登記。' : '請以自己的 APP 身分填寫登記。',
        complete: '兩人均已送出，各自的資格依原登記流程確認。',
        changed: '原登記或時段已異動，這個邀請已停止接受登記。',
        expired: '已超過開始前兩小時的登記期限。',
        revoked: '發起人已撤回這個邀請。'
      };
      byId('invitation-message').textContent = messages[invitation.state] || '這個邀請目前無法使用。';
    } catch (error) {
      if (readId === state.inviteReadId) byId('invitation-message').textContent = error.message || '暫時無法更新同行登記。';
    }
  }

  async function copyInvitation() {
    var url = buildPracticeInviteUrl(global.location.href, state.inviteId);
    try {
      await global.navigator.clipboard.writeText(url);
      byId('invitation-message').textContent = '已複製邀請連結，可傳給同行同學。';
    } catch (_error) {
      byId('invitation-link-field').hidden = false;
      byId('invitation-link').value = url;
      byId('invitation-link').select();
    }
  }

  function openInvitedBooking() {
    var invitation = state.invitation;
    if (!invitation || invitation.state !== 'open') return;
    var duration = (Date.parse('2000-01-01T' + invitation.endTime + ':00Z') -
      Date.parse('2000-01-01T' + invitation.startTime + ':00Z')) / 60000;
    openBooking({
      type: 'shared', inviteId: state.inviteId, date: invitation.date, room: invitation.room,
      startTime: invitation.startTime, endTime: invitation.endTime, durations: [duration],
      time: invitation.startTime + '–' + invitation.endTime
    });
  }

  function openRevoke() {
    byId('revoke-message').textContent = '';
    byId('revoke-dialog').showModal();
    try {
      var siteKey = String(global.SHERRY_TURNSTILE_SITE_KEY || readMetaContent('sherry-turnstile-site-key') || '');
      if (!siteKey || !global.turnstile) throw new Error('人機驗證尚未載入，請稍後再試。');
      if (revokeWidgetId === null) {
        revokeWidgetId = global.turnstile.render('#revoke-turnstile', { sitekey: siteKey, action: 'student_practice_submit', theme: 'auto' });
      } else global.turnstile.reset(revokeWidgetId);
    } catch (error) { byId('revoke-message').textContent = error.message; }
  }

  async function revokeInvitation() {
    var owner = localInvitation();
    if (!owner || owner.role !== 'host') return;
    var button = byId('confirm-revoke');
    button.disabled = true;
    try {
      var token = revokeWidgetId === null ? '' : global.turnstile.getResponse(revokeWidgetId);
      await callPublicApi('submit', { practice: { invitationAction: 'revoke', inviteId: owner.id, ownerRequestId: owner.requestId } }, token);
      byId('revoke-dialog').close();
    } catch (error) {
      byId('revoke-message').textContent = error.message;
    } finally {
      button.disabled = false;
      if (revokeWidgetId !== null) global.turnstile.reset(revokeWidgetId);
      await refreshInvitation();
      if (state.invitation && state.invitation.state === 'revoked' && byId('revoke-dialog').open) byId('revoke-dialog').close();
    }
  }

  async function submitBooking(event) {
    event.preventDefault();
    var button = byId('submit-booking');
    button.disabled = true;
    button.textContent = '送出中…';
    showNotice('', '');
    try {
      var card = Object.assign({}, state.selected, { selectedStartTime: byId('start-time').value });
      var payload = buildSubmissionPayload(card, byId('duration').value, {
        studentToken: state.usingOtherIdentity ? '' : storedStudentToken(),
        appName: byId('app-name').value,
        email: byId('app-email').value
      }, byId('student-note').value);
      var turnstileToken = getStudentTurnstileToken();
      if (!card.inviteId && byId('host-invite').checked) {
        if (!state.draftInviteId) state.draftInviteId = newPracticeInviteId();
        payload.inviteRole = 'host';
        payload.inviteId = state.draftInviteId;
      }
      var submissionKey = JSON.stringify(payload);
      if (!state.lastSubmission || state.lastSubmission.key !== submissionKey) {
        var requestId = global.crypto.randomUUID();
        while (invitePattern.test(requestId)) requestId = global.crypto.randomUUID();
        state.lastSubmission = { key: submissionKey, requestId: requestId };
      }
      payload.requestId = state.lastSubmission.requestId;
      var result = await submitWithReceipt(payload, turnstileToken, {
        onChecking: function() {
          button.textContent = '確認登記結果中…';
          showNotice('回覆較慢，正在確認是否已收到登記，請勿重複送出。', '');
        }
      });
      if (!result || !result.participantId || !['已成立', '待確認資格'].includes(result.status)) {
        throw new Error('登記結果尚未確認，請聯繫官方 LINE 查詢，請勿重複送出。');
      }
      // Only an unresolved attempt may reuse this receipt. A later booking of
      // the same slot after cancellation must create a new registration.
      if (state.lastSubmission && state.lastSubmission.requestId === payload.requestId) state.lastSubmission = null;
      if (result.studentToken && !state.usingOtherIdentity) {
        try { localStorage.setItem(STORAGE_KEY, result.studentToken); } catch (_storageError) { /* Registration is already saved. */ }
      }
      if (!state.usingOtherIdentity) rememberPracticeReceipt(payload.requestId);
      if (byId('my-practice').open && !desk.busy) resetSelfDesk();
      if (payload.inviteId) {
        rememberInvitation(payload.inviteId, payload.inviteRole, payload.requestId, result);
        refreshInvitation();
      }
      showNotice('', '');
      byId('booking-dialog').close();
      byId('success-title').textContent = result.status === '已成立' ? '登記已成立' : '申請已收到';
      byId('success-copy').textContent = result.status === '已成立'
        ? '請到「我的預約」改期或取消。' + cancelPolicy
        : '目前待老師確認資格，尚未成立，請勿重複送出。';
      byId('close-success').textContent = payload.inviteId ? '查看同行登記' : '我知道了';
      byId('success-dialog').showModal();
      await loadAvailability();
    } catch (error) {
      byId('booking-notice').textContent = error.message || '送出失敗，請稍後再試。';
      if (state.selected && state.selected.inviteId) refreshInvitation();
    } finally {
      resetStudentTurnstile();
      button.disabled = false;
      button.textContent = '確認送出';
    }
  }

  function init() {
    initSelfDesk();
    var today = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(new Date());
    state.date = today.replace(/-/g, '/');
    byId('practice-date').value = today;
    byId('practice-date').min = today;
    byId('practice-date').addEventListener('change', function(event) {
      state.date = event.target.value.replace(/-/g, '/');
      loadAvailability();
    });
    byId('rooms').addEventListener('click', function(event) {
      var button = event.target.closest('[data-room]');
      if (!button) return;
      state.room = button.dataset.room;
      render();
      updateAlternatives(false);
    });
    byId('slots').addEventListener('click', function(event) {
      var button = event.target.closest('[data-slot-key]');
      if (!button) return;
      var card = state.cards.find(function(item) { return item.key === button.dataset.slotKey; });
      if (card) openBooking(card);
    });
    byId('duration').addEventListener('change', syncStartOptions);
    byId('change-identity').addEventListener('click', function() {
      state.usingOtherIdentity = true;
      byId('device-identity').hidden = true;
      byId('identity-fields').hidden = false;
      byId('app-name').required = true;
      byId('app-email').required = true;
      byId('app-name').focus();
    });
    byId('alternative-slots').addEventListener('click', function(event) {
      var button = event.target.closest('[data-alternative]');
      if (button && state.alternatives[button.dataset.alternative]) selectAlternative(state.alternatives[button.dataset.alternative]);
    });
    byId('more-alternatives').addEventListener('click', function() { updateAlternatives(true); });
    byId('join-invitation').addEventListener('click', openInvitedBooking);
    byId('copy-invitation').addEventListener('click', copyInvitation);
    byId('refresh-invitation').addEventListener('click', refreshInvitation);
    byId('invitation-list').addEventListener('change', function(event) {
      state.inviteId = event.target.value;
      refreshInvitation();
    });
    byId('open-revoke').addEventListener('click', openRevoke);
    byId('confirm-revoke').addEventListener('click', revokeInvitation);
    byId('close-revoke').addEventListener('click', function() { byId('revoke-dialog').close(); });
    byId('booking-form').addEventListener('submit', submitBooking);
    byId('close-booking').addEventListener('click', function() { byId('booking-dialog').close(); });
    byId('close-success').addEventListener('click', function() {
      byId('success-dialog').close();
      if (byId('close-success').textContent === '查看同行登記') byId('invitation-panel').scrollIntoView({ block: 'start' });
    });
    readSavedInvitations();
    loadAvailability();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(typeof window !== 'undefined' ? window : this);
