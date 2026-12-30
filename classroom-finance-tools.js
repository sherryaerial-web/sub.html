(function(root) {
  'use strict';
  const audiences = {all:'全體在職老師',formal:'正式老師',substitute:'代課老師'};
  const money = v => v == null ? '無資料' : Number(v).toLocaleString('zh-TW');
  const delta = v => v == null ? '無法比較' : (v > 0 ? '+' : '') + money(v);

  function node(tag, text, className) {
    const el = document.createElement(tag);
    if (text != null) el.textContent = String(text);
    if (className) el.className = className;
    return el;
  }
  function field(label, control) {
    const el = node('label', null, 'classroom-field');
    el.append(node('span', label), control);
    return el;
  }
  function note(text) { return node('p', text, 'main-meta'); }
  function disclosure(title) {
    const el = node('details', null, 'main-disclosure');
    el.append(node('summary', title));
    return el;
  }
  function warnings(list) {
    const box = node('div');
    (list || []).filter(Boolean).forEach(message => box.append(node('p', message, 'main-state is-error')));
    return box;
  }
  function payrollTable(caption, labels, rows) {
    const wrap = node('div', null, 'main-table-scroll'), table = node('table', null, 'main-table');
    wrap.tabIndex = 0;
    wrap.setAttribute('role','region');
    wrap.setAttribute('aria-label',caption);
    table.append(node('caption',caption,'sr-only'));
    const head = table.createTHead().insertRow();
    labels.forEach(label => { const th = node('th',label); th.scope = 'col'; head.append(th); });
    const body = table.createTBody();
    rows.forEach(cells => {
      const row = body.insertRow();
      cells.forEach(cell => row.insertCell().textContent = String(cell ?? '未留存'));
    });
    wrap.append(table);
    return wrap;
  }
  function renderDrift(data) {
    const section = node('div');
    section.append(warnings(data.warnings));
    if (!data.available) return section;
    section.append(note('發布版 ' + data.version + ' ｜ 查核時間 ' + data.checkedAt));
    if (data.courseSource) section.append(note('課程來源：' + data.courseSource));
    const groups = new Map();
    (data.items || []).forEach(item => {
      const teacher = item.teacherName || '整月紀錄';
      if (!groups.has(teacher)) groups.set(teacher,[]);
      groups.get(teacher).push(item);
    });
    if (!groups.size) section.append(note(data.coursesAvailable && data.deductionsAvailable ?
      '已核對的課程與扣款來源沒有差異。' : '可核對的部分尚未發現差異。'));
    Array.from(groups.keys()).sort().forEach(teacher => {
      const items = groups.get(teacher), details = disclosure(teacher + ' · ' + items.length + ' 筆差異');
      items.forEach(item => {
        const box = node('section', null, 'classroom-row');
        box.append(node('strong',item.title + ' · ' + item.state),note([item.date,item.lineId].filter(Boolean).join(' ｜ ')));
        box.append(payrollTable('來源差異', ['欄位','發布時','目前來源'], item.changes.map(change => [
          change.field + (change.incomplete ? '（資料未齊）' : ''),change.before,change.after
        ])));
        details.append(box);
      });
      section.append(details);
    });
    if (data.coverageNote) section.append(note(data.coverageNote));
    return section;
  }
  function renderComparison(data) {
    const section = node('div');
    section.append(warnings(data.warnings));
    if (data.version || data.previousVersion) section.append(note(data.previousMonth + ' 版本 ' + (data.previousVersion || '未取得') +
      ' ｜ ' + data.month + ' 版本 ' + (data.version || '未取得')));
    if (data.available || data.baselineAvailable) section.append(node('p','全體應領總額　' + money(data.previousTotal) +
      ' → ' + money(data.currentTotal) + ' 元　｜　差額 ' + delta(data.delta)));
    (data.teachers || []).forEach(teacher => {
      const details = disclosure(teacher.teacherName + ' · ' + (teacher.previousTotal == null ? '缺少上月結算' :
        teacher.currentTotal == null ? '缺少本月結算' : '差額 ' + delta(teacher.delta) + ' 元'));
      details.append(note('應領總額　' + money(teacher.previousTotal) + ' → ' + money(teacher.currentTotal) + ' 元'));
      const parts = teacher.parts.map(p => {
        const teaching = p.key.startsWith('line:');
        const label = teaching ? p.label + '\n堂數 ' + money(p.previousCount) + ' → ' + money(p.currentCount) +
          ' ／ 出席人次 ' + money(p.previousAttendance) + ' → ' + money(p.currentAttendance) : p.label;
        return [label,money(p.previous),money(p.current),delta(p.delta)];
      });
      details.append(payrollTable(teacher.teacherName + ' 薪資拆解', ['薪項',data.previousMonth,data.month,'差額'],parts));
      section.append(details);
    });
    return section;
  }
  function defaultMonth() {
    const day = new Date(Date.now() + 8 * 3600000);
    return new Date(Date.UTC(day.getUTCFullYear(),day.getUTCMonth() - 1,1)).toISOString().slice(0,7);
  }
  function countdown(remaining) {
    const total = Math.ceil(Math.abs(remaining) / 60000);
    return (remaining > 0 ? '距核對期限還有 ' : '已到期，超過 ') + Math.floor(total / 60) + ' 小時 ' + total % 60 + ' 分';
  }

  function mount(container, tool, api) {
    const app = node('section', null, 'main-section'), status = node('p', '', 'main-state');
    status.setAttribute('role','status');
    const controls = node('div'), results = node('div'), preview = node('div');
    app.append(controls, status, preview, results);
    container.replaceChildren(app);
    let closed = false, pending = null, timer = null, reportEpoch = 0, formEpoch = 0, sending = false;
    const active = () => !closed && app.parentNode === container;
    const message = (value, error = false) => {
      if (!active()) return;
      status.textContent = value;
      status.className = 'main-state' + (error ? ' is-error' : '');
    };
    function button(label, fn) {
      const b = node('button', label, 'compact-button');
      b.type = 'button';
      b.addEventListener('click', async () => {
        if (!active() || b.disabled || sending) return;
        b.disabled = true;
        try { await fn(); }
        catch (e) { message(e.message || String(e),true); }
        finally { if (active()) b.disabled = false; }
      });
      return b;
    }
    function resetPreview() { formEpoch++; pending = null; preview.replaceChildren(); }
    function resetTimer() { if (timer) clearInterval(timer); timer = null; }
    async function read(action, params) { return api.callApi(action,params); }
    async function write(action, params) { return (api.callPostApi || api.callApi)(action,params); }
    function prepare(data, label, confirmLabel, confirmAction) {
      pending = data;
      const head = node('strong',data.heading), copy = node('p',data.content, 'main-history-detail');
      preview.replaceChildren(node('h3',label),head,copy,note('收件人 ' + data.names.length + ' 位：' + (data.names.join('、') || '無')));
      if (!data.names.length) return;
      const confirmed = button(confirmLabel, async () => {
        if (pending !== data) return;
        sending = true;
        const inputs = Array.from(app.querySelectorAll('input,select,textarea')).filter(input => !input.disabled);
        inputs.forEach(input => input.disabled = true);
        try { await confirmAction(data); }
        finally { sending = false; inputs.forEach(input => input.disabled = false); }
      });
      preview.append(confirmed);
    }

    if (tool === 'bell') {
      const audience = node('select'), heading = node('input'), content = node('textarea'), counts = note('');
      Object.entries(audiences).forEach(([key,label]) => { const opt = node('option',label); opt.value = key; audience.append(opt); });
      heading.maxLength = 80; content.maxLength = 500; content.rows = 4;
      [audience, heading, content].forEach(input => input.addEventListener('input',resetPreview));
      audience.addEventListener('change',resetPreview);
      async function history() {
        const epoch = ++reportEpoch;
        const data = await read('getClassroomBellAnnouncements',{});
        if (!active() || epoch !== reportEpoch) return;
        const c = data.counts;
        counts.textContent = '在職 ' + c.all + ' 位 · 正式 ' + c.formal + ' 位 · 代課 ' + c.substitute +
          ' 位 · 身分未設定 ' + c.unassigned + ' 位（納入全體公告）';
        results.replaceChildren(node('h3','公告紀錄'));
        (data.items || []).forEach(item => {
          const detail = disclosure(item.heading + ' · 已讀 ' + item.readCount + '／已送達鈴鐺 ' + item.sentCount);
          detail.append(note([item.createdAt,item.actor,audiences[item.audience] || '未分類'].join(' ｜ ')),node('p',item.content,'main-history-detail'));
          results.append(detail);
        });
        if (!data.items?.length) results.append(note('目前沒有已發布的鈴鐺公告。'));
      }
      const compose = button('預覽公告', async () => {
        resetPreview(); const epoch = formEpoch;
        const params = {audience:audience.value,heading:heading.value.trim(),content:content.value.trim()};
        if (!params.heading || !params.content) throw Error('請輸入公告標題與內容。');
        message('正在核對在職收件名單…');
        const data = await read('previewClassroomBellAnnouncement',params);
        if (!active() || epoch !== formEpoch) { if (active()) message('草稿已更新，請重新預覽。'); return; }
        message('');
        prepare(data,'鈴鐺公告預覽','確認發布公告',async p => {
          const result = await write('sendClassroomBellAnnouncement',{...params,requestId:p.requestId,previewKey:p.previewKey});
          if (!active()) return;
          resetPreview(); heading.value = ''; content.value = '';
          message('已送達 ' + result.sentCount + ' 位老師的站內鈴鐺。');
          await history();
        });
      });
      controls.append(field('公告對象',audience), counts,field('公告標題',heading),field('公告內容',content),
        note('公告只顯示在站內鈴鐺。'),compose,button('更新已讀人數',history));
      history().catch(e => message(e.message,true));
    } else {
      const month = node('input');
      month.type = 'month'; month.value = /^\d{4}-(0[1-9]|1[0-2])$/.test(api.month) ? api.month : defaultMonth();
      const actions = {drift:'getClassroomPayrollSourceDrift',comparison:'getClassroomPayrollMonthComparison',deadline:'getClassroomPayrollReviewDeadline'};
      function deadline(data) {
        const view = node('div');
        if (data.warning) view.append(warnings([data.warning]));
        if (!data.available) return view;
        view.append(note('發布版 ' + data.version));
        if (data.deadlineMs != null) {
          const clock = node('strong');
          const received = Date.now();
          function tick() {
            if (!active()) { resetTimer(); return; }
            clock.textContent = countdown(data.deadlineMs - data.nowMs - (Date.now() - received));
          }
          tick(); timer = setInterval(tick,30000);
          view.append(clock,note('發布 ' + data.publishedAt + ' ｜ 期限 ' + data.deadlineAt + '（台灣時間）'));
        }
        view.append(node('h3','仍待老師確認 · ' + data.teachers.length + ' 位'));
        if (!data.teachers.length) { view.append(note('本版沒有待老師確認的薪資。')); return view; }
        const choices = [];
        data.teachers.forEach(t => {
          const input = node('input'); input.type = 'checkbox'; input.value = t.teacherName; input.disabled = !t.eligible;
          const label = node('label',null,'classroom-check');
          label.append(input,node('span',t.teacherName + ' · ' + t.reason)); view.append(label);
          input.addEventListener('change',resetPreview);
          if (t.eligible) choices.push(input);
        });
        if (choices.length) {
          view.append(button('選取全部可提醒老師', () => {
            resetPreview(); choices.forEach(choice => choice.checked = true);
          }),button('預覽核薪提醒', async () => {
            resetPreview(); const epoch = formEpoch;
            const names = choices.filter(input => input.checked).map(input => input.value);
            if (!names.length) throw Error('請先勾選要提醒的老師。');
            const params = {month:data.month,version:data.version,teacherNames:names};
            const p = await read('previewClassroomPayrollReminder',params);
            if (!active() || epoch !== formEpoch) return;
            message('');
            prepare(p,'站內鈴鐺與推播預覽','確認送出提醒',async confirmed => {
              const result = await write('sendClassroomPayrollReminder',{...params,requestId:confirmed.requestId,previewKey:confirmed.previewKey});
              if (!active()) return;
              resetPreview();
              const state = {accepted:'推播已受理',failed:'推播未受理',unknown:'推播結果待核對',sending:'推播處理中或待核對'};
              const feedback = (result.inboxSaved ? '已存入 ' + result.recipientCount + ' 位老師的鈴鐺。' : '') +
                (state[result.pushState] || '推播狀態待核對') + '。' + (result.error || '');
              await load(feedback,result.pushState !== 'accepted');
            });
          }));
        }
        return view;
      }
      function paymentReview(data, epoch) {
        const source = data.paymentSource;
        if (!source || data.month !== month.value) return;
        const pane = node('section',null,'classroom-row');
        results.append(pane);
        const valid = '核對有效至台灣時間 ' + source.untilText + '。請關閉視窗並按「查詢」更新匯出狀態。';
        if (!source.count || source.reason) {
          if (source.reason) pane.append(note('已核實例外並沿用結算，理由為「' + source.reason + '」。'));
          pane.append(note(valid));
          return;
        }
        const reason = node('input', null, 'text-input'), accepted = node('input');
        reason.maxLength = 200;
        accepted.type = 'checkbox';
        const label = node('label',null,'classroom-check');
        label.append(accepted,node('span','我已逐筆核對以上差異，確認沿用目前結算金額。'));
        pane.append(note('差異未核實前僅可匯出草稿。確定要保留原金額才填寫，原因會留在管理紀錄。'),
          field('沿用結算的原因',reason),label,button('保留例外並沿用結算',async () => {
            if (epoch !== reportEpoch || month.value !== data.month) throw Error('請重新核對本月來源。');
            if (!accepted.checked || !reason.value.trim()) throw Error('請勾選確認並填寫核實原因。');
            sending = true; month.disabled = reason.disabled = accepted.disabled = true;
            try {
              const result = await write('confirmClassroomPaymentException',{month:data.month,version:data.version,key:source.key,
                confirm:'YES',reason:reason.value.trim()});
              if (!active() || epoch !== reportEpoch || month.value !== data.month) return;
              if (!result?.ok || result.month !== data.month || result.version !== data.version) throw Error('尚未確認保存結果，請重新核對。');
              pane.replaceChildren(note('已記錄核對原因。' + valid)); message('');
            } finally { sending = false; month.disabled = reason.disabled = accepted.disabled = false; }
          }));
      }
      async function load(feedback = '', error = false) {
        const epoch = ++reportEpoch;
        resetPreview(); resetTimer(); results.replaceChildren();
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month.value)) { message('請選擇薪資月份。',true); return; }
        message(tool === 'drift' ? '正在讀取發布快照及來源…' : '正在讀取已發布薪資…');
        try {
          const data = await read(actions[tool],{month:month.value});
          if (!active() || epoch !== reportEpoch) return;
          results.append(tool === 'drift' ? renderDrift(data) : tool === 'comparison' ? renderComparison(data) : deadline(data));
          if (tool === 'drift') paymentReview(data,epoch);
          message(feedback,error);
        } catch (e) {
          if (active() && epoch === reportEpoch) message([feedback,e.message].filter(Boolean).join(' '),true);
        }
      }
      controls.append(field('薪資月份',month),button(tool === 'drift' ? '重新核對來源' : '重新讀取', () => load()));
      month.addEventListener('change', () => load());
      load();
    }
    return () => { closed = true; resetTimer(); };
  }

  const months = Array.from({length:12},(_,i) => String(i+1).padStart(2,'0'));
  const reviewLabels = {pending:'待核對',confirmed:'已確認',disputed:'待修正'};
  const decisionLabels = {pending:'待管理員確認',hold:'暫緩申報',open:'開放本人核對'};
  const maskedId = /^[A-Z0-9]\*{6}[A-Z0-9]{3}$/;
  const hasAmount = (item,m) => Number.isFinite(item.months?.[m]);
  const missing = item => months.filter(m => !hasAmount(item,m));
  const sources = item => Array.from(new Set([item.sourceName,...(item.aliases || [])].filter(Boolean))).join('、');
  const amount = value => money(value) + ' 元';
  const caution = text => node('p',text,'annual-caution');

  // Only the prepared, masked format may leave this device, even for a preview.

  // Compare the transfer sheet with the dashboard used to build the export.
  // Ignore notes and all unrelated sheets. A cached formula value is never evidence of a payment.
  const paymentSheetName = '給雪莉的格式';
  const paymentSheetMaxRows = 2000;
  function payrollFileSheetRows(sheet) {
    if (!sheet || !sheet['!ref']) throw new Error('找不到「給雪莉的格式」工作表或內容為空。');
    if ([0,1].some(i=>sheet['!cols']?.[i]?.hidden)) {
      throw new Error('姓名欄或金額欄已隱藏，請取消隱藏後再核對。');
    }
    const hasFormula = cell => cell?.f != null || cell?.F != null;
    const byRow = new Map();
    for (const ref of [sheet['!ref'],sheet['!fullref']].filter(Boolean)) {
      const end = /^([A-Z]{1,3})(\d+)$/.exec(String(ref).split(':').pop());
      if (!end || Number(end[2]) > paymentSheetMaxRows) throw new Error('請使用最多 2,000 列的原始薪資表。');
    }
    for (const ref of Object.keys(sheet)) {
      const match = /^([A-Z]+)(\d+)$/.exec(ref);
      if (!match) continue;
      const [,column,number] = match;
      const i = Number(number);
      if (!i || i > paymentSheetMaxRows) throw new Error('請使用最多 2,000 列的原始薪資表。');
      if (column !== 'A' && column !== 'B') continue;
      if (sheet['!rows']?.[i-1]?.hidden && (hasFormula(sheet[ref]) || String(sheet[ref]?.v??'').trim())) {
        throw new Error('「給雪莉的格式」第 '+i+' 列已隱藏，請取消篩選或隱藏後再核對。');
      }
      if (!byRow.has(i)) byRow.set(i,{rowNumber:i});
      const cell = sheet[ref], row = byRow.get(i);
      if (column === 'A') {
        row.name = String(cell?.v ?? '').trim();
        row.invalidName = hasFormula(cell) || ['b','d','e'].includes(cell?.t);
      } else {
        row.amount = cell?.v;
        row.invalidAmount = ['b','d','e'].includes(cell?.t);
        row.formula = hasFormula(cell);
      }
    }
    const rows = [...byRow.values()].sort((a,b)=>a.rowNumber-b.rowNumber);
    if (!rows.some(r => r.name || r.amount != null && r.amount !== '')) {
      throw new Error('找不到原表的姓名欄與金額欄，請確認檔案。');
    }
    return rows;
  }

  function comparePayrollFile(data, workbook, fileName) {
    const month = data?.month;
    if (!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(month) || !data.version ||
        !Array.isArray(data.sherryFormatRows) || !data.sherryFormatRows.length) {
      throw new Error('請先查詢有結算資料的薪資月份。');
    }
    if (workbook?.Workbook?.Sheets?.some(s=>s.name===paymentSheetName && Number(s.Hidden)>0)) {
      throw new Error('「給雪莉的格式」分頁已隱藏，請取消隱藏後再核對。');
    }
    const input = payrollFileSheetRows(workbook?.Sheets?.[paymentSheetName]);
    const warnings = [];
    if (String(fileName||'').includes('核對草稿') || input[0]?.name === '核對草稿｜請勿付款') {
      warnings.push('這份檔案是核對草稿，請勿用於付款。');
    }
    const periods = String(fileName||'').match(/(?<!\d)20\d\d[-_/.年]?(?:0?[1-9]|1[0-2])(?!\d)/g) || [];
    const months = periods.map(m => m.slice(0,4)+'-'+m.slice(4).replace(/\D/g,'').padStart(2,'0'));
    if (!months.length) warnings.push('檔名沒有可辨識的月份，請另確認薪資月份。');
    else if (months.some(m=>m!==month)) warnings.push('檔名月份與目前薪資月份不一致，請核對原檔。');
    if (data.paymentCheck?.errors?.length) warnings.push('系統轉帳名單尚有差異，請先查明原因。');
    const bankNames = new Set(['中國信託銀行','台新銀行','Linepay','國泰銀行','匯款方式待確認']);
    const header = value => /^(?:金額|薪資|薪資金額|匯款金額|轉帳金額)$/.test(String(value??'').trim());
    const total = name => /(?:小計|合計|總計|總額)$/.test(name);
    const blank = value => value == null || String(value).trim()==='';
    function bankHeading(name,value) {
      if (!name || (!bankNames.has(name) && !/(?:銀行|信用合作社|農會|郵局|中華郵政)$/.test(name) && !header(value))) return null;
      return /^(?:轉帳群組(?:[／/]銀行)?|銀行(?:名稱)?|匯款方式|付款方式|轉帳方式)$/.test(name)?'':name;
    }
    function amountOf(value) {
      if (typeof value==='string') {
        const text = value.trim();
        if (!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(text)) return null;
        value = Number(text.replace(/,/g,''));
      }
      if (!Number.isFinite(value)) return null;
      const cents = Math.round(value*100);
      return Number.isSafeInteger(cents) && cents/100===value ? value : null;
    }
    const due = new Map(), names = new Map(), totals = {expectedTotal:0,expectedCount:0,actualTotal:0,actualCount:0};
    function remember(name,key) {
      if (!names.has(key)) names.set(key,new Set());
      names.get(key).add(name);
    }
    function accumulate(which,amount) {
      if (!(amount>0)) return;
      totals[which+'Count']++;
      totals[which+'Total']+=Math.round(amount*100);
      if (!Number.isSafeInteger(totals[which+'Total'])) throw new Error('金額超出可核對的範圍。');
    }
    let bank = '';
    for (const raw of data.sherryFormatRows) {
      const name=String(raw?.[0]??'').trim(), value=raw?.[1];
      const group = bankHeading(name,value);
      if (group!==null) {bank=group; continue;}
      if (!name || total(name)) continue;
      remember(name,name);
      if (/^[=+\-@]/.test(name)) remember(name,"'"+name);
      if (blank(value)) continue;
      const expected=amountOf(value);
      if (expected==null || expected<0) {warnings.push('系統轉帳表有非數字或負金額，請核對。');continue;}
      if (expected===0) continue;
      if (!due.has(name)) due.set(name,[]);
      due.get(name).push({name,bank,expected});
      accumulate('expected',expected);
    }
    const entries=[], empty=new Map(), duplicates=new Map();
    bank='';
    for (const record of input) {
      const {rowNumber,amount,formula,invalidAmount,invalidName}=record;
      const label = record.name || '';
      const group = bankHeading(label,amount);
      if (!invalidName && !formula && !invalidAmount && group!==null && (blank(amount)||header(amount))) {
        bank=group;
        continue;
      }
      if (group!==null && !header(amount)) bank=group;
      if (!invalidName && total(label)) {
        if (formula || !blank(amount)) warnings.push('第 '+rowNumber+' 列是小計或總額，請另核對。');
        continue;
      }
      const matches = names.get(label);
      const unique = !invalidName && matches?.size===1;
      const name = unique ? matches.values().next().value : label;
      const actual = formula || invalidAmount || blank(amount) ? null : amountOf(amount);
      const flags=[];
      if (invalidName) flags.push('姓名為公式或無效資料');
      if (matches?.size>1) flags.push('姓名對應不唯一');
      if (formula) flags.push('金額為公式');
      else if (invalidAmount || (!blank(amount)&&actual===null)) flags.push('金額無效');
      else if (actual<0) flags.push('金額為負數');
      else if (actual>0 && typeof amount==='string') flags.push('金額為文字');
      if (!flags.length && (actual===0 || blank(amount))) {
        if (unique && due.has(name) && !empty.has(name)) empty.set(name,{actual,actualBank:bank,rowNumber});
        continue;
      }
      if (!name) flags.push('缺少姓名');
      if (group!==null) flags.push('銀行標題列含異常金額');
      accumulate('actual',actual);
      const key=unique && due.has(name)?name:null;
      if (name) duplicates.set(name,(duplicates.get(name)||0)+1);
      entries.push({name:name||'未具名',key,actual,actualBank:bank,rowNumber,flags});
    }
    const rows=[], seen=new Set();
    for (const entry of entries) {
      const {name,key,actual,actualBank,rowNumber,flags}=entry;
      const expectedRows = due.get(key) || [];
      const match = expectedRows.length===1 ? expectedRows[0] : null;
      if (duplicates.get(name)>1) flags.push('檔案重複列名');
      if (!expectedRows.length) flags.push('系統無對應應領列');
      else if (!match) flags.push('系統同名多列');
      else {
        seen.add(name);
        if (actual!=null && actual!==match.expected) flags.push(actual>match.expected?'檔案多列金額':'檔案少列金額');
        if (match.bank!==actualBank) flags.push('匯款方式不同');
      }
      if (!actualBank || actualBank==='匯款方式待確認') flags.push('匯款方式待確認');
      rows.push({name,bank:match?.bank||'',actualBank,expected:match?.expected??null,actual,rowNumber,flags});
    }
    for (const [name,items] of due) {
      if (seen.has(name)) continue;
      const zero=empty.get(name);
      for (const item of items) {
        const flag=items.length>1?'系統同名多列':zero?'缺少應領金額':'檔案漏列';
        rows.push({...item,actualBank:'',actual:null,rowNumber:null,...zero,flags:[flag]});
      }
    }
    if (!totals.expectedCount) warnings.push('系統轉帳表未列出正金額，請先核對本月結算。');
    rows.sort((a,b)=>Number(!a.flags.length)-Number(!b.flags.length));
    return {...totals,expectedTotal:totals.expectedTotal/100,actualTotal:totals.actualTotal/100,
      warnings:[...new Set(warnings)],rows};
  }

  // Bound the compressed file and the contents declared in its ZIP directory before parsing.
  function payrollFileWithinLimits(bytes, maxBytes=2*1024*1024, maxExpanded=16*1024*1024) {
    if (bytes.length<22 || bytes.length>maxBytes) return false;
    const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.length);
    const u16=i=>view.getUint16(i,true), u32=i=>view.getUint32(i,true);
    if (u32(0)!==0x04034b50) return false;
    let end=bytes.length-22;
    while(end>=0 && end>=bytes.length-65557 && u32(end)!==0x06054b50) end--;
    if (end<0 || end<bytes.length-65557 || end+22+u16(end+20)!==bytes.length) return false;
    const count=u16(end+10);
    let offset=u32(end+16), total=0;
    if (!count || count>256 || offset+u32(end+12)!==end) return false;
    for (let n=0;n<count;n++) {
      if (offset+46>end || u32(offset)!==0x02014b50 || (u16(offset+8)&1)) return false;
      total+=u32(offset+24);
      if (total>maxExpanded) return false;
      offset+=46+u16(offset+28)+u16(offset+30)+u16(offset+32);
    }
    return offset===end;
  }
  async function readPayrollFile(data,file) {
    if (!file || !/\.xlsx$/i.test(file.name) || !Number.isSafeInteger(file.size) || file.size<1 || file.size>2*1024*1024) {
      throw new Error('請選擇 2 MB 以內的 .xlsx 薪資檔。');
    }
    if (typeof root.XLSX?.read!=='function') throw new Error('Excel 元件尚未載入，請重新整理。');
    let workbook;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (bytes.length!==file.size || !payrollFileWithinLimits(bytes)) throw new Error();
      workbook=root.XLSX.read(bytes,{type:'array',sheets:[paymentSheetName],sheetRows:paymentSheetMaxRows+1,
        cellFormula:true,cellStyles:true,cellHTML:false,cellText:false,cellDates:true,sheetStubs:true,bookVBA:false});
    } catch (_) {
      throw new Error('無法讀取這份 Excel。請選擇未加密、保留原格式的薪資檔。');
    }
    return comparePayrollFile(data,workbook,file.name);
  }


  // Read-only bank receipts. No network, storage, payment action or workbook export.
  const receiptKey = value => String(value ?? '').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
  const receiptColumns = {
    name: /^(?:收款人(?:姓名|戶名|名稱)?|收款戶名|轉入戶名|入帳戶名|受款人(?:姓名|戶名|名稱)?|受款戶名|戶名|姓名|老師|匯款對象|beneficiary|payee|name)$/,
    amount: /^(?:金額|實付|實付金額|薪轉金額|轉帳金額|交易金額|匯款金額|入帳金額|付款金額|收款金額|amount)(?:\((?:元|新臺幣|新台幣|twd)\))?$/,
    status: /^(?:狀態|結果|交易狀態|處理狀態|匯款狀態|轉帳狀態|入帳狀態|付款狀態|交易結果|處理結果|轉帳結果|匯款結果|入帳結果|執行結果|status|result)$/,
    reference: /^(?:交易序號|交易編號|流水號|交易流水號|交易單號|匯款序號|轉帳序號|reference|transactionid)$/,
    month: /^(?:薪資月份|薪資年月|薪資所屬月份|所屬月份|薪資所屬年月|所屬薪資月份|所屬年月|薪資月|薪資期間|payrollmonth)$/,
    currency: /^(?:幣別|交易幣別|轉帳幣別|匯款幣別|入帳幣別|付款幣別|收款幣別|currency)$/
  };

  function receiptCents(value) {
    if (typeof value === 'string') {
      const text = value.normalize('NFKC').trim().replace(/^(?:NT\$|TWD)\s*/i,'');
      if (!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(text)) return null;
      value = Number(text.replace(/,/g,''));
    }
    if (!Number.isFinite(value)) return null;
    const cents = Math.round(value*100);
    return Number.isSafeInteger(cents) && cents/100===value ? cents : null;
  }

  function receiptCsv(bytes, maxRows=3000) {
    let source;
    try { source=new TextDecoder('utf-8',{fatal:true}).decode(bytes); }
    catch (_) {
      try { source=new TextDecoder('big5',{fatal:true}).decode(bytes); }
      catch (_) { throw new Error('無法辨識文字編碼，請另存 UTF-8 CSV。'); }
    }
    if (source.includes('\0')) throw new Error('請另存 UTF-8 CSV。');
    const table=[];
    let quoted=false, closed=false, row=[], value='';
    for (let i=0;i<=source.length;i++) {
      const ch=source[i];
      if (quoted) {
        if (ch===undefined) throw new Error('CSV 引號不完整。');
        if (ch!=='"') value+=ch;
        else if (source[i+1]==='"') {value+='"'; i++;}
        else {quoted=false;closed=true;}
      } else if (ch===',' || ch==='\r' || ch==='\n' || ch===undefined) {
        row.push(value);value='';closed=false;
        if (row.length>64 || table.length>maxRows) throw new Error(maxRows===3000 ? '每份回單最多 3,000 列、64 欄。' : '扣點明細最多 80,000 筆、64 欄。');
        if (ch!==',') {
          if (ch==='\r' && source[i+1]==='\n') i++;
          if (ch!==undefined || row.length>1 || row[0]) table.push(row);
          row=[];
        }
      } else if (ch==='"' && !value && !closed) quoted=true;
      else if (ch==='"' || closed) throw new Error('CSV 欄位格式錯誤，請檢查引號與分隔符號。');
      else value+=ch;
    }
    return table;
  }


  // Map just the explicit OB deduction fields. Do not forward extra columns,
  // the original workbook, pass purchase prices or card lifetime usage totals.
  const vvipPointHeaders = [
    ['上課日期','課程日期','上課時間','classDate','classTime'],
    ['OB學員ID','OB使用者ID','學員ID','會員ID','obUserId','userId'],
    ['姓名','學員姓名','OB名稱','name','userName'],
    ['Email','電子郵件','電子信箱','信箱'],
    ['預約編號','預約ID','OB預約編號','reservationId'],
    ['課卡面額','課卡面額點數','課卡原始點數','課卡總點數','passPoints'],
    ['課程類型','課程種類','courseType','classType'],
    ['課程名稱','課名','courseName','className'],
    ['實扣點數','實際扣點','實際扣點數','淨扣點數','deductedPoints','netPoints'],
    ['狀態','扣點狀態','status','deductionStatus']
  ];
  const vvipPointFileLimit = 12*1024*1024;
  const vvipHeaderKey = value => receiptKey(value).replace(/[\s_-]/g,'');
  function vvipPointSheet(bytes) {
    const x=root.XLSX;
    if (!x?.read || !payrollFileWithinLimits(bytes,vvipPointFileLimit,64*1024*1024))
      throw new Error('請選擇未加密的 .xlsx 或另存 UTF-8 CSV。');
    let book;
    try {
      book=x.read(bytes,{type:'array',sheets:[0],sheetRows:80002,cellStyles:true,cellFormula:true,cellHTML:false,
        cellText:false,cellDates:false,bookVBA:false});
    } catch (_) { throw new Error('無法讀取扣點明細，請另存 UTF-8 CSV。'); }
    if (book.SheetNames.length!==1 || book.Workbook?.Sheets?.some(s=>s.Hidden))
      throw new Error('請將扣點明細存成單一可見工作表。');
    const sheet=book.Sheets[book.SheetNames[0]], ref=sheet?.['!ref'];
    if (!ref) throw new Error('扣點明細沒有內容。');
    const range=x.utils.decode_range(ref);
    if (range.e.r>80000 || range.e.c>=64 || sheet['!fullref']) throw new Error('扣點明細最多 80,000 筆、64 欄，請確認工作表範圍。');
    if (sheet['!rows']?.some(r=>r?.hidden) || sheet['!cols']?.some(c=>c?.hidden) || sheet['!merges']?.length)
      throw new Error('請取消隱藏與合併儲存格，避免遺漏扣點紀錄。');
    for (const key of Object.keys(sheet)) {
      if (key.startsWith('!')) continue;
      const cell=sheet[key];
      if (cell.f || cell.F || cell.t==='e') throw new Error('扣點明細含公式或錯誤值，請先核對後另存純值。');
    }
    return {table:x.utils.sheet_to_json(sheet,{header:1,raw:true,blankrows:true,defval:'',range:0}),
      date1904:!!book.Workbook?.WBProps?.date1904};
  }
  root.vvipReadPointsFile=async function(file, year) {
    if (!/^20\d\d$/.test(String(year)) || +year<2001) throw new Error('請選擇 VVIP 會員年度。');
    if (!file || !/\.(?:csv|xlsx)$/i.test(file.name) || !Number.isSafeInteger(file.size) || file.size<1 || file.size>vvipPointFileLimit)
      throw new Error('請使用 12 MB 以內的 CSV 或 .xlsx 扣點明細。');
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length!==file.size) throw new Error('未完整讀取扣點明細，請重新選擇。');
    const {table,date1904}=/\.csv$/i.test(file.name) ? {table:receiptCsv(bytes,80001)} : vvipPointSheet(bytes);
    if (table.length<2 || table.length>80001) throw new Error('第一列為標題，請提供 1 至 80,000 列扣點明細。');
    const header=table[0].map(vvipHeaderKey);
    const sources=header.flatMap((h,i)=>/^(?:pointssource|pointsource|debitsource|扣點來源|點數來源)$/.test(h)?[i]:[]);
    if (header.some(h=>/^(?:退點|退點點數|已退點數|退還點數|refundpoints|refundedpoints|pointsrefunded)$/.test(h)) &&
        !header.some(h=>/^(?:淨扣點數|netpoints)$/.test(h)))
      throw new Error('明細另有退點欄，請先核對每筆預約，再匯入「淨扣點數」。');
    if (header.includes('課卡堂數(點數)')&&!header.some(h=>vvipPointHeaders[8].map(vvipHeaderKey).includes(h)))
      throw new Error('這份出席明細只有整張卡的使用紀錄，缺少每筆預約的實扣點數。');
    const cols=vvipPointHeaders.map(aliases=>{
      const accepted=aliases.map(vvipHeaderKey);
      const found=header.flatMap((key,i)=>accepted.includes(key)?[i]:[]);
      if (found.length!==1) throw new Error('「'+aliases[0]+'」欄位'+(found.length?'重複':'缺漏')+'，請核對扣點明細範本。');
      return found[0];
    });
    return table.slice(1).map((row,i)=>{
      if (row.slice(header.length).some(v=>String(v).trim())) throw new Error('第 '+(i+2)+' 列有未命名欄位，請檢查分隔符號。');
      const values=cols.map((col,index)=>{
        const raw=row[col];
        if (index===0 && typeof raw==='number') {
          const date=root.XLSX.SSF.parse_date_code(raw,{date1904});
          if (!date) throw new Error('第 '+(i+2)+' 列的上課日期無效。');
          return [date.y,date.m,date.d].join('-');
        }
        if ((index===1 || index===4) && typeof raw==='number' && (!Number.isSafeInteger(raw) || String(raw).length>15))
          throw new Error('第 '+(i+2)+' 列的編號可能失真，請從原始報表以文字格式匯入。');
        return String(raw??'').trim();
      });
      if (values.some(Boolean) && sources.some(j=>!/^(?:ob實扣|實扣|實扣淨額|實際扣點|淨扣點|ob實扣淨額|actual|actualdebit|netdebit|obledger)$/.test(vvipHeaderKey(row[j]))))
        throw new Error('第 '+(i+2)+' 列須使用 OB 逐筆實扣淨額，請核對點數來源。');
      if (values.every(v=>!v) && row.some(v=>String(v).trim())) throw new Error('第 '+(i+2)+' 列只有非明細欄位，請核對。');
      return values;
    });
  };
  root.vvipDownloadPointsTemplate=function() {
    const csv='\uFEFF'+vvipPointHeaders.map(aliases=>aliases[0]).join(',')+'\r\n';
    const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
    const link=node('a');
    link.href=url;link.download='VVIP年度扣點明細範本.csv';
    document.body.append(link);
    try { link.click(); } finally { link.remove(); setTimeout(()=>URL.revokeObjectURL(url),1000); }
  };

  function receiptSheet(bytes) {
    const x=root.XLSX;
    if (!x?.read || !payrollFileWithinLimits(bytes)) throw new Error('請使用未加密的 .xlsx 或 CSV 回單。');
    let book;
    try {
      book=x.read(bytes,{type:'array',sheetRows:3001,cellStyles:true,cellFormula:true,cellHTML:false,
        cellText:false,bookVBA:false,sheets:[0]});
    } catch (_) {throw new Error('無法讀取回單，請另存為 CSV。');}
    if (book.SheetNames.length!==1 || book.Workbook?.Sheets?.some(sheet=>sheet.Hidden))
      throw new Error('請將回單明細單獨存成一張可見的工作表。');
    const sheet=book.Sheets[book.SheetNames[0]];
    const ref=sheet?.['!fullref']||sheet?.['!ref'];
    if (!ref) throw new Error('回單工作表沒有內容。');
    const range=x.utils.decode_range(ref);
    if (range.e.r>=3000 || range.e.c>=64 || sheet['!fullref'] || sheet['!rows']?.some(r=>r?.hidden) ||
        sheet['!cols']?.some(c=>c?.hidden)) throw new Error('請取消隱藏欄列，回單最多 3,000 列、64 欄。');
    for (const key of Object.keys(sheet)) {
      if (key.startsWith('!')) continue;
      const cell=sheet[key];
      if (cell.f || cell.F || cell.t==='e') throw new Error('回單含公式或錯誤值，請另存純值版。');
    }
    return x.utils.sheet_to_json(sheet,{header:1,raw:true,blankrows:true,defval:'',range:0});
  }

  function receiptWarning(value) {
    const note=receiptKey(value).replace(/\s+/g,'');
    if (/^(?:無|否|未|沒有|並無)(?:退匯|退件|沖正|沖銷|撤銷|退款|退回|退還|取消|失敗|拒絕)(?:紀錄|情形)?[。.]?$/.test(note)) return false;
    return /退匯|退回|退件|退還|沖正|沖銷|撤銷|未入帳|失敗|退款|取消|未成功|拒絕|未執行|處理中|待確認|待處理|returned|reversal|reversed|failed|cancel(?:l)?ed|rejected|pending|unsuccessful/.test(note);
  }

  function parseBankReceipt(table, month, fileIndex) {
    const headerIndex=table.findIndex(row=>row.some(v=>receiptKey(v)!==''));
    if (headerIndex<0 || table.length>3000) throw new Error('請提供含標題與明細的回單，最多 3,000 列。');
    const header=table[headerIndex], cols={};
    header.forEach((value,col)=>{
      const key=receiptKey(value).replace(/\s+/g,'');
      for (const [name,pattern] of Object.entries(receiptColumns)) {
        if (!pattern.test(key)) continue;
        if (name in cols) throw new Error('欄位重複，請只保留一組收款人、金額、交易狀態及交易序號。');
        cols[name]=col;
      }
    });
    if (!['name','amount','status'].every(name=>name in cols))
      throw new Error('第一列須有收款人、金額和交易狀態。請選銀行執行結果，勿使用付款名單。');
    const reversals=header.map((v,i)=>/退匯|退件|沖正|沖銷|退款|撤銷|退回|退還|取消|reversal|returned/.test(receiptKey(v))?i:-1).filter(i=>i>=0);
    const notes=header.map((v,i)=>/備註|附言|說明|失敗原因|原因代碼|remark|notes?|description/.test(receiptKey(v))?i:-1).filter(i=>i>=0);
    const receipts=[];
    for (let i=headerIndex+1;i<table.length;i++) {
      const row=table[i];
      if (row.every(value=>!receiptKey(value))) continue;
      const line='第 '+fileIndex+' 份第 '+(i+1)+' 列';
      if (row.length!==header.length) throw new Error(line+' 欄數不符，金額若有千分位請加雙引號。');
      const field=k=>receiptKey(row[cols[k]]);
      const period=field('month');
      if ('month' in cols) {
        const m=/^(20\d{2})[-/.年]?(0?[1-9]|1[0-2])月?$/.exec(period);
        if (!m || m[1]+'-'+m[2].padStart(2,'0')!==month)
          throw new Error(line+' 薪資月份缺漏或與 '+month+' 不一致，請核對。');
      }
      if ('currency' in cols && !/^(?:twd|ntd|新台幣|新臺幣|台幣|臺幣)$/.test(field('currency')))
        throw new Error(line+' 幣別不明或非新臺幣。');
      const name=String(row[cols.name]??'').trim(), amount=receiptCents(row[cols.amount]), status=field('status');
      if (name.length>100 || amount===null || !amount || /^(合計|總計|小計)$/.test(name))
        throw new Error(line+' 請檢查收款人和金額，移除小計或空白金額。');
      let kind='unknown';
      if (/^(?:成功|交易成功|轉帳成功|匯款成功|付款成功|入帳成功|已入帳|匯款完成|轉帳完成|success|paid|completed)$/.test(status)) kind='success';
      else if (/退匯|退回|退件|沖正|沖銷|撤銷|退還|退款|reversed|returned/.test(status)) kind='returned';
      else if (/失敗|已取消|未成功|拒絕|未執行|failed|cancelled|rejected/.test(status)) kind='failed';
      const reversalNotes=reversals.map(i=>receiptKey(row[i])).filter(v=>v && !/^(?:0(?:\.0+)?|否|無|(?:未|無|沒有)(?:退匯|沖正|退件|沖銷|退款|退還|取消|撤銷)|n|no|false|-)$/.test(v));
      if (reversalNotes.some(v=>/^(?:退匯|退件|沖正|沖銷|退款|已退匯|是|y|yes|true|returned|reversed)$/.test(v))) kind='returned';
      else if (kind!=='returned' && (reversalNotes.length || notes.some(i=>receiptWarning(row[i])))) kind='unknown';
      if (amount<0 && kind!=='returned') throw new Error(line+' 負數金額須明確標示退匯。');
      const reference=field('reference');
      if (reference.length>100) throw new Error(line+' 交易序號過長。');
      receipts.push({line,name,amount:Math.abs(amount),kind,reference});
    }
    if (!receipts.length) throw new Error('回單沒有明細。');
    return receipts;
  }

  async function readBankReceipts(files,month) {
    if (!files.length || files.length>8 || files.reduce((n,f)=>n+f.size,0)>4*1024*1024)
      throw new Error('每次請選 1 至 8 份回單，合計不超過 4 MB。');
    const receipts=[], seen=[];
    for (const [i,file] of files.entries()) {
      if (!/\.(?:csv|xlsx)$/i.test(file.name) || !Number.isSafeInteger(file.size) || file.size<1 || file.size>2*1024*1024)
        throw new Error('每份請使用 2 MB 以內的 CSV 或 .xlsx。');
      const bytes=new Uint8Array(await file.arrayBuffer());
      if (bytes.length!==file.size) throw new Error('回單未完整讀取，請重選。');
      if (seen.some(other=>other.length===bytes.length && bytes.every((b,j)=>b===other[j])))
        throw new Error('選到相同回單，請只保留一份再比對。');
      seen.push(bytes);
      const table=/\.csv$/i.test(file.name)?receiptCsv(bytes):receiptSheet(bytes);
      receipts.push(...parseBankReceipt(table,month,i+1));
      if (receipts.length>3000) throw new Error('每次合計最多 3,000 筆明細。');
    }
    // Reused references can also represent reversals. Never silently net or double count them.
    const counts=new Map();
    for (const r of receipts) if (r.reference) counts.set(r.reference,(counts.get(r.reference)||0)+1);
    return receipts.map(({reference,...r})=>({...r,repeated:(counts.get(reference)||0)>1}));
  }

  function compareBankReceipts(data,receipts,assignments=new Map()) {
    const audit=data?.payrollAudit;
    if (!/^20\d{2}-(?:0[1-9]|1[0-2])$/.test(data?.month) || !data.version || audit?.version!==data.version ||
        audit.month!==data.month || !Array.isArray(audit.rows) || !audit.rows.length || !receipts.length)
      throw new Error('薪資資料已變動或沒有明細，請重新查詢。');
    const names=new Map(), people=audit.rows.map((row,i)=>{
      for (const alias of [row.name,row.payee]) {
        const key=receiptKey(alias);
        if (!key) continue;
        if (!names.has(key)) names.set(key,new Set());
        names.get(key).add(i);
      }
      return {name:row.name || '姓名待查', due:receiptCents(row.expected), row, entries:[]};
    });
    const unmatched=[];
    for (const entry of receipts) {
      const matches=names.get(receiptKey(entry.name));
      const manual=assignments.get(entry.line);
      const index=manual ?? (matches?.size===1 ? matches.values().next().value : undefined);
      if (index!==undefined && people[index]) people[index].entries.push({...entry,manual:manual!==undefined});
      else unmatched.push({...entry,reason:matches?.size?'同名待確認':'查無唯一對象'});
    }
    let dueTotal=0,matchedTotal=0,aligned=0;
    function add(a,b) {
      if (!Number.isSafeInteger(a+b)) throw new Error('金額超出可核對的範圍。');
      return a+b;
    }
    const rows=[];
    for (const person of people) {
      const {due,row,entries}=person;
      if (due===0 && !entries.length && row.level!=='check') continue;
      if (due>0) dueTotal=add(dueTotal,due);
      const flags=[];
      if (due===null || due<0) flags.push('應付待查');
      if (row.level==='check' || (due>0 && row.finalized!==true)) flags.push('薪資待核對');
      if (entries.some(e=>e.manual)) flags.push('手動對應');
      const hasReturn=entries.some(e=>e.kind==='returned');
      const hasFailure=entries.some(e=>e.kind==='failed');
      if (hasReturn) flags.push('退匯／沖正');
      if (hasFailure) flags.push('失敗／取消');
      if (entries.some(e=>e.kind==='unknown')) flags.push('狀態未明');
      if (entries.some(e=>e.repeated)) flags.push('序號重複，暫不計入');
      const success=entries.filter(e=>e.kind==='success' && !e.repeated);
      const paid=success.reduce((sum,e)=>add(sum,e.amount),0);
      if (success.length>1) flags.push(new Set(success.map(e=>e.amount)).size!==success.length?'疑似重複／分筆':'分筆核對');
      if ((hasReturn||hasFailure) && success.length) flags.push('可能補付');
      const uncertain=hasReturn || entries.some(e=>e.repeated || e.kind==='unknown');
      const diff=due!==null && due>=0 && !uncertain ? paid-due : null;
      if (diff!==null && diff<0) flags.push(paid?'少付':'未見成功回單');
      if (diff!==null && diff>0) flags.push('多付');
      if (!flags.length) aligned++;
      matchedTotal=add(matchedTotal,paid);
      rows.push({name:person.name,due,paid,diff,flags,entries});
    }
    // A shortfall is actionable only after an explicit human check. No bank
    // instruction or assignment is generated, even for unambiguous differences.
    for (const row of rows) {
      const repeated=row.entries.some(e=>e.repeated)||row.flags.includes('疑似重複／分筆');
      const unclear=row.entries.some(e=>e.kind!=='success');
      const valid=row.flags.every(v=>['少付','分筆核對'].includes(v));
      const candidate=!unmatched.length && !data.paymentCheck?.errors?.length && !data.paymentCheck?.pendingBank?.length &&
        !data.metrics?.errors && !data.sourceReview?.errors?.length && !data.sourceReview?.ruleErrors?.length &&
        valid && !repeated && !unclear && row.paid>0 && row.diff!==null && row.diff<0;
      row.review=repeated?'重複待查':unclear?'交易待查':candidate?'差額待確認':row.flags.length?'其他待查':'相符';
      row.shortfall=candidate ? -row.diff : null;
    }
    return {rows,unmatched,dueTotal,matchedTotal,aligned};
  }

  // This calculator edits no rules. The server maps lines to the exact rule it
  // used, and supplies the same bonus scale as the live calculation.
  function previewPayrollRate(data,rowNumber,value) {
    const review=data?.sourceReview;
    if (!review || !data.version || review.version!==data.version || review.month!==data.month ||
        data.ruleCatalogue?.month!==data.month || review.errors?.length || data.metrics?.errors ||
        !Array.isArray(review.rateLines) || !Array.isArray(review.brackets) || !review.brackets.length ||
        !Array.isArray(data.summaries) || !Array.isArray(data.lines)) throw Error('請先核對薪資來源，再重新查詢。');
    const rate=Number(value);
    if (!/^\d+$/.test(String(value).trim()) || !Number.isSafeInteger(rate) || rate<0)
      throw Error('請填非負整數金額，不計薪請明填 0。');
    const selected=data.ruleCatalogue.rules.find(r=>r.rowNumber===rowNumber && r.appliesThisMonth);
    if (!selected || selected.amountIssue || !Number.isFinite(selected.amount)) throw Error('請重新選取本月有效費率。');
    const byTeacher=new Map(), included=new Set();
    for(const [i,row,minutes] of review.rateLines) {
      if (row!==rowNumber) continue;
      const line=data.lines[i];
      if (!line || line.month!==data.month || line.version!==data.version || included.has(i) ||
          !Number.isInteger(minutes) || minutes<1 || minutes>1440 || line.amount!==Math.round(selected.amount*(minutes/60)))
        throw Error('課次或計費版本不一致，請重新核對。');
      included.add(i);
      const item=byTeacher.get(line.teacherName) || {name:line.teacherName,lessons:0,change:0};
      item.lessons++;
      item.change+=Math.round(rate*(minutes/60))-line.amount;
      byTeacher.set(item.name,item);
    }
    if (!included.size) throw Error('本月沒有可套用這筆費率的授課明細。');
    let total=0, change=0;
    const seen=new Set();
    for(const current of data.summaries) {
      if (current.version!==data.version || current.month!==data.month || !Number.isFinite(current.totalSalary) ||
          !current.teacherName || seen.has(current.teacherName)) throw Error('本月結算資料不完整或重複。');
      seen.add(current.teacherName);
      total+=current.totalSalary;
      const item=byTeacher.get(current.teacherName);
      if (!item) continue;
      const subtotal=current.subtotal+item.change;
      const bracket=review.brackets.filter(([min])=>subtotal>=min).pop();
      const baseline=review.brackets.filter(([min])=>current.subtotal>=min).pop();
      if (!Number.isSafeInteger(subtotal) || !bracket || !baseline ||
          Math.round(current.subtotal*baseline[1])!==current.bonusAmount) throw Error('鐘點費或獎金不是目前版本，請先核對。');
      item.bonus=Math.round(subtotal*bracket[1])-current.bonusAmount;
      item.before=current.totalSalary;item.after=item.before+item.change+item.bonus;
      item.percent=Math.round(bracket[1]*100);item.prevPercent=Math.round(baseline[1]*100);
      change+=item.change+item.bonus;
    }
    if ([...byTeacher.keys()].some(name=>!seen.has(name)) || !Number.isSafeInteger(total+change))
      throw Error('結算名單不完整或金額超出可試算範圍。');
    return {total,after:total+change,change,lessons:included.size,teachers:[...byTeacher.values()]};
  }

  // This review is attached only to the currently displayed administrator snapshot.
  // Local workbook data never leaves this view and cannot mutate the settlement.
  function mountPayrollAudit(container,data,options={}) {
    if(!container) return;
    const audit=data?.payrollAudit;
    const host=node('details',null,'pay-review');
    container.replaceChildren();
    if(!audit||!audit.version||audit.version!==data.version||audit.month!==data.month||!Array.isArray(audit.rows)) return;
    const fresh=()=>host.isConnected && options.isCurrent?.()===true;
    const amount=value=>typeof value==='number'&&Number.isFinite(value)
      ?value.toLocaleString('zh-TW',{maximumFractionDigits:4}):'—';
    const normalized=value=>String(value||'').normalize('NFKC').replace(/\s+/g,'').toLowerCase();
    const rows=audit.rows;
    const flags=r=>Array.isArray(r.flags)?r.flags:[];
    const count=(items,fn)=>items.filter(fn).length;
    const attention=r=>r.level==='check';
    const previousOnly=r=>flags(r).includes('上月應領，本月未列');
    const differs=r=>flags(r).some(t=>t!=='匯款方式待確認');
    const waiting=r=>r.expected>0&&!r.finalized;
    const added=r=>flags(r).includes('本月新增應領');
    const monthLabel=String(audit.month).replace('-',' / ');
    const nCheck=count(rows,attention);
    const unavailable=!rows.length && !!audit.warnings?.length;
    function button(label,action,css='') {
      const b=node('button',label,css);
      b.type='button';
      b.addEventListener('click',()=>{if(fresh()) action();});
      return b;
    }
    function message(text,kind='') { return node('p',text,'pr-message '+kind); }
    function badge(text,kind) {return node('span',text,'pr-tag pr-'+kind);}
    const title=node('summary',null,'pr-head');
    title.append(node('strong','發薪前逐人核對'),badge(unavailable?'請先檢查提示':nCheck+' 筆要核對',unavailable||nCheck?'check':'neutral'),
      node('span',monthLabel,'pr-month'));
    host.append(title);
    container.append(host);
    if(!fresh()) {container.replaceChildren();return;}
    if(!options.visible) {
      host.append(message('金額已遮住。按上方「顯示金額」，即可逐人比對本月、上月及給雪莉的 Excel。'));
      return;
    }
    if(unavailable) {
      host.open=true;
      showWarnings(host,audit.warnings);
      return;
    }
    host.open=nCheck>0;
    function metrics(items) {
      const g=node('div',null,'pr-metrics');
      for(const [label,value,hot] of items) {
        const tile=node('div',null,hot?'pr-emphasis':'');
        tile.append(node('span',label),node('strong',value));
        g.append(tile);
      }
      return g;
    }
    const body=node('div',null,'pr-body');
    const nav=node('div',null,'pr-nav');
    const overview=node('div'), workbook=node('div');
    const optionsJump=options.jump;
    let bankByName=new Map();
    const source=data.sourceReview;
    const hasSource=source && source.month===data.month && source.version===data.version;
    const tracePane=node('div'),ratePane=node('div');
    const panels=[overview,workbook],labels=['系統名單','比對 Excel'];
    if (hasSource) {
      panels.push(tracePane,ratePane);labels.push('逐堂追溯','時薪試算');
      if (source.warnings.length) title.append(badge('來源提示 '+source.warnings.length+' 項','notice'));
    }
    const tabs=labels.map((label,i)=>button(label,()=>activate(i)));
    function activate(index) {
      tabs.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===index)));
      panels.forEach((panel,i)=>{panel.hidden=index!==i;});
      if (hasSource && index===2) drawTrace();
      if (hasSource && index===3 && !ratePane.childElementCount) setupRates();
      host.open=true;
    }
    nav.append(...tabs);
    body.append(nav,...panels);
    host.append(body);
    activate(0);

    function setupRates() {
      ratePane.append(message('以 '+data.month+' 的月結試算每位老師的鐘點與獎金差額。固定加扣、單月扣款和人工調整保持原值，不儲存、不影響付款。'));
      showWarnings(ratePane,[...source.errors,...source.warnings]);
      if (source.errors.length || data.metrics?.errors) {
        ratePane.append(message('來源不完整，請先修正設定並重新試算。','pr-important'));return;
      }
      const active=new Set(source.rateLines.map(item=>item[1]));
      const rules=data.ruleCatalogue?.rules?.filter(r=>active.has(r.rowNumber) && r.appliesThisMonth)||[];
      if (!rules.length) {ratePane.append(message('本月沒有可套用目前費率的授課明細。'));return;}
      const select=node('select'), price=node('input'), cards=node('div');
      price.type='text';price.inputMode='numeric';price.autocomplete='off';
      cards.setAttribute('aria-live','polite');
      rules.forEach(rule=>{
        const opt=node('option',rule.teacherName+' · '+(rule.courseKeyword || '一般課')+' · '+rule.billingType+
          (rule.billingType==='人數階梯'?' '+rule.threshold+' 人':'')+' · '+amount(rule.amount)+' 元（第 '+rule.rowNumber+' 列）');
        opt.value=String(rule.rowNumber);select.append(opt);
      });
      const controls=node('div',null,'pr-rate-picker');
      controls.append(field('本月適用的費率',select),field('試算金額（元）',price),button('還原',resetPrice));
      ratePane.append(controls,cards);
      function resetPrice() {
        price.value=String(rules.find(r=>r.rowNumber===Number(select.value)).amount);
        update();
      }
      function update() {
        cards.replaceChildren();
        if (!fresh()) return;
        try {
          const result=previewPayrollRate(data,Number(select.value),price.value);
          cards.append(metrics([['套用堂數',result.lessons+' 堂'],['原月結總額',amount(result.total)],
            ['試算總額',amount(result.after)],['全月差額',delta(result.change)]]));
          for (const t of result.teachers) {
            const detail=node('div',null,'pr-banks');
            detail.append(node('strong',t.name+' · '+t.lessons+' 堂 · '+amount(t.before)+' → '+amount(t.after)+' 元'),
              message('鐘點 '+delta(t.change)+' 元 · 獎金 '+delta(t.bonus)+' 元（'+t.prevPercent+'% → '+t.percent+'%）'));
            cards.append(detail);
          }
        } catch (e) {cards.append(message(e.message,'pr-important'));}
      }
      select.addEventListener('change',resetPrice);price.addEventListener('input',update);resetPrice();
    }

    const payByName=new Map(rows.map(row=>[row.name,row]));
    const records=hasSource?source.records.map(r=>{
      const line=(data.lines||[])[r.index]||{};
      const salary=payByName.get(r.teacherName);
      const issue=r.issue || (r.origin==='不計薪' ? '' :
        !salary?.summaryRow?'缺少唯一結算':salary.expected>0 && !salary.rowNumber?'應領未列轉帳表':
        salary.level==='check'?'月結待核對':'');
      return {...r,line,salary,issue};
    }).sort((a,b)=>Number(!!b.issue)-Number(!!a.issue)||String(a.line.date||a.date).localeCompare(String(b.line.date||b.date))):[];
    let traceMode='全部',traceText='',offset=0;
    function drawTrace() {
      tracePane.replaceChildren();
      if (!fresh()) return;
      tracePane.append(message('從同一版本的授課快照和已領代課逐堂回查。代課登記不等於出席，未對應時請先核對是否停課。回單以本次裝置匯入為準。'));
      showWarnings(tracePane,[...source.errors,...source.warnings]);
      const options=node('div',null,'pr-controls'), result=node('div');
      for (const k of ['全部','待核對','代課']) {
        const b=button(k,()=>{traceMode=k;offset=0;drawTrace();});b.setAttribute('aria-pressed',String(k===traceMode));options.append(b);
      }
      const query=node('input');query.type='search';query.value=traceText;
      query.placeholder='老師、日期、課名或場次';query.setAttribute('aria-label',query.placeholder);
      options.append(query);tracePane.append(options,result);
      query.addEventListener('input',()=>{traceText=query.value;offset=0;display();});
      function display() {
        if (!fresh()) return;
        result.replaceChildren();
        const found=records.filter(r=>(traceMode==='全部'||(traceMode==='代課'?r.origin==='代課':r.issue)) &&
          normalized([r.teacherName,r.line.date||r.date,r.line.courseName||r.courseName,r.calendarId].join(' ')).includes(normalized(traceText)));
        result.append(message('共 '+found.length+' 筆'+(found.length?' · 顯示 '+(offset+1)+'–'+Math.min(offset+20,found.length):'')));
        for (const r of found.slice(offset,offset+20)) {
          const {line,salary}=r, box=node('details',null,'pr-banks');
          const title=node('summary',(line.date||r.date||'')+' '+(line.time||r.time||'')+' · '+(line.courseName||r.courseName||'')+' · '+r.teacherName+' ');
          title.append(badge(r.origin,r.issue?'check':'neutral'));box.append(title);
          if (r.issue) title.append(badge(r.issue,'check'));
          box.append(message('場次 '+(r.calendarId||'未連結')+' · '+(line.lineId ?
            '鐘點費 '+amount(line.amount+line.manualAdjustment)+' 元 · '+line.billingType+' '+line.ruleDetail:'沒有對應的薪資明細')));
          if (salary) {
            const bank=bankByName.get(r.teacherName);
            box.append(message('月結 '+(salary.summaryRow?'第 '+salary.summaryRow+' 列':'未對應')+' · 應領 '+amount(salary.expected)+
              ' 元 · '+(salary.status||'待查')+' · '+(salary.rowNumber?'給雪莉的格式第 '+salary.rowNumber+' 列 · '+(salary.bank||'銀行待確認')+' '+amount(salary.listed)+' 元':'未列轉帳表')));
            box.append(message(bank?'本機成功回單合計 '+amount(bank.paid/100)+' 元 · '+(bank.flags.join('、')||'相符'):
              '尚無對應回單。可在下方「匯款後對帳」匯入。'));
            if (optionsJump && salary.summaryRow) box.append(button('查看 '+r.teacherName+' 的月結',()=>optionsJump(r.teacherName),'pr-link'));
          }
          result.append(box);
        }
        const pager=node('div',null,'pr-controls');
        if (offset>0) pager.append(button('上一頁',()=>{offset-=20;display();}));
        if (offset+20<found.length) pager.append(button('下一頁',()=>{offset+=20;display();}));
        result.append(pager);
      }
      display();
    }

    function showWarnings(parent,warnings) {
      const list=[...new Set((warnings||[]).filter(Boolean))];
      if(!list.length) return;
      const ul=node('ul',null,'pr-warnings');
      list.forEach(text=>ul.append(node('li',text)));
      parent.append(ul);
    }
    function stacked(a,b,css='') {
      const part=node('div',null,'pr-stack '+css);
      part.append(node('strong',a));
      if(b) part.append(node('span',b));
      return part;
    }
    function renderList(parent,items,file=false) {
      const controls=node('div',null,'pr-controls');
      const search=node('input');
      search.type='search';search.autocomplete='off';search.placeholder='搜尋老師或銀行';
      search.setAttribute('aria-label',search.placeholder);
      const exceptions=file?differs:attention;
      const filters=file?[['檔案差異',exceptions],['全部',()=>true]]:
        [['要核對',attention],['上月有領，本月未列',previousOnly],['未結案',waiting],
          ['本月新增',added],['全部',()=>true]];
      const result=node('div',null,'pr-list');
      const info=node('p',null,'pr-foot');
      info.setAttribute('role','status');
      let selected=items.some(exceptions)?0:filters.length-1;
      const buttons=filters.map(([label,target],i)=>{
        const n=count(items,target);
        const b=button(label+' '+n,()=>{selected=i;update();});
        b.disabled=!n;
        return b;
      });
      function update() {
        buttons.forEach((b,i)=>b.setAttribute('aria-pressed',String(selected===i)));
        const needle=normalized(search.value);
        const chosen=items.filter(filters[selected][1]).filter(row=>!needle||
          [row.name,row.payee,row.bank,row.actualBank].some(v=>normalized(v).includes(needle)));
        result.replaceChildren();
        info.textContent='顯示 '+chosen.length+' / '+items.length+' 筆。'+(file?'列號對應所選 Excel 的「給雪莉的格式」。':'列號對應本月系統產生的「給雪莉的格式」。');
        if(!chosen.length) {result.append(message('沒有符合的資料。'));return;}
        const table=node('table');
        table.setAttribute('aria-label',file?'給雪莉的格式檔案比對':'本月逐人核對');
        const thead=node('thead'), head=node('tr');
        const labels=file?['老師與檔案列號','系統應列','Excel 金額','差額','匯款方式','比對結果']:
          ['老師與明細','上月應領','本月應領','轉帳表','確認狀態','核對事項'];
        labels.forEach(label=>{const th=node('th',label);th.scope='col';head.append(th);});
        thead.append(head);
        const tbody=node('tbody');
        for(const r of chosen) {
          const tr=node('tr'), tag=flags(r);
          if(exceptions(r)) tr.className='pr-needs';
          function cell(value,css='') {
            const td=node('td',null,css);
            td.setAttribute('data-title',labels[tr.children.length]);
            if(value?.nodeType) td.append(value);
            else td.textContent=String(value??'—');
            tr.append(td);
          }
          const location=r.rowNumber?'第 '+r.rowNumber+' 列':'';
          const label=stacked(r.name||'未具名',file?location:
            [r.courseCount!=null?r.courseCount+' 堂':'',r.payee&&r.payee!==r.name?'表列 '+r.payee:''].filter(Boolean).join(' · '));
          if(!file && options.jump && (data.summaries||[]).filter(s=>s.teacherName===r.name).length===1) {
            label.firstChild.replaceWith(button(r.name,()=>options.jump(r.name),'pr-link'));
          }
          cell(label,'pr-name');
          if(file) {
            cell(amount(r.expected),'pr-number');
            cell(amount(r.actual),'pr-number');
            const diff=Number.isFinite(r.expected)&&Number.isFinite(r.actual)?Math.round((r.actual-r.expected)*10000)/10000:null;
            cell(diff==null?'—':(diff>0?'+':'')+amount(diff),'pr-number'+(diff?' pr-different':''));
            cell(stacked(r.actualBank||'—',r.bank&&r.bank!==r.actualBank?'系統 '+r.bank:''));
          } else {
            cell(amount(r.previous),'pr-number');
            cell(amount(r.expected),'pr-number pr-due');
            cell(stacked(amount(r.listed),[r.bank,location].filter(Boolean).join(' · ')),'pr-number');
            cell(r.status||(r.expected==null?'未列結算':'—'));
          }
          const tags=node('div',null,'pr-badges');
          if(!tag.length) tags.append(badge(file?'欄位相符':'無差異','ok'));
          else for(const t of tag) tags.append(badge(t,exceptions(r)?'check':'notice'));
          cell(tags,'pr-reason');
          tbody.append(tr);
        }
        table.append(thead,tbody);
        result.append(table);
      }
      search.addEventListener('input',update);
      controls.append(...buttons,search);
      parent.append(controls,result,info);
      update();
    }
    const payment=data.paymentCheck||{};
    const issues=[...(audit.warnings||[]),...(payment.errors||[])];
    overview.append(metrics([
      ['本月應領人數',amount(payment.expectedCount)+' 位'],
      ['應領合計（元）',amount(payment.total)],
      ['上月有領，本月未列',count(rows,previousOnly)+' 位',count(rows,previousOnly)>0],
      ['尚未結案',count(rows,waiting)+' 位']
    ]));
    if(!audit.previousAvailable&&!issues.some(v=>/上月/.test(v))) issues.push('上月資料不完整，本次不判定新增或上月有領、本月未列。');
    showWarnings(overview,issues);
    overview.append(message('點老師姓名可查本月明細。空白資料以「—」表示，明確零元顯示 0。此處核對名單，不代表已匯款。'));
    renderList(overview,rows);
    const banks=new Map();
    for(const row of rows) {
      if(!(row.expected>0)) continue;
      const name=row.bank||'匯款方式待確認',group=banks.get(name)||{count:0,expected:0};
      group.count++;group.expected+=row.expected;
      banks.set(name,group);
    }
    if(banks.size) {
      const totals=node('details',null,'pr-banks');
      totals.append(node('summary','各匯款方式應領小計'));
      totals.append(metrics([...banks].map(([name,g])=>[name+' · '+g.count+' 位',amount(g.expected)+' 元'])));
      totals.append(message('只加總可辨識的正數應領金額，重複或缺資料的項目請另核對。'));
      overview.append(totals);
    }
    const chooser=node('input');
    chooser.type='file';chooser.accept='.xlsx';
    chooser.setAttribute('aria-label','選擇給雪莉的薪資 Excel');
    const pick=node('div',null,'pr-file');
    pick.append(node('strong','核對準備交給雪莉的 Excel'),message('請選本月從系統匯出的 .xlsx。只讀取「給雪莉的格式」分頁，不上傳檔案。切換月份、隱藏金額或重新查詢會清除比對結果。'),chooser);
    const output=node('div',null,'pr-output');
    const state=node('p',null,'pr-message');
    state.setAttribute('role','status');
    let serial=0;
    function reset() {
      serial++; chooser.value=''; output.replaceChildren(); state.textContent=''; clear.hidden=true;
    }
    const clear=button('清除這次比對',reset);
    clear.hidden=true;
    pick.append(clear);
    workbook.append(pick,state,output);
    chooser.addEventListener('change',async()=>{
      const file=chooser.files?.[0];
      reset();
      if(!file||!fresh()) return;
      const request=serial;
      const valid=()=>request===serial&&fresh();
      activate(1);
      state.textContent='正在本機比對…';
      clear.hidden=false;
      try {
        const checked=await readPayrollFile(data,file);
        if(!valid()) return;
        const n=count(checked.rows,differs);
        const problems=[...issues,...checked.warnings];
        const pending=count(checked.rows,r=>flags(r).includes('匯款方式待確認'));
        if(pending) problems.push(pending+' 筆匯款方式待確認。若兩邊都未指定，這一項不計入檔案差異。');
        if(nCheck||count(rows,waiting)) problems.push('系統名單還有待核對或未結案項目。檔案與系統相符也不代表已完成付款。');
        state.textContent=n?'檔案有 '+n+' 筆差異，請逐人核對。':
          problems.length?'逐人比對未見金額差異，仍有事項待核對。':'逐人比對未見差異。';
        output.append(metrics([
          ['系統轉帳表（元）',amount(checked.expectedTotal)],['Excel 正金額（元）',amount(checked.actualTotal)],
          ['Excel 正金額筆數',checked.actualCount+' 列'],['檔案差異',n+' 筆',n>0]
        ]));
        if(n && checked.expectedTotal===checked.actualTotal) output.append(message('總額相同，個別資料仍有差異。','pr-important'));
        showWarnings(output,problems);
        renderList(output,checked.rows,true);
      } catch(error) {
        if(!valid()) return;
        output.replaceChildren();
        state.textContent=error?.message||'無法比對這份 Excel，請重新選擇。';
      }
    });

    const bank=node('details',null,'pay-review pr-receipts');
    const heading=node('summary',null,'pr-head');
    heading.append(node('strong','匯款後對帳'),badge('僅本機','neutral'),node('span',monthLabel,'pr-month'));
    const panel=node('div',null,'pr-body');
    bank.append(heading,panel);
    container.append(bank);
    let reviewNumber=0;
    function traceReceipts(rows=[]) {
      bankByName=new Map(rows.map(r=>[r.name,r]));
      if (hasSource && !tracePane.hidden) drawTrace();
    }
    bank.addEventListener('toggle',resetReceipts);
    function resetReceipts() {
      let token=++reviewNumber;
      traceReceipts();
      panel.replaceChildren();
      if (!fresh() || !bank.open) return;
      const picker=node('input');
      picker.type='file';picker.multiple=true;picker.accept='.csv,.xlsx';
      picker.setAttribute('aria-label','選擇銀行回單');
      const status=node('p',null,'pr-message');
      status.setAttribute('role','status');
      const output=node('div',null,'pr-receipt-output');
      const filesBar=node('div',null,'pr-file');
      const confirmMonth=button('確認為 '+data.month+' 薪資並比對',run);
      confirmMonth.disabled=true;
      const append=document.createElement('input');
      append.type='checkbox';
      const appendLabel=node('label');
      appendLabel.append(append,document.createTextNode(' 接續上次，加入補付回單'));
      appendLabel.hidden=true;
      filesBar.append(appendLabel,picker,confirmMonth,button('清除回單',resetReceipts));
      panel.append(message('匯款後選取銀行結果檔。追加回單前先勾「接續上次」，否則重新選檔會取代整批。收起或遮住金額即清除，不上傳、不改薪資、不會轉帳。'),
        message('CSV 或單一工作表 XLSX，第一列要有「收款人、金額、交易狀態」。可加交易序號、薪資月份和幣別。請只留明細，不含小計。'),
        filesBar,status,output);
      let entries=[], assigned=new Map(), showAll=false, loaded=[], addBatch=false;
      const confirmed=new Set();
      const active=()=>fresh() && bank.isConnected && bank.open && panel.contains(picker) && reviewNumber===token;
      picker.addEventListener('change',()=>{
        if (!active()) return;
        token=++reviewNumber;
        if (!picker.files.length) {confirmMonth.disabled=true;return;}
        addBatch=append.checked && loaded.length>0;
        append.disabled=true;
        traceReceipts();entries=[];assigned.clear();confirmed.clear();output.replaceChildren();showAll=false;
        confirmMonth.disabled=false;
        status.textContent=(addBatch?'接續 '+loaded.length+' 份，再加入 ':'重新選取 ')+picker.files.length+' 份。請依薪資所屬月份確認，匯款日可以在次月。';
      });
      async function run() {
        if (!active() || !picker.files.length) return;
        const sequence=token;
        confirmMonth.disabled=true;
        status.textContent='正在這台裝置比對回單…';
        try {
          const selections=(addBatch?loaded:[]).concat(Array.from(picker.files));
          const incoming=await readBankReceipts(selections,data.month);
          if (!active() || sequence!==reviewNumber) return;
          entries=incoming;
          loaded=selections;
          append.checked=false;append.disabled=false;appendLabel.hidden=false;
          picker.value='';
          render();
        } catch (error) {
          if (!active() || sequence!==reviewNumber) return;
          output.replaceChildren();entries=[];picker.value='';
          append.disabled=false;append.checked=addBatch;
          if (!addBatch) {loaded=[];appendLabel.hidden=true;}
          status.textContent=(error.message || '無法比對回單，請檢查格式。')+
            (addBatch?' 原有 '+loaded.length+' 份仍保留。請重選補充回單或清除全部。':'');
        }
      }
      const currency=c=>c===null?'待核對':amount(c/100);
      function render() {
        if (!active()) return;
        const report=compareBankReceipts(data,entries,assigned);
        traceReceipts(report.rows);
        const pending=report.rows.length-report.aligned;
        output.replaceChildren();
        status.textContent=loaded.length+' 份，共 '+entries.length+' 筆回單 · '+pending+' 列薪資待核對 · '+report.unmatched.length+' 筆未對應';
        output.append(metrics([['應付合計',currency(report.dueTotal)],['已對應成功金額',currency(report.matchedTotal)],
          ['相符',report.aligned+' 列'],['待核對',pending+' 列',pending>0]]));
        output.append(message('成功金額只加總已對應且未重複序號的成功紀錄，未扣退匯。差額為成功金額減應付。遇退匯、重複序號或結果不明時，請核對銀行明細後再決定是否補付。'));
        if (audit.warnings?.length || data.paymentCheck?.errors?.length)
          output.append(message('薪資來源或付款名單有提示，請一併查看發薪前逐人核對。','pr-important'));
        const short=report.rows.filter(r=>r.shortfall!==null);
        const accepted=short.filter(r=>confirmed.has(r.name));
        const groups=node('div',null,'pr-banks');
        groups.append(node('strong','補付前核對'),message('請先確認所有回單都已選齊。未見回單、手動對應、狀態矛盾或有重複風險時，先查原交易。此處不會發起匯款。'));
        for (const key of ['交易待查','重複待查','其他待查']) {
          const review=report.rows.filter(r=>r.review===key);
          if (review.length) groups.append(message(key+' '+review.length+' 位 · '+review.map(r=>r.name).join('、')));
        }
        for (const r of short) {
          const confirm=button('已查銀行明細，確認少付',()=>{confirmed.add(r.name);render();});
          if (!confirmed.has(r.name)) groups.append(message(r.name+' · 尚差 '+currency(r.shortfall)+' 元'),confirm);
        }
        if (accepted.length) {
          groups.append(node('strong','已確認少付 '+accepted.length+' 位'));
          for (const r of accepted) groups.append(message(r.name+' · 差額 '+currency(r.shortfall)+' 元'),
            button('撤回 '+r.name+' 的確認',()=>{confirmed.delete(r.name);render();}));
        }
        output.append(groups);
        const outcomes={success:'成功',failed:'失敗',returned:'退匯',unknown:'狀態未明'};
        const description=e=>e.line+' · '+(e.name||'無姓名')+' · '+currency(e.amount)+' 元 · '+outcomes[e.kind]+(e.repeated?' · 重複序號':'');
        if (report.unmatched.length || assigned.size) {
          const manual=node('div',null,'pr-unmatched');
          manual.append(node('strong','回單對應'),message('只在本次畫面指定對象。若同名無法辨識，請保留待查。'));
          const unresolved=new Map(report.unmatched.map(e=>[e.line,e.reason]));
          const candidates=entries.filter(e=>unresolved.has(e.line)||assigned.has(e.line));
          // Keep long unmatched files usable on mobile without creating thousands of selects.
          const list=node('div');
          let offset=0;
          function next() {
            list.replaceChildren();
            for (const e of candidates.slice(offset,offset+15)) {
              const select=node('select');
              const empty=node('option',unresolved.get(e.line)||'取消手動對應');
              empty.value='';select.append(empty);
              rows.forEach((r,i)=>{
                const option=node('option',(r.name||'姓名待查')+' · '+(r.bank||'銀行未列')+' · 第 '+(i+1)+' 列');
                option.value=String(i);option.selected=assigned.get(e.line)===i;
                select.append(option);
              });
              select.addEventListener('change',()=>{
                if (!active()) return;
                confirmed.clear();
                if (select.value==='') assigned.delete(e.line);
                else assigned.set(e.line,Number(select.value));
                render();
              });
              list.append(field(description(e),select));
            }
            if (offset) list.append(button('上一頁',()=>{offset-=15;next();}));
            if (offset+15<candidates.length) list.append(button('下一頁',()=>{offset+=15;next();}));
          }
          next();manual.append(list);output.append(manual);
        }
        const controls=node('div',null,'pr-controls');
        for (const [label,all] of [['只看待核對',false],['全部薪資',true]]) {
          const toggle=button(label,()=>{showAll=all;render();});
          toggle.setAttribute('aria-pressed',String(showAll===all));
          controls.append(toggle);
        }
        const wrap=node('div',null,'pr-list');
        output.append(controls,wrap);
        const filtered=report.rows.filter(r=>showAll||r.flags.length);
        if (!filtered.length) {
          wrap.append(message(report.unmatched.length?'還有回單尚未對應，請先查看上方明細。':'目前沒有其他薪資差異，仍請以銀行入帳結果為準。'));
          return;
        }
        const table=node('table'), head=node('thead'), tr=node('tr'), body=node('tbody');
        table.setAttribute('aria-label','銀行回單逐人比對');
        const labels=['老師','應付','成功金額','差額','筆數','核對結果'];
        labels.forEach(label=>tr.append(node('th',label)));
        head.append(tr);table.append(head,body);wrap.append(table);
        for (const r of filtered) {
          const line=node('tr',null,r.flags.length?'pr-needs':'');
          const cells=[r.name,currency(r.due),currency(r.paid),r.diff>0?'+'+currency(r.diff):currency(r.diff),r.entries.length,null]
            .map((v,i)=>{
              const cell=node('td',v,i===0?'pr-name':i<=3?'pr-number':'');
              cell.setAttribute('data-title',labels[i]);line.append(cell);return cell;
            });
          cells[5].append(badge(r.flags.join('、')||'相符',r.flags.length?'check':'ok'));
          if (r.entries.length) {
            const detail=node('details');
            detail.append(node('summary','查看回單'));
            for (const e of r.entries) detail.append(message(description(e)));
            cells[5].append(detail);
          }
          body.append(line);
        }
      }
    }
  }

  function annualPayload(text, year) {
    let pack;
    try { pack = JSON.parse(text.replace(/^\uFEFF/,'')); }
    catch (_) { throw Error('檔案無法讀取，請選擇整理好的年度所得 JSON。'); }
    const validKeys = (obj,list) => obj && typeof obj === 'object' && !Array.isArray(obj) &&
      Object.keys(obj).every(k => list.includes(k));
    if (!validKeys(pack,['schema','year','rows']) || pack.schema !== 'classroom-income-v1' ||
        !Array.isArray(pack.rows) || !pack.rows.length || pack.rows.length > 500) {
      throw Error('請選擇 1～500 筆的年度所得匯入檔。');
    }
    if (pack.year !== Number(year)) throw Error('檔案年度與所選年度不同，請先切換年度。');
    const names = new Set();
    pack.rows.forEach((row,i) => {
      if (!validKeys(row,['sourceName','months','profile','issues']) ||
          !validKeys(row.months,months) || !Object.values(row.months).every(v =>
            Number.isFinite(v) && v >= 0 && v <= 999999999 && Math.round(v*100)/100 === v) ||
          !validKeys(row.profile,['name','idMasked','address']) ||
          ![row.sourceName,row.profile.name,row.profile.idMasked,row.profile.address].every(v => typeof v === 'string') ||
          !row.sourceName.trim() || names.has(row.sourceName.trim()) ||
          (row.profile.idMasked && !maskedId.test(row.profile.idMasked)) ||
          !Array.isArray(row.issues) || row.issues.some(v => typeof v !== 'string')) {
        throw Error('第 ' + (i+1) + ' 筆資料格式有誤，請檢查月份、重複名稱及遮蔽證號。');
      }
      names.add(row.sourceName.trim());
    });
    const payload = JSON.stringify(pack);
    if (payload.length > 300000) throw Error('資料超過 30 萬字，請分批預覽。');
    if (/[A-Z][A-Z0-9]\d{8}(?!\d)/i.test(payload)) throw Error('檔案疑似含完整證號，請先遮蔽。');
    return payload;
  }

  function annualSelect(entries, value) {
    const control = node('select');
    entries.forEach(([key,label]) => {
      const opt = node('option',label);
      opt.value = key;
      control.append(opt);
    });
    control.value = value;
    return control;
  }
  function annualInput(value, max, tag='input') {
    const input = node(tag);
    input.autocomplete = 'off';
    input.maxLength = max;
    input.value = value || '';
    return input;
  }
  function annualButton(label,handler,primary=false) {
    const button = node('button',label,primary ? 'primary-button' : 'compact-button');
    button.type = 'button';
    button.addEventListener('click',handler);
    return button;
  }
  function monthGrid(item, aggregate=false) {
    const block = node('section'), gaps = missing(item), grid = node('div',null,'annual-months');
    const title = aggregate ? '已列入的金額' : gaps.length && !item.gapsConfirmed ? '目前小計' : '全年合計';
    block.append(node('strong',title + '　' + amount(item.total)));
    if (!aggregate && gaps.length) block.append(item.gapsConfirmed ?
      note(gaps.map(Number).join('、') + ' 月已由管理員核對無其他款項。') :
      caution('未含 ' + gaps.map(Number).join('、') + ' 月，尚未齊全。'));
    months.forEach(m => {
      const cell = node('div');
      cell.append(node('span',Number(m) + ' 月'),node('strong',hasAmount(item,m) ? money(item.months[m]) : item.gapsConfirmed ? '無款項' : '未列入'));
      grid.append(cell);
    });
    block.append(grid);
    return block;
  }
  function profileSummary(profile) {
    const dl = node('dl',null,'annual-profile');
    [['姓名',profile.name],['證號',profile.idMasked],['地址',profile.address]].forEach(([label,v]) => {
      dl.append(node('dt',label),node('dd',v || '尚未提供'));
    });
    return dl;
  }

  const annualSteps = [
    ['incomeDue','未確認金額'],['profileDue','未確認資料'],['disputed','有異議'],['payrollDue','月薪未結案'],['ready','可結案'],['hold','暫緩']
  ];
  function annualStepMatches(item,key) {
    if (key === 'hold') return item.decision === 'hold';
    if (item.decision === 'hold') return false;
    if (key === 'payrollDue') return Boolean(item.pendingPayroll?.length);
    if (key === 'disputed') return item.incomeStatus === 'disputed' || item.profileStatus === 'disputed';
    if (item.decision !== 'open') return false;
    if (key === 'ready') return item.ready === true;
    if (key === 'incomeDue') return item.incomeStatus === 'pending';
    if (key === 'profileDue') return item.profileStatus === 'pending';
    return false;
  }

  function installAnnual({api,context,notice}) {
    const dialog = document.getElementById('annual-income-dialog');
    if (!dialog?.showModal) return;
    const content = dialog.querySelector('[data-annual-content]'), status = dialog.querySelector('[role=status]');
    let session;
    function message(text,error=false) {
      status.textContent = text;
      status.className = error ? 'annual-caution' : '';
    }
    function close() {
      session = null;
      content.replaceChildren();
      message('');
      if (dialog.open) dialog.close();
    }
    const allowed = (c,admin) => Boolean(c.teacher && c.token && !c.acting && (!admin || c.admin));
    // The January home badge fetches only an eligible year. Never cache a person's
    // income, id or address in the home dashboard, browser storage or a notification.
    const reminder = document.getElementById('teacher-annual-pending');
    let reminderRead;
    function clearReminder() {
      reminderRead = null;
      if (reminder) { reminder.hidden = true; reminder.textContent = ''; }
    }
    async function refreshReminder(today) {
      if (!reminder) return;
      const c = context();
      if (!allowed(c,false) || !/^20\d{2}[/-]01[/-]/.test(today)) return clearReminder();
      if (reminderRead?.token === c.token && reminderRead.teacher === c.teacher &&
          reminderRead.date === today && Date.now() - reminderRead.at < 300000) return;
      clearReminder();
      const owner = reminderRead = {teacher:c.teacher,token:c.token,date:today,at:Date.now()};
      try {
        const result = await api('getMyAnnualIncome',{year:String(c.year),mode:'pendingYear'});
        const now = context();
        if (owner !== reminderRead || !allowed(now,false) || now.teacher !== owner.teacher || now.token !== owner.token) return;
        if (!/^20\d{2}$/.test(String(result?.pendingYear))) return;
        reminder.textContent = result.pendingYear + ' 年所得待確認';
        reminder.hidden = false;
      } catch (_) {
        // Optional home hint. An unavailable query must not hide the schedule or show stale data.
        if (owner === reminderRead) clearReminder();
      }
    }
    function checkSession() {
      const c = context();
      if (reminderRead && (reminderRead.teacher !== c.teacher || reminderRead.token !== c.token || c.acting)) clearReminder();
      if (!session) return false;
      if (!allowed(c,session.admin) || session.token !== c.token || session.teacher !== c.teacher) {
        close();
        return false;
      }
      return dialog.open;
    }
    function open(admin) {
      if (dialog.open) return;
      const c = context();
      if (!allowed(c,admin)) return notice('請用本人帳號登入並確認權限。');
      const owner = session = {admin,teacher:c.teacher,token:c.token};
      const current = () => owner === session && checkSession();
      const year = annualSelect(Array.from({length:100},(_,i) => [String(2099-i),String(2099-i)]),String(c.year));
      const toolbar = node('div',null,'annual-toolbar'), view = node('div',null,'annual-view');
      let busy = false, search = '', filter = 'all', revealed = false;
      function resetView() {
        content.scrollTop = 0;
        view.replaceChildren();
      }
      // Serialize preview, reads and saves. A response never reopens a closed or switched account.
      async function run(label,task) {
        if (!current() || busy) return;
        content.disabled = busy = true;
        message(label);
        try { await task(); }
        catch (error) { if (current()) message(error.message || '無法核對，請重新讀取。',true); }
        finally { if (current()) content.disabled = busy = false; }
      }
      async function load(feedback='',auto=false) {
        resetView();
        const params = {year:year.value};
        if (!admin && auto) params.mode = 'auto';
        const data = await api(admin ? 'getAnnualIncomeAdmin' : 'getMyAnnualIncome',params);
        if (!current()) return;
        if (params.mode === 'auto' && /^20\d{2}$/.test(String(data.year))) year.value = String(data.year);
        if (String(data.year) !== year.value) throw Error('讀取年度不同，請重新查詢。');
        if (admin) adminView(data);
        else teacherView(data.item);
        message(feedback);
      }
      function save(action,params,feedback) {
        return run('正在儲存…',async () => {
          await api(action,{year:year.value,...params});
          // Invalidate a home read started before this save, even if the dialog has closed.
          if (reminderRead?.token === owner.token && reminderRead.teacher === owner.teacher) {
            const day = reminderRead.date;
            clearReminder();
            if (!admin && context().token === owner.token && context().teacher === owner.teacher) refreshReminder(day);
          }
          if (!current()) return;
          try { await load(feedback); }
          catch (_) { if (current()) message('已儲存，但清單讀取失敗，請重新讀取。',true); }
        });
      }
      function teacherView(item) {
        if (!item) {
          if (reminder?.textContent.startsWith(year.value)) clearReminder();
          return view.append(note('這個年度尚無開放核對的資料。'));
        }
        if (item.teacherName !== owner.teacher || String(item.year) !== year.value || item.decision !== 'open') {
          throw Error('無法確認帳號與年度，請重新登入。');
        }
        const due = [['income','所得金額'],['profile','申報資料']].filter(([key]) => item[key+'Status'] === 'pending').map(([,label]) => label);
        if (reminder?.textContent.startsWith(year.value) && !due.length) clearReminder();
        view.append(node('h3',owner.teacher + '　' + year.value + ' 年'),
          note((due.length ? '請核對' + due.join('與') + '。' : '') + '回報錯誤時請勿填寫完整證號。'));
        if (item.pendingPayroll?.length) view.append(note(item.pendingPayroll.map(p=>Number(p.month)+' 月').join('、')+'薪資仍在核對中。若金額不變，不用重複確認。'));
        [['income','所得金額'],['profile','申報資料']].forEach(([key,label]) => {
          const card = node('section',null,'annual-card'), state = item[key+'Status'];
          card.append(node('h4',label + '　' + reviewLabels[state]),key === 'income' ? monthGrid(item) : profileSummary(item.profile));
          if (item[key+'Note']) card.append(caution('已回報　' + item[key+'Note']));
          const controls = node('div',null,'annual-toolbar');
          if (state !== 'confirmed') {
            const text = key === 'income' && missing(item).length && !item.gapsConfirmed ? '已列月份小計' : label;
            controls.append(annualButton('確認' + text,() => {
              if (current() && root.confirm('確認 ' + year.value + ' 年' + text + '正確？')) {
                save('reviewMyAnnualIncome',{id:item.id,version:item.version,field:key,decision:'confirmed',note:''},label + '已確認。');
              }
            },true));
          }
          const report = disclosure('回報' + label + '有誤'), comment = annualInput(item[key+'Note'],300,'textarea');
          comment.rows = 3;
          report.append(field('請說明需要修正的地方，最多 300 字',comment),annualButton('送出回報',() => {
            if (!comment.value.trim()) return message('請先填寫需要修正的地方。',true);
            if (/[A-Z][A-Z0-9]\d{8}/i.test(comment.value)) return message('請勿填入完整證號。',true);
            save('reviewMyAnnualIncome',{id:item.id,version:item.version,field:key,decision:'disputed',note:comment.value.trim()},'已回報' + label + '需要修正。');
          }));
          card.append(controls,report);
          view.append(card);
        });
      }

      function adminEditor(item,data) {
        const form = node('div',null,'annual-editor');
        const teacher = annualSelect([['','未對應帳號'],...Array.from(new Set([item.teacherName,...data.teachers].filter(Boolean))).map(t => [t,t])],item.teacherName || '');
        const decision = annualSelect(Object.entries(decisionLabels),item.decision);
        const reason = annualInput(item.reason,300);
        const name = annualInput(item.profile.name,80), id = annualInput(item.profile.idMasked,10), address = annualInput(item.profile.address,200);
        const profile = node('div',null,'annual-fields');
        profile.append(field('姓名',name),field('遮蔽證號（例 A******123）',id),field('地址',address));
        const matching = node('div',null,'annual-fields'), help = note('');
        matching.append(field('對應老師帳號',teacher),field('本年度處理方式',decision),field('內部原因（暫緩必填）',reason));
        form.append(matching,help,profile);
        const choices = new Map();
        for (const conflict of item.conflicts || []) {
          const pick = annualSelect([['','暫不計入'],['imported','匯入　'+amount(conflict.imported)],['published','已發布薪資　'+amount(conflict.published)]],conflict.choice || '');
          choices.set(conflict.month,pick);
          form.append(field(Number(conflict.month)+' 月金額不同，請擇一',pick));
        }
        const gaps = node('input'), gapLabel = node('label',null,'classroom-check');
        gaps.type = 'checkbox';
        gaps.checked = Boolean(item.gapsConfirmed);
        if (item.canConfirmGaps && item.missingMonths?.length) {
          gapLabel.append(gaps,node('span','已核對 '+item.missingMonths.map(Number).join('、')+' 月確實沒有其他應計款項。'));
          form.append(gapLabel);
        }
        const mergeTarget = () => teacher.value && data.items.find(t => t.id !== item.id && t.teacherName === teacher.value);
        function updateTarget() {
          const other = mergeTarget(), changed = teacher.value !== (item.teacherName || '');
          const held = item.decision === 'hold', mergeBlocked = Boolean(other && (held || other.decision === 'hold'));
          if (changed) decision.value = held ? 'hold' : 'pending';
          if (changed && held) reason.value = item.reason;
          reason.disabled = changed && held;
          decision.disabled = changed;
          profile.hidden = Boolean(other);
          gapLabel.hidden = changed;
          for (const pick of choices.values()) pick.disabled = changed;
          help.textContent = mergeBlocked ? '此筆或目標帳號仍在暫緩申報。請先分開核對、解除暫緩並儲存，才能合併。' :
            other ? '這個帳號已對應「'+sources(other)+'」。合併後以原帳號的申報資料為主，請重新核對。' :
            changed && held ? '變更帳號後仍維持暫緩申報並保留原原因。如需解除，請另行核對並儲存。' :
            changed ? '變更帳號後先儲存為待確認，再核對金額與資料。' : '舊名單僅供參考。請先確認本人與資料，再開放核對。';
          submit.disabled = mergeBlocked;
          submit.textContent = mergeBlocked ? '暫緩中，無法合併' : other ? '合併來源並設為待確認' : '儲存這位老師';
        }
        const submit = annualButton('儲存這位老師',() => {
          if (!current() || !view.contains(form)) return;
          const target = mergeTarget(), state = decision.value, changed = teacher.value !== (item.teacherName || '');
          const info = target ? item.profile : {name:name.value.trim(),idMasked:id.value.trim().toUpperCase(),address:address.value.trim()};
          if (info.idMasked && !maskedId.test(info.idMasked)) return message('證號請保留首碼及末三碼，中間填六個星號。',true);
          if (state === 'hold' && !reason.value.trim()) return message('暫緩申報請填內部原因。',true);
          if (/[A-Z][A-Z0-9]\d{8}/i.test([info.name,info.address,reason.value].join(' '))) return message('請勿填入完整證號。',true);
          const selected = {};
          if (!changed) for (const [month,pick] of choices) selected[month] = pick.value;
          const params = {id:item.id,version:item.version,teacherName:teacher.value,decision:state,reason:reason.value.trim(),
            profile:JSON.stringify(info),choices:JSON.stringify(selected)};
          if (!changed && gapLabel.parentNode) params.gapsConfirmed = gaps.checked ? 'YES' : 'NO';
          if (target) {
            if (item.decision === 'hold' || target.decision === 'hold') return message('請先確認原因並解除暫緩，再合併來源。',true);
            if (!root.confirm('確認「'+sources(item)+'」與「'+sources(target)+'」為同一人，合併到 '+teacher.value+'？合併後需重新核對。')) return;
            params.merge = 'YES';
            params.mergeVersion = target.version;
          } else if (state === 'open') {
            if (!teacher.value || changed || !info.name || !info.idMasked || !info.address) return message('請先確認帳號並補齊申報資料。',true);
            if (Object.values(selected).some(v => !v)) return message('還有月份的金額未選定。',true);
            if (!root.confirm('確認 '+teacher.value+' 本人可以查看 '+year.value+' 年已列月份的所得、姓名、遮蔽證號與地址？')) return;
            params.confirm = 'YES';
          }
          save('saveAnnualIncomeAdmin',params,'已更新這位老師的核對資料。');
        },true);
        teacher.addEventListener('change',updateTarget);
        updateTarget();
        form.append(submit);
        return form;
      }

      function correctionEditor(item) {
        // The correction target must come from an imported source, never a published payroll total.
        const rows = months.flatMap(month => {
          const related = (item.imported || []).filter(source => hasAmount(source,month));
          if (!related.length) return [];
          return [{sourceName:related[0].sourceName,month,before:related[0].months[month],names:related.map(s => s.sourceName)}];
        });
        if (!rows.length) return null;
        const section = disclosure('更正已匯入月份'), fields = node('div',null,'annual-fields');
        const target = annualSelect([['','請選擇一筆'],...rows.map((row,i) =>
          [String(i),row.names.join('、')+' · '+Number(row.month)+' 月 · '+amount(row.before)])],'');
        const value = annualInput('',12), reason = annualInput('',300), preview = node('div');
        value.inputMode = 'decimal';
        fields.append(field('匯入來源及月份',target),field('更正後金額',value),field('內部更正原因（必填）',reason));
        const reset = () => preview.replaceChildren();
        target.addEventListener('change',() => { value.value = ''; reason.value = ''; reset(); });
        value.addEventListener('input',reset);
        reason.addEventListener('input',reset);
        const prepare = annualButton('預覽更正',() => {
          reset();
          const row = rows[target.value], after = value.value.trim(), why = reason.value.trim();
          if (!row || !/^\d{1,9}(?:\.\d{1,2})?$/.test(after) || Number(after) > 999999999 || Number(after) === row.before) {
            return message('請選擇已匯入的月份，填入與原金額不同的有效金額。',true);
          }
          if (!why || /[A-Z][A-Z0-9]\d{8}/i.test(why)) return message('請填寫更正原因，勿填完整證號。',true);
          const params = {year:year.value,id:item.id,version:item.version,sourceName:row.sourceName,month:row.month,amount:after,reason:why};
          const matches = () => current() && view.contains(section) && rows[target.value] === row &&
            value.value.trim() === after && reason.value.trim() === why && year.value === params.year;
          if (!matches()) return;
          run('正在核對匯入金額…',async () => {
            const result = await api('previewAnnualIncomeCorrection',params);
            if (!matches()) return;
            if (!result.previewKey || String(result.year) !== params.year || result.sourceName !== row.sourceName ||
                !Array.isArray(result.sources) || row.names.length !== result.sources.length ||
                row.names.some(name => !result.sources.includes(name)) ||
                result.month !== row.month || result.before !== row.before || result.after !== Number(after)) {
              throw Error('更正預覽與目前紀錄不同，請重新讀取。');
            }
            const check = node('input'), label = node('label',null,'classroom-check');
            check.type = 'checkbox';
            label.append(check,node('span','已核對這筆來源、月份及新舊金額'));
            const multiple = result.sources.length > 1, aliasCheck = node('input');
            aliasCheck.type = 'checkbox';
            preview.append(node('strong',result.sources.join('、')+'　'+params.year+' 年 '+Number(row.month)+' 月　'+amount(result.before)+' → '+amount(result.after)),
              note('原因　'+why),caution(item.decision === 'hold' ? '更正後仍暫緩申報。' : '更正後回到待管理員確認，開放後需由本人重新核對金額。'),label);
            if (multiple) {
              const aliases = node('label',null,'classroom-check');
              aliases.append(aliasCheck,node('span','同意一併更正「'+result.sources.join('、')+'」的同月同額紀錄，所得僅計一次。'));
              preview.append(aliases);
            }
            const confirmed = () => check.checked && (!multiple || aliasCheck.checked);
            const commit = annualButton(multiple ? '確認同步更正所有列出來源' : '確認更正這一筆',() => {
              if (!matches() || !preview.contains(check) || !confirmed()) return;
              const payload = {...params,previewKey:result.previewKey,confirm:'YES'};
              if (multiple) payload.confirmAliases = 'YES';
              save('correctAnnualIncome',payload,'已更正該月匯入金額，請重新核對。正式薪資未變動。');
            },true);
            commit.disabled = true;
            [check,aliasCheck].forEach(input => input.addEventListener('change',() => { commit.disabled = !confirmed(); }));
            preview.append(commit);
            message('請核對新舊金額，尚未更正。');
          });
        });
        section.append(note('每次只更正一個已匯入的月份，保留更正紀錄，不影響正式薪資。上方設定請先另外儲存。'),fields,prepare,preview);
        return section;
      }

      function listItems(data, preview) {
        const {items} = data;
        const flag = item => !item.ready && (item.issues?.length || (!item.gapsConfirmed && missing(item).length) || item.conflicts?.some(c => !c.choice) ||
          item.incomeStatus === 'disputed' || item.profileStatus === 'disputed');
        const box = node('div'), list = node('div'), controls = node('div',null,'annual-toolbar');
        const total = items.reduce((sum,i) => sum+Math.round(i.total*100),0)/100;
        const overview = node('div',null,'annual-overview');
        const held = items.filter(i => i.decision === 'hold').length;
        const complete = items.filter(i => i.ready).length;
        const sum = preview ? '預覽小計　'+amount(data.total) : '內部小計　'+(revealed ? amount(total) : '••••');
        overview.append(node('strong',sum),note(items.length+' 筆　暫緩 '+held+' 筆　可結案 '+complete+' 筆'));
        const gaps = months.filter(m => items.length && items.every(item => !hasAmount(item,m)) && items.some(item => !item.gapsConfirmed));
        if (gaps.length) overview.append(caution('全體均未列入 '+gaps.map(Number).join('、')+' 月，尚非完整年度。'));
        if (items.some(item => !item.gapsConfirmed && missing(item).some(m => !gaps.includes(m)))) {
          overview.append(caution('部分老師仍有未列月份，請展開逐筆確認。'));
        }
        if (items.length && (preview || revealed)) {
          const totals = disclosure('查看各月合計');
          const monthTotals = {};
          for (const m of months) {
            const rows = items.filter(item => hasAmount(item,m));
            if (rows.length) monthTotals[m] = rows.reduce((sum,i) => sum+Math.round(i.months[m]*100),0)/100;
          }
          totals.append(monthGrid({months:monthTotals,total,gapsConfirmed:!gaps.length},true));
          overview.append(totals);
        }
        box.append(overview,note('內部小計包含暫緩者。缺月或金額尚未選定的部分不計入。老師確認金額和申報資料，且所有月份都已核對，才列為可結案。'));
        if (!items.length) { box.append(note('此年度尚無所得資料。')); return box; }
        const query = annualInput(search,80);
        query.type = 'search';
        query.placeholder = '輸入姓名或來源名稱';
        const state = annualSelect([['all','全部資料'],...Object.entries(decisionLabels),['issues','缺漏或待處理'],
          ...annualSteps.filter(([key]) => key !== 'hold')],filter);
        const count = node('span');
        const steps = node('div',null,'annual-toolbar');
        if (!preview) {
          steps.setAttribute('aria-label','年度申報進度');
          steps.setAttribute('role','group');
          for (const [key,label] of annualSteps) {
            const size = items.filter(item => annualStepMatches(item,key)).length;
            const action = annualButton(label+' '+size,() => {
              search = query.value = '';
              state.value = filter = filter === key ? 'all' : key;
              renderRows();
            });
            action.dataset.step = key;
            steps.append(action);
          }
          box.append(steps,note('未確認只列已開放的老師，兩項都待核對會分別列入。暫緩者另列。'));
        }
        controls.append(field('搜尋老師',query),field('篩選',state),count);
        function renderRows() {
          list.replaceChildren();
          const key = search.trim().toLowerCase();
          steps.querySelectorAll('[data-step]').forEach(b => b.setAttribute('aria-pressed',String(b.dataset.step === filter)));
          const visible = items.filter(i => (!key || [sources(i),i.teacherName].join(' ').toLowerCase().includes(key)) &&
            (filter === 'all' || filter === i.decision || filter === 'issues' && flag(i) || annualStepMatches(i,filter)));
          count.textContent = '顯示 '+visible.length+' 筆';
          visible.forEach(item => {
            const row = node('details',null,'annual-person'), heading = node('summary'), body = node('div',null,'annual-detail');
            const name = node('strong',item.teacherName || item.sourceName);
            const line = node('span',null,'annual-review');
            line.append(node('span','所得 '+(reviewLabels[item.incomeStatus] || '待核對')),node('span','資料 '+(reviewLabels[item.profileStatus] || '待核對')));
            if (annualStepMatches(item,'payrollDue')) line.append(node('span','月薪未結案 · '+item.pendingPayroll.map(p=>Number(p.month)+' 月').join('、'),'annual-caution'));
            heading.append(name,node('span',item.ready ? '可結案' : decisionLabels[item.decision] || '待確認'),line,
              node('strong',preview || revealed ? amount(item.total) : '••••'));
            if (flag(item)) name.append(node('small','待處理','annual-caution'));
            row.append(heading,body);
            row.addEventListener('toggle',() => {
              if (!row.open || body.childElementCount || !current()) return;
              body.append(note('來源　'+sources(item)),monthGrid(item),warnings(item.issues));
              if (item.incomeNote) body.append(caution('金額回報　'+item.incomeNote));
              if (item.profileNote) body.append(caution('資料回報　'+item.profileNote));
              if (preview) {
                body.append(profileSummary(item.profile));
                for (const c of item.conflicts || []) body.append(caution(Number(c.month)+' 月　匯入 '+amount(c.imported)+'／已發布 '+amount(c.published)));
              } else {
                body.append(adminEditor(item,data));
                const correction = correctionEditor(item);
                if (correction) body.append(correction);
              }
            });
            list.append(row);
          });
        }
        if (!preview) controls.append(annualButton(revealed?'隱藏清單金額':'顯示清單金額',() => {
          revealed = !revealed;
          box.replaceWith(listItems(data,false));
        }));
        query.addEventListener('input',() => { search = query.value; renderRows(); });
        state.addEventListener('change',() => { filter = state.value; renderRows(); });
        box.append(controls,list);
        renderRows();
        return box;
      }

      function adminView(data) {
        const section = disclosure('匯入年度所得'), file = node('input');
        file.type = 'file';
        file.accept = '.json,application/json';
        section.append(note('僅限已整理、證號已遮蔽的 JSON。2025 年的舊名單只能作為參考，不能視為今年已確認。'),
          field('年度所得檔',file),annualButton('預覽匯入',() => {
            const chosen = file.files[0];
            if (!chosen || !/\.json$/i.test(chosen.name) || chosen.size > 2000000) return message('請選擇小於 2 MB 的年度所得 JSON。',true);
            run('正在比對，尚未匯入…',async () => {
              const payload = annualPayload(await chosen.text(),year.value);
              if (!current()) return;
              const result = await api('previewAnnualIncomeImport',{year:year.value,payload});
              if (!current()) return;
              if (!result.previewKey || String(result.year) !== year.value || !Number.isInteger(result.count) ||
                  result.count < 0 || !Array.isArray(result.items) || result.count > result.items.length) {
                throw Error('預覽資料不完整，請重新讀取。');
              }
              resetView();
              search = ''; filter = 'all';
              message(result.count ? '目前為預覽，尚未匯入。' : '沒有新增或異動的資料，不需重複匯入。');
              const actions = node('div',null,'annual-toolbar');
              actions.append(annualButton('返回清單',reload));
              if (result.count) actions.append(annualButton('確認匯入 '+result.count+' 筆',() => {
                if (!view.contains(actions) || year.value !== String(result.year) || !current()) return;
                if (!root.confirm('確認匯入 '+year.value+' 年 '+result.count+' 筆，預覽小計 '+amount(result.total)+'？不會寄信、通知或送出申報。')) return;
                search = ''; filter = 'all';
                save('importAnnualIncome',{payload,previewKey:result.previewKey,confirm:'YES'},'已匯入，請逐位核對帳號與申報資料。');
              },true));
              view.append(node('h3',year.value+' 年匯入預覽'),note('預覽含原有資料，將新增或更新 '+result.count+' 筆。'),
                warnings(result.warnings),listItems(result,true),actions);
            });
          }));
        view.append(section,warnings(data.warnings),listItems(data,false));
      }
      function reload() {
        if (busy) return;
        search = ''; filter = 'all'; revealed = false;
        run('正在讀取年度所得…',() => load());
      }
      toolbar.append(field('所得年度',year),annualButton('重新讀取',reload));
      year.addEventListener('change',reload);
      dialog.querySelector('h2').textContent = admin ? '年度所得核對' : '我的年度所得';
      content.replaceChildren(toolbar,view);
      dialog.showModal();
      run('正在讀取年度所得…',() => load('',!admin));
    }
    dialog.querySelector('[data-annual-close]').addEventListener('click',close);
    dialog.addEventListener('close',() => { if (!dialog.open) close(); });
    document.addEventListener('click',event => {
      const entry = event.target.closest('[data-annual-open]');
      if (entry) open(entry.dataset.annualOpen === 'admin');
    });
    return {close,checkSession,refreshReminder,clearReminder};
  }
  root.ClassroomFinanceTools = {mount, installAnnual, mountPayrollAudit, previewPayrollRate, comparePayrollFile, readPayrollFile, readBankReceipts, compareBankReceipts};
})(window);
