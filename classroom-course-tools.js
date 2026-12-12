(function (root) {
  'use strict';

  let api, doc;
  const results = new WeakMap();
  const requests = new WeakMap();
  const checkLabels = {ob:'已核對 OB', notify:'已核對通知對象', done:'已完成處理'};

  function html(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, char =>
      ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[char]);
  }

  function nextTaipeiDate() {
    return new Date(Date.now() + 32 * 3600000).toISOString().slice(0, 10);
  }

  function field(name, label, control) {
    return '<label class="claim-field"><span>' + html(label) + '</span>' +
      control.replace(' data-field', ' data-course-field="' + name + '"') + '</label>';
  }

  function textField(name,label,type,extra = '') {
    return field(name,label,'<input class="claim-control" data-field type="'+type+'" '+extra+'>');
  }

  function selectField(name,label,options) {
    return field(name,label,'<select class="claim-control" data-field>'+options+'</select>');
  }

  function option(value,label) {
    return '<option value="'+html(value)+'">'+html(label == null ? value : label)+'</option>';
  }

  function panel(tool,title,fields,action,note = '',attributes = '') {
    return '<details class="admin-control" data-course-tool="'+tool+'" '+attributes+'><summary><strong>'+html(title)+'</strong></summary>'+
      '<div class="claim-fields">'+fields+'</div>'+(note ? '<p class="hint">'+html(note)+'</p>' : '')+
      '<div class="admin-item-actions"><button class="compact-button" type="button" data-course-action="query">'+html(action)+'</button></div>'+
      '<div data-course-status class="item-meta" role="status"></div><div data-course-results></div></details>';
  }

  function adminPanel(tool,data = {}) {
    const teachers = (data.teachers || []).map(name => option(name)).join('');
    if (tool === 'closure') {
      const initial = String(data.courseClosure?.targetDate || nextTaipeiDate()).replaceAll('/','-');
      return panel(tool,'關課規則試算',
        textField('courseName','課程全名','text','maxlength="180" placeholder="例：A－（原）自主練習"')+
        textField('enrollmentCount','預約人數','number','min="0" step="1" value="0"')+
        textField('date','課程日期','date','value="'+html(initial)+'"')+
        textField('teacherName','授課老師','text','maxlength="80" placeholder="一般公開課請填寫"')+
        textField('points','課程點數','number','min="0" step="any" placeholder="依 OB 課程設定"'),
        '試算兩個時段');
    }
    if (tool === 'roomRentalPlan') {
      return panel(tool,'包場與代課安排',
        textField('date','日期','date','value="'+nextTaipeiDate()+'"')+
        selectField('room','包場教室',option('','查看當日已登記包場')+['A','B','C','D'].map(r=>option(r,r+' 教室')).join(''))+
        textField('startTime','開始時間','time','value="09:00"')+
        textField('endTime','結束時間','time','value="18:00"'),
        '查看課表與可發代課','選擇教室和起訖時間可先試算，再登記包場。');
    }
    if (tool === 'maintenance') {
      return panel(tool,'館休與維修清單',
        selectField('venue','館別',option('晴光','晴光（A、B 教室）')+option('劍潭','劍潭（C、D 教室）'))+
        textField('date','館休日期','date','value="'+nextTaipeiDate()+'"'),
        '查詢受影響場次','勾選會儲存到管理清單。課程取消與聯繫由管理員另外辦理。');
    }
    if (tool === 'eligibility') {
      return panel(tool,'老師可教科目試算',
        selectField('teacherName','老師',option('','請選擇老師')+teachers)+
        textField('subject','假設新增的科目','text','maxlength="40" placeholder="例：鋼管"'),
        '查看可沿用原課的代課','依本輪實際開放的代課與老師行程試算，保留同館 15 分鐘、跨館 25 分鐘的換場時間。');
    }
    return '';
  }

  function obPanel(item,options = []) {
    const restoring = ['取消後待回復 OB','退出後待回復 OB'].includes(item.changeStatus);
    const special = Boolean(item.specialGroupId && (item.recordType === 'specialRequest' || !restoring));
    const id = special ? item.specialGroupId : item.substituteId;
    if (!id) return '';
    const rows = options.filter(o => o.date === item.date);
    const candidates = rows.map(o => option(o.calendarId,[o.time,o.courseName,o.teacherName,'ID '+o.calendarId].filter(Boolean).join('｜'))).join('');
    const source = special && ['取消後待回復 OB','退出後待回復 OB'].includes(item.status) &&
      Array.isArray(item.sourceSlots) && item.sourceSlots.length > 1 ?
      selectField('sourceCalendarId','應回復的原場次',item.sourceSlots.map(s=>option(s.calendarId,
        [s.originalTime || s.time,s.courseName,'ID '+s.calendarId].join('｜'))).join('')) : '';
    return panel('obCompare','比對預計課程與 OB 場次',source+
      selectField('candidate','同日 OB 場次',option('','請選擇場次')+candidates)+
      textField('calendarId','或輸入其他 OB Calendar ID','text','inputmode="numeric" maxlength="18"'),
      '讀取 OB 場次並比對','', 'data-record-type="'+(special ? 'special' : 'leave')+'" data-record-id="'+html(id)+'"');
  }

  function specialPanel() {
    const lengths = Array.from({length:12},(_,i)=>75+i*15).map(n=>'<option value="'+n+'"'+
      (n===90 ? ' selected' : '')+'>'+n+' 分鐘</option>').join('');
    return panel('special','查找可安排的特別課時段',
      selectField('date','可安排日期',option('','請先載入領課清單'))+
      selectField('room','教室',option('','全部教室')+['A','B','C','D'].map(r=>option(r,r+' 教室')).join(''))+
      selectField('durationMinutes','想安排的長度',lengths),
      '查找可行方案');
  }

  function resetTeacher() {
    const host = doc?.getElementById('classroom-special-planner');
    if (host) host.innerHTML = specialPanel();
  }

  function syncDates(panel) {
    const select = panel.querySelector('[data-course-field="date"]');
    const dates = [...new Set([...doc.querySelectorAll('[data-claim-date-toggle]')]
      .map(el=>el.dataset.claimDateToggle).filter(Boolean))];
    if (dates.join('|') === select.dataset.dateList) return;
    const previous = select.value;
    select.innerHTML = dates.length ? dates.map(d=>option(d)).join('') : option('','本輪無可安排日期');
    if (dates.includes(previous)) select.value = previous;
    select.dataset.dateList = dates.join('|');
  }

  function inputs(panel) {
    return Object.fromEntries([...panel.querySelectorAll('[data-course-field]')].map(el=>[el.dataset.courseField,el.value.trim()]));
  }

  function stateLabel(state) {
    return ({paused:'目前暫停領課。',ended:'本輪邀請已結束。',notInvited:'這位老師尚未收到本輪領課邀請。'})[state] || '';
  }

  function listItem(title,body) {
    return '<article class="list-item single-column"><div><strong class="item-course">'+html(title)+'</strong>'+body+'</div></article>';
  }

  function line(value) { return '<div class="item-meta">'+html(value)+'</div>'; }
  function resultCount(n,kind) { return '<p class="item-meta">共 '+Number(n)+' '+html(kind)+'</p>'; }

  function renderClosure(data) {
    return data.stages.map(r=>listItem(r.stage+'　'+r.status,line(r.ruleLabel || r.reason)+
      (r.minimumEnrollment == null ? '' : line('最低開課人數 '+r.minimumEnrollment+' 人')))).join('');
  }

  function renderEligibility(data) {
    const state = stateLabel(data.state);
    if (state) return line(state);
    const extra = data.category ? '' : line('現行分類未單列「'+data.subject+'」，以下以實際課名配對該科目。');
    const added = data.items.filter(r=>r.newlyEligible).length;
    const heading = line(data.month+'｜'+data.teacher+' 原可教授科目：'+(data.existingCapabilities.join('、') || '尚未登錄'))+
      line('假設新增「'+data.subject+'」，符合時段 '+data.items.length+' 堂，其中新增 '+added+' 堂。')+extra;
    return heading + data.items.map(r=>listItem(r.date+' '+r.startTime+'　'+r.courseName,
      line(r.venue+' '+r.room+' 教室｜原老師 '+r.originalTeacher+'｜'+(r.newlyEligible ? '試算新增' : '目前已可沿用'))+
      line('代課 '+r.id+'｜OB '+r.calendarId))).join('');
  }

  function renderMaintenance(data) {
    const unknown = (data.unassignedEvents || []).map(x=>line('館別待確認：'+x.startTime+' '+x.courseName+'｜OB '+x.calendarId)).join('');
    return resultCount(data.items.length,'個受影響場次')+unknown+data.items.map((item,index)=>{
      const checks = Object.keys(checkLabels).map(step=>{
        const state = item.checks[step] || {};
        return '<label class="classroom-check"><input type="checkbox" data-course-check="'+step+'" data-item="'+index+'"'+
          (state.checked ? ' checked' : '')+'>'+html(checkLabels[step])+'</label>';
      }).join('');
      const changed = Object.values(item.checks).some(x=>x.needsReview);
      const by = Object.entries(item.checks).filter(([,v])=>v.checked).map(([k,v])=>checkLabels[k]+'：'+v.actor).join('、');
      return listItem(item.startTime+(item.endTime ? '–'+item.endTime : '')+'　'+item.room+' 教室｜'+item.courseName,
        line(item.kind+'｜'+item.status)+line(item.obAction)+item.obEvents.map(line).join('')+
        line('應聯繫：'+(item.notifyTargets.join('、') || '名單待核對'))+
        (item.rosterIds || []).map(id=>'<div><button class="compact-button" type="button" data-course-action="roster" data-calendar="'+
          html(id)+'">查看 OB '+html(id)+' 預約名單</button><div class="item-meta" role="status" data-roster-result></div></div>').join('')+
        (changed ? line('場次資料已更新，請重新核對。') : '')+
        '<div class="handling-options">'+checks+'</div>'+(by ? line(by) : ''));
    }).join('');
  }

  function renderRoomRentalPlan(data) {
    const roomTime = b => (b.room ? b.room+' 教室' : '教室待核對')+'　'+(b.startTime || '待核對')+'–'+(b.endTime || '待核對');
    const same = (a,b) => a.date===b.date && a.room===b.room && a.startTime===b.startTime && a.endTime===b.endTime;
    const saveButton = (action,label,index) => '<button type="button" class="compact-button" data-course-action="'+action+'"'+
      (index == null ? '' : ' data-block-index="'+index+'"')+'>'+label+'</button>';
    const proposal = data.proposal, entered = proposal && data.blocks.find(b=>same(b,proposal));
    let result = data.blocks.map((b,index)=>listItem(roomTime(b),line(b.sources.join('、'))+
      (b.sources.includes('教室登記') ? saveButton('remove-room-block','撤銷這筆教室登記',index) : ''))).join('');
    if (!result) result = line(data.warning ? '教室目前無手動登記。' : '當日未查到已登記包場。');
    if (proposal && !entered?.sources.includes('教室登記')) result += listItem('試算　'+roomTime(proposal),
      saveButton('save-room-block','登記這段包場'));
    if (data.warning) return result + line(data.warning);
    if (!data.items.length) return result + line('當日沒有受影響場次或待領代課。');
    for (const state of ['待喬教室','資料待核對','可發代課']) {
      const items = data.items.filter(item=>item.state===state);
      if (!items.length) continue;
      result += '<h4>'+html(state)+'（'+items.length+'）</h4>' + items.map(item=>{
        let body = item.reason ? line(item.reason) : '';
        if (state==='待喬教室') {
          body += line(item.candidates.length ? '可考慮 '+item.candidates.map(r=>r+' 教室').join('、')+
            '。請確認課別、器材及容額，再到 OB 調整課表。' : '原時段找不到可換的教室。');
          if (item.teacherPending) body += line('代課老師確定後，再核對老師的換場時間。');
        }
        if (!item.local && state!=='可發代課') body += line(item.enrollmentCount == null ?
          'OB 預約人數待核對。' : item.enrollmentCount ? 'OB 已有 '+item.enrollmentCount+' 人預約，調整前請確認學員安排。' : 'OB 目前 0 人預約。');
        return listItem(roomTime(item)+'　'+item.courseName,body);
      }).join('');
    }
    return result;
  }

  async function saveRoomBlock(panel,button,enabled) {
    const report = results.get(panel);
    const block = enabled ? report?.proposal : report?.blocks[Number(button.dataset.blockIndex)];
    if (!block || (!enabled && !block.sources.includes('教室登記'))) return;
    button.disabled = true;
    const status = panel.querySelector('[data-course-status]');
    status.textContent = enabled ? '登記中…' : '撤銷中…';
    try {
      await api.callPostApi('saveClassroomRoomBlock',{date:block.date,room:block.room,startTime:block.startTime,
        endTime:block.endTime,enabled,revision:block.revision || 0});
      if (results.get(panel)!==report || !panel.isConnected) return;
      if (!enabled) panel.querySelector('[data-course-field="room"]').value='';
      await query(panel);
      if (!status.textContent) status.textContent = enabled ? '已登記包場。' : '已撤銷手動登記。';
    } catch (error) {
      if (panel.isConnected && results.get(panel)===report) {
        status.textContent = error.message+' 請重新查詢登記狀態。';
        button.disabled = false;
      }
    }
  }

  function manualSelect(panel) {
    const row = panel.closest('[data-classroom-ob-record]');
    if (!row) return null;
    return row.querySelector('[data-special-replacement-select]') || row.querySelector('[data-replacement-select]');
  }

  function renderComparison(data,panel) {
    const select = manualSelect(panel);
    const handoff = select && [...select.options].some(o=>o.value === data.calendarId);
    return (data.sourceIds.length ? line('來源 OB Calendar ID：'+data.sourceIds.join('、')) : '')+
      data.fields.map(f=>listItem(f.label+'｜'+f.state,
        line('預計：'+(f.expected || '未登錄'))+line('OB：'+(f.actual || '未提供')))).join('')+
      (handoff ? '<button class="compact-button" type="button" data-course-action="use-ob">帶入此筆人工核對選單</button>' : '');
  }

  function planDescription(p) {
    const slots = p.occupied.map(s=>s.time+' '+s.courseName).join('、');
    return line('占用時段：'+slots)+(p.continuation ?
      line('接續「'+p.continuation.courseName+'」由 '+p.continuation.originalTime+' 調整至 '+p.continuation.actualStartTime+'–'+p.continuation.endTime) : '')+
      (p.checkClosingTime ? line('後面沒有排課，需由管理員確認閉館時間。') : '');
  }

  function renderPlans(data) {
    if (!data.items.length) return line(stateLabel(data.state) || '這個日期、教室與長度沒有可行方案。');
    const groups = new Map();
    data.items.forEach((p,i)=>{
      if (!groups.has(p.startSlotKey)) groups.set(p.startSlotKey,[]);
      groups.get(p.startSlotKey).push(i);
    });
    return resultCount(groups.size,'個可用起始時段')+[...groups.values()].map(indexes=>{
      const first = data.items[indexes[0]], original = first.occupied[0].time;
      const picked = indexes.find(i=>data.items[i].actualStartTime===original) ?? indexes[0];
      const choices = indexes.map(i=>{
        const p=data.items[i];
        return '<option value="'+i+'"'+(picked===i ? ' selected' : '')+'>'+html(p.actualStartTime+'–'+p.endTime+
          (p.mode==='merge' ? '｜使用連續時段' : '｜單堂延長'))+'</option>';
      }).join('');
      return '<article class="list-item single-column" data-plan-row><div><strong class="item-course">'+
        html(first.date+'　'+first.room+' 教室｜'+original+' '+first.occupied[0].courseName)+'</strong>'+
        '<label class="claim-field"><span>實際起訖時間</span><select class="claim-control" data-plan-choice>'+choices+
        '</select></label><div data-plan-description>'+planDescription(data.items[picked])+'</div>'+
        '<button type="button" class="compact-button" data-course-action="use-plan">帶入目前的特別課表單</button></div></article>';
    }).join('');
  }

  function applyPlan(document,plan) {
    const radios = name => [...document.querySelectorAll('input[name="'+name+'"]')];
    const pick = (name,value) => radios(name).find(control=>control.value===value);
    const changed = control => control.dispatchEvent(new Event('change',{bubbles:true}));
    const setRadio = control => { control.checked=true; changed(control); };
    const stale = () => new Error('這個方案已與目前領課表單不符，請重新讀取時段。');
    const mode = pick('claim-mode','special'), planningMode = pick('special-claim-mode',plan.mode);
    const custom = document.getElementById('special-custom-duration');
    const durationValue = [75,90,120].includes(plan.durationMinutes) ? String(plan.durationMinutes) : 'custom';
    const duration = pick('special-duration',durationValue), start=document.getElementById('special-actual-start');
    if (!mode?.checked || !planningMode || !duration || !custom || !start) throw stale();
    const boxes=[...document.querySelectorAll('.claim-checkbox')], target=boxes.find(box=>box.dataset.slotKey===plan.startSlotKey);
    if (!target) throw stale();
    const priorMode=radios('special-claim-mode').find(x=>x.checked), priorDuration=radios('special-duration').find(x=>x.checked);
    const selected=new Set(boxes.filter(x=>x.checked)), priorMinutes=custom.value, priorTime=start.value;
    try {
      if (durationValue==='custom') custom.value=String(plan.durationMinutes);
      setRadio(duration); setRadio(planningMode);
      if (target.disabled) throw stale();
      boxes.forEach(box=>{box.checked=box===target;});
      changed(target);
      if (!target.checked || ![...start.options].some(o=>o.value===plan.actualStartTime)) throw stale();
      start.value=plan.actualStartTime; changed(start);
      if (!target.checked || start.value!==plan.actualStartTime) throw stale();
    } catch (error) {
      custom.value=priorMinutes;
      if (priorDuration) setRadio(priorDuration);
      if (priorMode) setRadio(priorMode);
      boxes.forEach(box=>{box.checked=selected.has(box);});
      changed(boxes.find(box=>box.checked) || target);
      if ([...start.options].some(o=>o.value===priorTime)) { start.value=priorTime; changed(start); }
      throw error;
    }
    const heading=[...document.querySelectorAll('[data-claim-date-toggle]')].find(el=>el.dataset.claimDateToggle===plan.date);
    if (heading?.getAttribute('aria-expanded')==='false') heading.click();
    document.getElementById('special-course-name')?.focus();
  }

  function clearResult(panel) {
    results.delete(panel);
    requests.set(panel,(requests.get(panel) || 0)+1);
    panel.querySelector('[data-course-results]').innerHTML='';
    panel.querySelector('[data-course-status]').textContent='';
    panel.querySelector('[data-course-action="query"]').disabled=false;
  }

  async function query(panel) {
    const tool=panel.dataset.courseTool, queryButton=panel.querySelector('[data-course-action="query"]');
    const status=panel.querySelector('[data-course-status]'), output=panel.querySelector('[data-course-results]');
    const values=inputs(panel), serial=(requests.get(panel) || 0)+1;
    requests.set(panel,serial);
    results.delete(panel);
    output.innerHTML=''; status.textContent='查詢中…'; queryButton.disabled=true;
    try {
      let data, markup;
      if (tool==='special') {
        if (!values.date) throw new Error('目前沒有可安排日期，請先載入本輪領課清單。');
        data=await api.callApi('getClassroomSpecialPlans',values);
        markup=renderPlans(data);
      } else {
        const payload={...values,tool};
        if (tool==='obCompare') {
          payload.calendarId=values.calendarId || values.candidate;
          payload.recordType=panel.dataset.recordType;payload.recordId=panel.dataset.recordId;
          delete payload.candidate;
        }
        data=await api.callApi('getClassroomCourseTool',payload);
        const render={roomRentalPlan:renderRoomRentalPlan,closure:renderClosure,maintenance:renderMaintenance,eligibility:renderEligibility,obCompare:renderComparison}[tool];
        markup=render(data,panel);
      }
      if (!panel.isConnected || requests.get(panel)!==serial) return;
      results.set(panel,data);output.innerHTML=markup;status.textContent='';
    } catch (error) {
      if (panel.isConnected && requests.get(panel)===serial) status.textContent=error.message;
    } finally {
      if (requests.get(panel)===serial) queryButton.disabled=false;
    }
  }

  async function saveCheck(panel,control) {
    const data=results.get(panel), index=Number(control.dataset.item), item=data?.items[index], step=control.dataset.courseCheck;
    if (!item || !Object.prototype.hasOwnProperty.call(checkLabels,step)) return;
    const old=item.checks[step] || {version:0,checked:false}, checked=control.checked, status=panel.querySelector('[data-course-status]');
    control.disabled=true;status.textContent='儲存勾選中…';
    try {
      const saved=await api.callPostApi('saveClassroomMaintenanceCheck',{date:data.date,venue:data.venue,
        itemKey:item.key,step,checked,version:old.version,fingerprint:item.fingerprint});
      if (!panel.isConnected || results.get(panel)!==data) return;
      item.checks[step]=saved;
      status.textContent=(saved.checked ? '已勾選' : '已取消勾選')+'「'+checkLabels[step]+'」｜'+saved.actor;
    } catch (error) {
      if (panel.isConnected && results.get(panel)===data) {
        control.checked=old.checked;
        status.textContent=error.message+' 請重新查詢清單確認最新狀態。';
      }
    } finally { control.disabled=false; }
  }

  async function showRoster(panel,button) {
    const data=results.get(panel), id=button.dataset.calendar, destination=button.parentElement.querySelector('[data-roster-result]');
    if (!data) return;
    button.disabled=true;destination.textContent='讀取 OB 預約名單中…';
    try {
      const roster=await api.callApi('getClassroomCourseTool',{tool:'maintenanceRoster',calendarId:id,date:data.date,venue:data.venue});
      if (button.isConnected && results.get(panel)===data) destination.textContent=roster.names.join('、') || '當下無預約學員。';
    } catch(error) {
      if (button.isConnected) destination.textContent=error.message;
    } finally { button.disabled=false; }
  }

  function bind(options) {
    if (doc) return;
    api=options;
    doc=options.document || root.document;
    resetTeacher();
    doc.addEventListener('toggle',e=>{
      const panel=e.target;
      if (!panel.open) return;
      if (panel.dataset.courseTool==='special') syncDates(panel);
      if (panel.dataset.courseTool==='obCompare') {
        const select=manualSelect(panel), candidate=panel.querySelector('[data-course-field="candidate"]');
        if (select?.value && candidate.value!==select.value && [...candidate.options].some(o=>o.value===select.value)) {
          candidate.value=select.value; clearResult(panel);
        }
      }
    },true);
    doc.addEventListener('input',e=>{
      const panel=e.target.closest?.('[data-course-tool]');
      if (panel && e.target.hasAttribute('data-course-field')) clearResult(panel);
    });
    doc.addEventListener('change',e=>{
      const panel=e.target.closest?.('[data-course-tool]');
      if (!panel) return;
      if (e.target.hasAttribute('data-course-check')) { void saveCheck(panel,e.target); return; }
      if (e.target.hasAttribute('data-plan-choice')) {
        const p=results.get(panel)?.items[Number(e.target.value)];
        if (p) e.target.closest('[data-plan-row]').querySelector('[data-plan-description]').innerHTML=planDescription(p);
      } else if (e.target.hasAttribute('data-course-field')) clearResult(panel);
    });
    doc.addEventListener('click',e=>{
      const button=e.target.closest?.('[data-course-action]'), panel=button?.closest('[data-course-tool]');
      if (!panel || button.disabled) return;
      const operation=button.dataset.courseAction, status=panel.querySelector('[data-course-status]');
      try {
        if (operation==='query') { if(panel.dataset.courseTool==='special') syncDates(panel); void query(panel); }
        if (operation==='roster') void showRoster(panel,button);
        if (operation==='save-room-block' || operation==='remove-room-block') void saveRoomBlock(panel,button,operation==='save-room-block');
        if (operation==='use-plan') {
          const index=Number(button.closest('[data-plan-row]').querySelector('[data-plan-choice]').value);
          const plan=results.get(panel)?.items[index];
          if (!plan) throw new Error('請重新查找可行方案。');
          applyPlan(doc,plan);status.textContent='已帶入表單，請檢查課名、時段與備註。';
        }
        if (operation==='use-ob') {
          const select=manualSelect(panel), id=results.get(panel)?.calendarId;
          if (!select || !id || ![...select.options].some(o=>o.value===id)) throw new Error('請重新載入人工核對清單。');
          select.value=id;select.dispatchEvent(new Event('change',{bubbles:true}));select.focus();
          status.textContent='已選取 OB '+id+'，請在原人工核對流程確認。';
        }
      } catch(error) { status.textContent=error.message; }
    });
  }

  root.ClassroomCourseTools={bind,adminPanel,obPanel,applyPlan,resetTeacher};
})(typeof window==='undefined' ? globalThis : window);
