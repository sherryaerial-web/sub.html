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
      async function load(feedback = '', error = false) {
        const epoch = ++reportEpoch;
        resetPreview(); resetTimer(); results.replaceChildren();
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month.value)) { message('請選擇薪資月份。',true); return; }
        message(tool === 'drift' ? '正在讀取發布快照及來源…' : '正在讀取已發布薪資…');
        try {
          const data = await read(actions[tool],{month:month.value});
          if (!active() || epoch !== reportEpoch) return;
          results.append(tool === 'drift' ? renderDrift(data) : tool === 'comparison' ? renderComparison(data) : deadline(data));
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
    function checkSession() {
      if (!session) return false;
      const c = context();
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
      async function load(feedback='') {
        resetView();
        const data = await api(admin ? 'getAnnualIncomeAdmin' : 'getMyAnnualIncome',{year:year.value});
        if (!current()) return;
        if (String(data.year) !== year.value) throw Error('讀取年度不同，請重新查詢。');
        if (admin) adminView(data);
        else teacherView(data.item);
        message(feedback);
      }
      function save(action,params,feedback) {
        return run('正在儲存…',async () => {
          await api(action,{year:year.value,...params});
          if (!current()) return;
          try { await load(feedback); }
          catch (_) { if (current()) message('已儲存，但清單讀取失敗，請重新讀取。',true); }
        });
      }
      function teacherView(item) {
        if (!item) return view.append(note('這個年度尚無開放核對的資料。'));
        if (item.teacherName !== owner.teacher || String(item.year) !== year.value || item.decision !== 'open') {
          throw Error('無法確認帳號與年度，請重新登入。');
        }
        view.append(node('h3',owner.teacher + '　' + year.value + ' 年'),note('請分別核對金額與申報資料。回報錯誤時請勿填寫完整證號。'));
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
        overview.append(node('strong',sum),note(items.length+' 筆　暫緩 '+held+' 筆　兩項確認完成 '+complete+' 筆'));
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
        box.append(overview,note('內部小計包含暫緩者。缺月或金額尚未選定的部分不計入。兩項確認完成僅供內部核對。'));
        if (!items.length) { box.append(note('此年度尚無所得資料。')); return box; }
        const query = annualInput(search,80);
        query.type = 'search';
        query.placeholder = '輸入姓名或來源名稱';
        const state = annualSelect([['all','全部資料'],...Object.entries(decisionLabels),['issues','缺漏或待處理'],['ready','兩項確認完成']],filter);
        const count = node('span');
        controls.append(field('搜尋老師',query),field('篩選',state),count);
        function renderRows() {
          list.replaceChildren();
          const key = search.trim().toLowerCase();
          const visible = items.filter(i => (!key || [sources(i),i.teacherName].join(' ').toLowerCase().includes(key)) &&
            (filter === 'all' || filter === i.decision || filter === 'issues' && flag(i) || filter === 'ready' && i.ready));
          count.textContent = '顯示 '+visible.length+' 筆';
          visible.forEach(item => {
            const row = node('details',null,'annual-person'), heading = node('summary'), body = node('div',null,'annual-detail');
            const name = node('strong',item.teacherName || item.sourceName);
            const line = node('span',null,'annual-review');
            line.append(node('span','所得 '+(reviewLabels[item.incomeStatus] || '待核對')),node('span','資料 '+(reviewLabels[item.profileStatus] || '待核對')));
            heading.append(name,node('span',item.ready ? '兩項確認完成' : decisionLabels[item.decision] || '待確認'),line,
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
      reload();
    }
    dialog.querySelector('[data-annual-close]').addEventListener('click',close);
    dialog.addEventListener('close',() => { if (!dialog.open) close(); });
    document.addEventListener('click',event => {
      const entry = event.target.closest('[data-annual-open]');
      if (entry) open(entry.dataset.annualOpen === 'admin');
    });
    return {close,checkSession};
  }
  root.ClassroomFinanceTools = {mount, installAnnual};
})(window);
