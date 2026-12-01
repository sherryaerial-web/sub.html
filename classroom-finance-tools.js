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
  root.ClassroomFinanceTools = {mount};
})(window);
