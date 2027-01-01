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
    if (tool === 'roomRentalPlan') return fourPanel();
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

  // Pure, single-day simulation. Only the caller may mark a class for a proposed stop.
  function planFourRooms(report, choices = {}) {
    const data = report || {}, rooms = ['A','B','C','D'], warnings = [];
    const rows = (Array.isArray(data.schedule) ? data.schedule : []).map(item => ({
      ...item, affected:false, action:'stay', target:rooms.includes(item.room) ? item.room : '',
      message:'', options:[], practiceConflicts:[], targetCapacity:null, equipmentConfirmed:false
    }));
    const result = {rows,warnings,limited:false};
    function holdAll(note,limited) {
      warnings.push(note);
      result.limited = !!limited;
      for (const row of rows) Object.assign(row,{action:'review',affected:true,message:note});
      return result;
    }
    if (data.warning || !Array.isArray(data.schedule)) return holdAll(data.warning || '請重新查詢當日四館課表。');
    const date = value => String(value || '').replace(/-/g,'/');
    if (!date(data.date)) return holdAll('請確認試排日期。');
    const source = [...(data.blocks || []),...(data.proposal ? [data.proposal] : [])];
    const unresolved=Array.isArray(data.roomHolds)?data.roomHolds.slice():[];
    // A conflicting room label is uncertainty, not a second class or a moveable block.
    for (const row of rows) {
      if(row.local || !rooms.includes(row.room)) continue;
      const named=/^\s*([A-D])\s*(?:教室|館)?\s*[-－–—]/i.exec(row.obCourseName??row.courseName??'')?.[1].toUpperCase();
      if(!named || named===row.room) continue;
      const note='課名 '+named+'、OB 教室 '+row.room+'，兩間暫留待核對';
      if(!row.reason?.includes(note)) row.reason=[note,row.reason].filter(Boolean).join('，');
      for(const room of [named,row.room]) if(!unresolved.some(h=>h.room===room&&h.startTime===row.startTime&&h.endTime===row.endTime)) {
        unresolved.push({...row,room,reason:note});
      }
    }
    if (rows.length > 256 || source.length > 128 || unresolved.length>512) return holdAll('當日資料量較大，暫停自動試排，請分批核對。',true);
    const positive = (value, fallback) => Number.isInteger(value) && value>0 ? value : fallback;
    const localGap = positive(data.sameVenueMinutes,15);
    const crossGap = Math.max(localGap,positive(data.crossVenueMinutes,25));
    const venue = room => room==='A' || room==='B' ? '晴光' : '劍潭';
    const different = (a,b) => !a || !b || venue(a)!==venue(b);
    function minutes(time) {
      const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(time || '').trim());
      return match ? Number(match[1])*60 + Number(match[2]) : -1;
    }
    function slot(item) {
      const start = minutes(item.startTime), end = item.endTime==='24:00' ? 1440 : minutes(item.endTime);
      const room = rooms.includes(item.room) ? item.room : '';
      const valid = !!room && start>=0 && end>start;
      // Unknown bounds reserve the uncertain interval. Never infer a spare hour.
      const stuck = start>=0 && end>=0 && end<=start;
      return {room,valid,start:stuck || start<0 ? 0 : start,end:stuck || end<=0 ? 1440 : end};
    }
    const current = item => !item.date || date(item.date)===date(data.date);
    const blocks = source.filter(b=>b && current(b)).map(slot);
    const held=unresolved.filter(current).map(h=>{
      const message=[h.startTime,h.endTime].join('–')+' '+h.reason;
      if(!warnings.includes(message)) warnings.push(message);
      return slot(h);
    });
    const uncertainBlocks = blocks.filter(block=>!block.valid);
    if (uncertainBlocks.length) warnings.push('包場教室或時段不完整，相關時段先保留核對。');
    const near = (a,b,gap) => a.start < b.end+gap && b.start < a.end+gap;
    const collides = (a,b) => (!a.room || !b.room || a.room===b.room) && near(a,b,15);
    const sameTeacher = (a,b) => a.people.some(name=>b.people.includes(name));
    const clash = (a,b) => collides(a,b) || (sameTeacher(a,b) && near(a,b,different(a.room,b.room) ? crossGap : localGap));
    function team(row) {
      // A pending leave removes the absent teacher, not any remaining co-teacher.
      let people = Array.isArray(row.teachers) ? row.teachers : [];
      if (!people.length && !row.teacherPending) people = [row.substituteTeacher || row.originalTeacher];
      return people.map(s => String(s || '').normalize('NFKC').toLowerCase().replace(/[\s\ufe0e\ufe0f]/g,'')).filter(Boolean);
    }
    const count = new Map();
    rows.forEach(r=>count.set(r.id,(count.get(r.id) || 0)+1));
    const classes = [], practices = [], fixed = [];
    for (const row of rows) {
      const s = {...slot(row),row,people:team(row)};
      const blocked = blocks.some(b=>collides(s,b));
      const unverified = row.reason || (held.some(h=>collides(s,h)) ? '同時段教室標示不一致，請先核對' :
        !current(row) ? '場次日期待核對' :
        !row.id || count.get(row.id)!==1 ? '場次識別資料待核對' :
        !s.valid ? '教室或起訖時間待核對' :
        row.kind==='course' && !row.teacherPending && !s.people.length ? '授課老師待核對' :
        row.kind==='review' ? '場次資料待核對' : '');
      row.affected = blocked || !!unverified;
      if (unverified) {
        row.action='review'; row.message=unverified;
        fixed.push(s);
      } else if (row.kind==='practice') {
        practices.push(s);
        if (blocked) { row.action='practice'; row.message='練習撞包場，請先協調'; }
      } else if (blocked && row.kind==='course' && !uncertainBlocks.some(b=>collides(s,b))) {
        s.choice = choices && Object.prototype.hasOwnProperty.call(choices,row.id) ? choices[row.id] || '' : '';
        classes.push(s);
        row.target=''; row.action='review';
      } else {
        fixed.push(s);
        if (blocked) {
          row.action='review';
          row.message=row.fixedReason || ({student:'學生練習保留，請人工核對',rental:'場租保留，請核對包場範圍',special:'特別課保留，請人工核對'})[row.kind] ||
            '包場資料待核對，暫不調動';
        }
      }
    }
    // Assign a stable order, independent of OB page order.
    classes.sort((a,b)=>a.start-b.start || a.end-b.end || (String(a.row.id)<String(b.row.id) ? -1 : 1));
    function obstruction(a,b) {
      if (collides(a,b)) {
        if (!b.valid || b.row.action==='review') return '其他場次資料待核對';
        const owner=({student:'學生練習',rental:'場租',special:'特別課'})[b.row.kind] || '其他課程';
        return near(a,b,0) ? owner+'使用中' : '與'+owner+'間隔未滿 15 分鐘';
      }
      const cross = different(a.room,b.room), gap = cross ? crossGap : localGap;
      if (sameTeacher(a,b) && near(a,b,gap)) return near(a,b,0) ? '老師另有課程' :
        '老師'+(cross ? '跨館' : '同館')+'未滿 '+gap+' 分鐘';
      return '';
    }
    function checkOption(s,room) {
      const at={...s,room};
      const block=blocks.find(b=>collides(at,b));
      let reason=block && (!block.valid ? '包場資料待核對' : near(at,block,0) ? '包場使用中' : '與包場間隔未滿 15 分鐘');
      if(!reason && held.some(h=>collides(at,h))) reason='教室標示不一致，待核對';
      if (!reason) for (const b of fixed) {
        reason=obstruction(at,b);
        if (reason) break;
      }
      // Per-session only. The original OB limit and another lesson's equipment are never defaults.
      const canSet=!reason;
      const limits=(choices?.['$limits:'+s.row.id]??s.row.destinationRules)?.[room];
      const capacity=Number.isSafeInteger(limits?.capacity)&&limits.capacity>0?limits.capacity:null;
      const equipment=['confirmed','unavailable'].includes(limits?.equipment)?limits.equipment:'pending';
      const count=s.row.enrollmentCount;
      if(canSet) {
        if(equipment==='unavailable') reason='器材不適用';
        else if(!Number.isSafeInteger(count)||count<0) reason='預約人數待核對';
        else if(capacity && count>capacity) reason='已約 '+count+' 人，超過上限 '+capacity+' 人';
        else if(!capacity||equipment!=='confirmed') reason=[!capacity?'容額':'',equipment!=='confirmed'?'器材':''].filter(Boolean).join('與')+'待核對';
      }
      const practice=reason ? [] : practices.filter(p=>clash(at,p));
      const option={room,canSet,capacity,equipment,allowed:!reason,reason:reason || (practice.length ? '需先協調老師練習' : '')};
      s.row.options.push(option);
      return {at,option,practice};
    }
    const pins=[];
    for (const s of classes) {
      s.candidates=rooms.map(room=>checkOption(s,room));
      if (s.choice==='stop') {
        s.row.action='stop'; s.row.message='擬停課，尚未變更 OB';
      } else if (s.choice==='review') s.row.message='保留待確認';
      else if (s.choice) {
        const pin=s.candidates.find(c=>c.at.room===s.choice);
        if (pin?.option.allowed) pins.push(pin);
        else s.row.message=pin ? '指定教室不可用，'+pin.option.reason : '指定內容待核對';
      }
    }
    // A conflicting pair of manual choices remains unresolved. Neither silently wins.
    for (const s of classes) for (const c of s.candidates) {
      if (!c.option.allowed) continue;
      if (pins.some(p=>p.at.row!==s.row && clash(c.at,p.at))) {
        c.option.allowed=false; c.option.reason='與其他指定安排衝突';
        if (s.choice===c.at.room) s.row.message=c.option.reason;
      }
    }
    const selected=pins.filter(p=>p.option.allowed);
    const active=fixed.concat(selected.map(p=>p.at));
    const compare=(a,b)=>{
      for (let i=0;i<a.length;i++) if (a[i]!==b[i]) return a[i]-b[i];
      return 0;
    };
    const sum=(a,b)=>a.map((v,i)=>v+b[i]);
    const zero=()=>[0,0,0,0,0,0,0,0];
    const amount=n=>Number.isSafeInteger(n) && n>0 ? n : 0;
    // Penalize trips between nearby lessons, never distant morning/evening shifts.
    function travel(a,others) {
      let crossings=0,changes=0;
      for (const b of others) {
        if (a.room===b.room || !near(a,b,91) || !sameTeacher(a,b)) continue;
        if (different(a.room,b.room)) crossings++;
        changes++;
      }
      return [crossings,changes];
    }
    const free=[];
    for (const s of classes) {
      if (s.choice) continue;
      s.available = s.candidates.filter(c=>c.option.allowed);
      if (!s.available.length) {
        const available=s.row.options.filter(o=>o.canSet);
        s.row.message=available.length?available.map(o=>o.room+' '+o.reason).join('、'):'原時段沒有可用教室，請確認處理方式';
        continue;
      }
      const enrolled=amount(s.row.enrollmentCount);
      for (const c of s.available) {
        const [trips,switches]=travel(c.at,active);
        c.score=[1,enrolled>0 ? 1 : 0,enrolled,amount(s.row.waitlistCount),-trips,
          different(c.at.room,s.room) ? -1 : 0,-c.practice.length,-switches];
        if (choices?.$sameRoom) c.score.splice(5,3,-switches,c.score[5],c.score[6]);
      }
      s.available.sort((a,b)=>compare(b.score,a.score));
      free.push(s);
    }
    // At every suffix the sum of each best standalone score is an upper bound:
    // shared-room and teacher constraints can only make a joint plan worse.
    const upper=Array(free.length+1);
    upper[free.length]=zero();
    for (let i=free.length-1;i>=0;i--) upper[i]=sum(free[i].available[0].score,upper[i+1]);
    const picked=[], placed=[];
    let best=[], top=null, budget=30000;
    function search(i,score) {
      if (top && compare(sum(score,upper[i]),top)<=0) return;
      if (--budget<0) { result.limited=true; return; }
      if (i===free.length) {
        top=score; best=picked.slice();
        return;
      }
      const options=[];
      for (const c of free[i].available) {
        if (placed.some(b=>clash(c.at,b))) continue;
        const [trips,switches]=travel(c.at,placed);
        const next=sum(score,c.score);
        next[4]-=trips; next[choices?.$sameRoom ? 5 : 7]-=switches;
        options.push({candidate:c,next});
      }
      options.sort((a,b)=>compare(b.next,a.next));
      for (const {candidate,next} of options) {
        picked.push(candidate); placed.push(candidate.at);
        search(i+1,next);
        picked.pop(); placed.pop();
        if (result.limited) return;
      }
      search(i+1,score);
    }
    search(0,zero());
    if (result.limited) warnings.push('場次組合較多，已保留目前找到的可行方案，請逐堂確認。');
    const assigned=selected.concat(best);
    for (const c of assigned) {
      const {row,room}=c.at;
      row.action='move'; row.target=room;
      row.targetCapacity=c.option.capacity;
      row.equipmentConfirmed=c.option.equipment==='confirmed';
      const notes=[different(row.room,room) ? '原時段跨館至'+venue(room) : '原時段同館調整'];
      if (row.teacherPending) notes.push('待代課，需再核對老師動線');
      if (c.practice.length) notes.push('需先協調老師練習');
      if (row.enrollmentCount==null) notes.push('預約人數待核對');
      row.message=notes.join('，');
      row.practiceConflicts=c.practice.map(p=>p.row.id);
      for (const p of c.practice) {
        p.row.affected=true; p.row.action='practice';
        p.row.message='與試排課程衝突，需先協調';
      }
    }
    for (const s of classes) {
      if (!s.row.message) s.row.message='與其他建議時段衝突，請決定優先順序';
      for (const c of s.candidates) {
        if (!c.option.allowed || !best.some(b=>b.at.row!==s.row && clash(c.at,b.at))) continue;
        c.option.reason=['指定後會重新試排',c.option.reason].filter(Boolean).join('，');
      }
    }
    return result;
  }


  // Each open administrator panel owns its drafts. No class data is cached in browser storage.
  const fourWork = new WeakMap();
  const fourRooms = ['A','B','C','D'];
  const fourNames = {A:'晴光 A',B:'晴光 B',C:'劍潭 C',D:'劍潭 D'};
  const fourActions = {move:'移課',stop:'擬停',practice:'練習待協調',review:'待確認',stay:'原教室'};
  const fourIcons = {
    grid:'M3 4h18v16H3z M3 10h18 M9 4v16 M15 4v16',
    refresh:'M4 11a8 8 0 0 1 14-4l2 3m0-6v6h-6 M20 13A8 8 0 0 1 6 17l-2-3m0 6v-6h6',
    undo:'M9 5 3 11l6 6M4 11h10a6 6 0 0 1 6 6v2',
    list:'M6 5h-2v16h16V5h-2 M9 3h6v4H9z M8 12h8M8 16h6',
    close:'M6 6l12 12M18 6 6 18',down:'m6 9 6 6 6-6',next:'m9 6 6 6-6 6',
    download:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
    copy:'M8 8h12v13H8zM16 5V3H4v13h1',
    clock:'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18M12 7v5l3 2',
    print:'M6 8V3h12v5M6 17H2V8h20v9h-4M6 14h12v7H6zM17 11h1'
  };
  function fourIcon(key) {
    return `<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="${fourIcons[key]}"/></svg>`;
  }
  function fourBtn(action,label,icon='',other='') {
    return `<button type="button" data-four="${action}" ${other}>${icon?fourIcon(icon):''}${html(label)}</button>`;
  }
  function fourPanel() {
    return `<details class="admin-control four-work" data-course-tool="roomRentalPlan">
      <summary class="four-head">${fourIcon('grid')}<strong>四館調課工作台</strong><span>包場與代課安排</span>${fourIcon('down')}</summary>
      <div class="four-form">
        ${textField('date','課程日期','date','value="'+nextTaipeiDate()+'" required')}
        ${selectField('room','包場教室',option('','只看已登記包場')+fourRooms.map(room=>option(room,fourNames[room])).join(''))}
        ${textField('startTime','開始時間','time','value="09:00"')}
        ${textField('endTime','結束時間','time','value="18:00"')}
        <button class="four-primary" type="button" data-course-action="query">${fourIcon('grid')}查詢並試排</button>
      </div>
      <div class="four-intro">選教室可模擬包場。試排只調整畫面，不會更動正式課表或發出通知。</div>
      <div data-four-days></div><div data-course-status role="status"></div><div data-course-results></div>
    </details>`;
  }
  function fourStartTime(text) {
    if(text==='24:00') return 1440;
    if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(text))) return null;
    return Number(text.slice(0,2))*60+Number(text.slice(-2));
  }
  function fourNext(end) {
    const t=fourStartTime(end);
    if(t===null) return '結束時間待核對';
    if(t+15>=1440) return '當日不再排課';
    return String(Math.floor((t+15)/60)).padStart(2,'0')+':'+String((t+15)%60).padStart(2,'0')+' 起可試排';
  }
  function fourDate(value,long=false) {
    const normalized=String(value || '').replaceAll('-','/');
    if(!/^\d{4}\/\d{2}\/\d{2}$/.test(normalized)) return '日期待核對';
    const [y,m,d]=normalized.split('/').map(Number);
    return (long?y+' / ':'')+m+'/'+d+'（'+'日一二三四五六'[new Date(Date.UTC(y,m-1,d)).getUTCDay()]+'）';
  }
  function fourTeacher(r) {
    const people=(r.teachers||[]).filter(Boolean).join('、');
    if(r.teacherPending) return (people?people+'、':'')+(r.originalTeacher?r.originalTeacher+' 請假 · ':'')+'待代課';
    if(r.substituteTeacher) return (people||r.substituteTeacher)+' 代課';
    return people || (r.kind==='student'?'學生練習':r.kind==='rental'?'場地租借':'老師待核對');
  }
  function fourTitle(r) {
    const n=String(r.courseName||'');
    return n.replace(/^\s*[A-D]\s*(?:教室|館)?\s*[-－–—]\s*/i,'') || n || '課名待核對';
  }
  function fourCount(value) {
    return Number.isInteger(value) && value>=0?String(value):'待核對';
  }
  function fourTime(r) {return (r.startTime||'待核對')+'–'+(r.endTime||'待核對');}
  function fourLocation(room) {return fourRooms.includes(room)?fourNames[room]:'教室待核對';}
  function fourMove(r) {return r.action==='move'?fourLocation(r.room)+' → '+fourLocation(r.target):fourLocation(r.room);}
  function fourPreviewBlocks(report) {
    const list=[...(report.blocks||[])];
    const prop=report.proposal;
    if(prop && !list.some(b=>b.room===prop.room && b.startTime===prop.startTime && b.endTime===prop.endTime && b.date===prop.date)) {
      list.push({...prop,temporary:true,sources:['試排']});
    }
    return list;
  }
  function fourSort(a,b) {
    return [a.startTime||'~',a.room,a.id].join('|').localeCompare([b.startTime||'~',b.room,b.id].join('|'));
  }
  function fourState(panel) {
    if(!fourWork.has(panel)) fourWork.set(panel,{days:new Map(),active:null});
    return fourWork.get(panel);
  }
  function fourRemember(panel,report,values) {
    const work=fourState(panel);
    const signature=JSON.stringify([report.date,report.proposal,report.blocks,report.roomHolds,report.schedule,report.closedLessons,report.sameVenueMinutes,report.crossVenueMinutes]);
    const old=work.days.get(report.date);
    const unchanged=old && old.signature===signature;
    const checked=!!(unchanged&&old.checked&&!old.needsReload);
    const prior=(old?.plan?.rows||[]).filter(r=>r.kind==='course'&&['review','stop'].includes(r.action));
    const state={report,signature,checked,saved:unchanged?old.saved:null,
      previous:unchanged?old.previous:[...new Map([...(old?.previous||[]),...prior].filter(r=>r.calendarId).map(r=>[r.calendarId,r])).values()].slice(-256),
      checks:checked?old.checks:null,checkedAt:checked?old.checkedAt:'',values:{...values},choices:unchanged?old.choices:Object.create(null),
      past:unchanged?old.past:[],view:'after',filter:'all',readAt:new Date().toLocaleTimeString('zh-TW',{timeZone:'Asia/Taipei',hour12:false,hour:'2-digit',minute:'2-digit'}),
      note:old&&!unchanged&&Object.keys(old.choices).length?'課表或包場條件有變動，已重新試排。上次的手動選擇未套用。':''};
    work.active=state;
    work.days.set(report.date,state);
    fourDays(panel);
    return fourRender(state);
  }
  function fourDays(panel) {
    const work=fourState(panel), host=panel.querySelector('[data-four-days]');
    if(!host) return;
    host.innerHTML=work.days.size < (work.active?2:1)?'':
      '<div class="four-days"><span>已查日期</span>'+[...work.days.keys()].sort().map(date=>
        fourBtn('day',fourDate(date),'',`data-date="${html(date)}" aria-pressed="${work.active?.report.date===date}"`)).join('')+'</div>';
  }
  function fourSnapshot(panel) {
    const state=fourState(panel).active;
    return state&&state.report===results.get(panel)?state:null;
  }
  function fourNote(panel,message) {
    panel.querySelector('[data-course-status]').textContent=message;
  }
  function fourBlockControls(state) {
    const report=state.report;
    if(report.demo || state.recalled || state.checked) return '';
    const proposal=report.proposal;
    const manual=(report.blocks||[]).map((b,i)=>({...b,index:i})).filter(b=>(b.sources||[]).includes('教室登記'));
    const add=proposal && !(report.blocks||[]).some(b=>b.room===proposal.room&&b.startTime===proposal.startTime&&b.endTime===proposal.endTime);
    if(!manual.length && !add) return '';
    const control=(b,enable)=>`<div class="four-register-row">${html(fourLocation(b.room)+'　'+fourTime(b))}
      <button class="compact-button" type="button" data-course-action="${enable?'save':'remove'}-room-block" ${enable?'':'data-block-index="'+b.index+'"'}>${enable?'登記這段包場':'撤銷這筆教室登記'}</button></div>`;
    return `<details class="four-extra"><summary>管理教室包場登記</summary><p>只影響教室系統可安排的時段。正式課表與 OB 場租需另外處理。</p>
      ${add?control(proposal,true):''}${manual.map(b=>control(b,false)).join('')}</details>`;
  }
  function fourCard(r,index,before) {
    const status=before?'stay':r.action;
    const tag=status==='stay'?'':status==='move'?r.room+' → '+r.target:fourActions[status];
    const names=fourTeacher(r);
    const count=['course','special','fixed'].includes(r.kind)?`<span class="four-n">${html(r.enrollmentCount==null?'預約待核對':r.enrollmentCount+' 人')}${r.waitlistCount>0?' · 候補 '+html(r.waitlistCount):''}</span>`:'';
    const detail=status==='move'?'目標上限 '+r.targetCapacity+' 人':
      status==='review'&&r.options.some(o=>o.canSet&&/容額|器材|人數|上限/.test(o.reason))?'核對器材與容額':'';
    const marker=tag?`<span class="four-tag">${html(tag)}</span>`:'';
    return `<button type="button" class="four-card is-${status}" data-four="detail" data-index="${index}"
      aria-label="${html([fourTime(r),fourLocation(before?r.room:r.target||r.room),fourTitle(r),names,tag].filter(Boolean).join('，'))}">
      <span class="four-line">${marker}<span class="four-small">${html(fourTime(r))}</span></span>
      <strong>${html(fourTitle(r))}</strong><span class="four-line"><span>${html(names)}</span>${count}</span>
      ${detail?'<span class="four-small">'+html(detail)+'</span>':''}
      ${!before&&r.action==='move'&&r.practiceConflicts?.length?'<span class="four-warn">先協調自主練習</span>':''}
    </button>`;
  }
  function fourTable(state) {
    const rows=state.plan.rows, before=state.view==='before';
    const blocks=fourPreviewBlocks(state.report);
    const selecting=state.filter!=='all';
    const cells=new Map(), loose=[], times=new Set();
    function add(item,room,rendered,block=false) {
      const start=fourStartTime(item.startTime), end=fourStartTime(item.endTime);
      if(!fourRooms.includes(room)||start==null||end==null||start>=end) { loose.push(rendered); return; }
      const key=item.startTime+room;
      if(!cells.has(key))cells.set(key,[]);
      cells.get(key).push({html:rendered,start,end,block});
      times.add(item.startTime);
    }
    rows.forEach((r,i)=>{
      if(selecting && state.filter!==r.action) return;
      add(r,before?r.room:r.target||r.room,fourCard(r,i,before));
    });
    if(!selecting) blocks.forEach(b=> {
      if(before && b.temporary) return;
      const label='包場'+(b.temporary?'試排':'');
      add(b,b.room,`<div class="four-hold"><strong>${html(label)}</strong><span>${html(fourTime(b))}</span>
        <span>${html(fourNext(b.endTime))}</span></div>`,true);
    });
    const headers=fourRooms.map(r=>`<th scope="col"><span>${r}</span>${r<'C'?'晴光':'劍潭'}</th>`).join('');
    const ordered=[...times].sort();
    const consumed={};
    const body=ordered.map((time,index)=>{
      const minutes=fourStartTime(time);
      const cols=fourRooms.map(room=>{
        if(consumed[room]>index) return '';
        const content=cells.get(time+room)||[];
        const through=content.length?Math.max(...content.map(i=>i.end)):0;
        let span=1;
        // Span only until the next occupied cell. Never hide an overlapping item.
        while(index+span<ordered.length && fourStartTime(ordered[index+span])<through && !cells.has(ordered[index+span]+room)) span++;
        consumed[room]=index+span;
        const hold=!selecting&&blocks.find(b=>b.room===room&&!(before&&b.temporary)&&fourStartTime(b.startTime)!=null&&
          fourStartTime(b.startTime)<=minutes&&fourStartTime(b.endTime)>minutes);
        const sub=hold&&!content.some(i=>i.block)?`<span class="four-busy-tag">包場至 ${html(hold.endTime)}</span>`:'';
        return `<td rowspan="${span}" class="${hold?'four-busy':''}">${sub}${content.map(i=>i.html).join('')||(!sub?'<span class="four-empty">—</span>':'')}</td>`;
      }).join('');
      return `<tr><th scope="row">${html(time)}</th>${cols}</tr>`;
    }).join('');
    return (body?`<div class="four-venues" aria-label="快速查看教室">
      ${fourBtn('venue','晴光 A、B','','data-value="A"')}${fourBtn('venue','劍潭 C、D','','data-value="C"')}
    </div><div class="four-table-wrap" tabindex="0" role="region" aria-label="四間教室時段表，可捲動">
      <table class="four-grid" aria-label="${html(fourDate(state.report.date))}四館${before?'原課表':'試排表'}">
      <thead><tr><th scope="col">開始</th>${headers}</tr></thead><tbody>${body}</tbody></table></div>`:
      '<p class="four-empty-state">這個範圍沒有場次。</p>')+
      (loose.length?'<section class="four-loose"><strong>教室或時間待核對</strong>'+loose.join('')+'</section>':'');
  }


  function fourPlanStats(plan) {
    const stats={kept:0,changed:0,unknown:0,transfers:0,practice:[],stopped:0,review:0};
    const byTeacher=new Map();
    for(const r of plan.rows) {
      if(r.action==='practice') stats.practice.push(fourTime(r)+' '+fourTeacher(r));
      if(r.kind!=='course' && r.kind!=='fixed' && r.kind!=='special') continue;
      if(r.action==='stop') stats.stopped++;
      if(r.action==='review') stats.review++;
      if(r.action!=='stay') {
        if(Number.isSafeInteger(r.enrollmentCount)&&r.enrollmentCount>=0) stats.changed+=r.enrollmentCount;
        else stats.unknown++;
      }
      if(!['stay','move'].includes(r.action))continue;
      stats.kept++;
      for(const teacher of new Set((r.teachers||[]).map(t=>String(t).normalize('NFKC').toLowerCase().trim()).filter(Boolean))) {
        if(!byTeacher.has(teacher))byTeacher.set(teacher,[]);
        byTeacher.get(teacher).push(r);
      }
    }
    byTeacher.forEach(rows=>rows.sort(fourSort).forEach((r,i)=>{
      if(i&&fourRooms.includes(r.target)&&fourRooms.includes(rows[i-1].target)&&
        (r.target<'C')!==(rows[i-1].target<'C')) stats.transfers++;
    }));
    return stats;
  }
  function fourAlternatives(state) {
    const pin=fourBtn('pin-plan',state.saved?'用目前草案更新甲案':'把目前草案留作甲案')+
      fourBtn('priority',state.choices.$sameRoom?'恢復同館優先':'試排連堂同室優先','', 'aria-pressed="'+!!state.choices.$sameRoom+'"');
    if(!state.saved)return '<div class="four-buttons four-alternatives">'+pin+line('再調整課表，就能並排看兩案。只保留在這次工作台。')+'</div>';
    const a=state.saved.plan,b=state.plan;
    const stats=plan=>{
      const s=fourPlanStats(plan);
      return '<strong>可保留 '+s.kept+' 堂</strong>'+line('擬停 '+s.stopped+' · 待確認 '+s.review)+
        line('影響預約 '+s.changed+' 人次'+(s.unknown?'，另 '+s.unknown+' 堂人數待查':''))+
        line('已知老師跨館 '+s.transfers+' 次 · 練習協調 '+s.practice.length+' 筆')+s.practice.map(line).join('');
    };
    const desc=r=>[fourActions[r.action],fourLocation(r.target),r.targetCapacity?'容額 '+r.targetCapacity:'',r.message].filter(Boolean).join(' · ');
    const details=b.rows.map((r,i)=>desc(r)===desc(a.rows[i])?'':'<div class="four-alt-item"><b>'+
      html(fourTime(r)+' '+fourTeacher(r)+' '+fourTitle(r))+'</b><div class="four-pair">'+line(desc(a.rows[i]))+line(desc(r))+'</div></div>').filter(Boolean);
    return '<details open class="four-extra"><summary>同日兩案比較 · '+details.length+' 筆不同</summary>'+
      '<div class="four-pair"><div><h4>甲案 · 已保留</h4>'+stats(a)+'</div><div><h4>乙案 · 目前草案</h4>'+stats(b)+'</div></div>'+
      details.join('')+line('換館依已排課程順序計算。日期相同但場次或包場有異動時，會清掉舊案。')+
      '<div class="four-buttons">'+fourBtn('swap-plan','切回甲案，保留乙案')+pin+fourBtn('drop-plan','結束比較')+'</div></details>';
  }

  // Check individual openings against the actual day, never treating a proposed move
  // or stop as an already released room. Candidates do not reserve one another.
  function fourRestorations(report, previous=[]) {
    if(!report || report.warning || !Array.isArray(report.schedule)) return [];
    const clean=t=>String(t||'').normalize('NFKC').toLowerCase().replace(/[\s\ufe0e\ufe0f]/g,'');
    const team=r=>[...(r.teachers||[]),...(r.obTeachers||[])].map(clean).filter(Boolean);
    const time=r=>[fourStartTime(r.startTime),fourStartTime(r.endTime)];
    const valid=([a,b])=>a!==null&&b!==null&&a<b;
    const live=report.schedule, candidates=new Map();
    const blocks=[...fourPreviewBlocks(report),...(report.roomHolds||[])];
    const add=(r,closed)=>{
      if(!r.calendarId || r.local || r.kind!=='course')return;
      const id=String(r.calendarId), found=live.filter(x=>String(x.calendarId)===id);
      if(closed && found.length)return;
      if(!closed && (!found.length||found.length!==1||found[0].kind!=='course'||found[0].local))return;
      const slot=closed?r:found[0];
      if(!closed && (r.room!==slot.room||r.startTime!==slot.startTime||r.endTime!==slot.endTime||
          clean(fourTitle(r))!==clean(fourTitle(slot))))return;
      candidates.set(id,{slot,closed});
    };
    previous.forEach(r=>add(r,false));
    (report.closedLessons||[]).forEach(r=>add(r,true));
    return [...candidates.values()].map(({slot:r,closed})=>{
      const labels=[],stop=[],when=time(r),members=team(r);
      const roomNamed=/^\s*([A-D])\s*(?:教室|館)?\s*[-－–—]/i.exec(r.courseName||'');
      if(!fourRooms.includes(r.room)||!valid(when)||r.reason||(roomNamed&&roomNamed[1].toUpperCase()!==r.room))stop.push('場次資料待核對');
      const near=(s,g)=>{const [start,end]=time(s);return !valid([start,end])||when[0]<end+g&&start<when[1]+g};
      if(blocks.some(b=>(!fourRooms.includes(b.room)||b.room===r.room)&&near(b,15)))stop.push('包場或換場間隔不足');
      for(const other of live) {
        if(other===r)continue;
        const shared=team(other).some(t=>members.includes(t));
        const sameRoom=other.room===r.room||!fourRooms.includes(other.room);
        const travel=!fourRooms.includes(other.room)||(other.room<'C')!==(r.room<'C');
        if(!(sameRoom&&near(other,15))&&!(shared&&near(other,travel?Math.max(25,report.crossVenueMinutes||0):Math.max(15,report.sameVenueMinutes||0))))continue;
        if(other.kind==='practice'&&!other.reason) labels.push('須協調練習 '+fourTeacher(other));
        else stop.push(sameRoom?'同室已有安排或換場不足':'老師撞課或跨館時間不足');
      }
      if(!members.length||r.teacherPending)labels.push('須另確認授課老師');
      if(!Number.isSafeInteger(r.capacity)||r.capacity<=0||!Number.isSafeInteger(r.enrollmentCount)||r.enrollmentCount<0||r.enrollmentCount>r.capacity)labels.push('容額或人數待核對');
      const rule=r.destinationRules?.[r.room];
      if(rule?.equipment==='unavailable'||(Number.isSafeInteger(rule?.capacity)&&rule.capacity<r.enrollmentCount))stop.push('器材或人數不符');
      else if(rule?.equipment!=='confirmed')labels.push('須核對原教室器材');
      return {slot:r,closed,free:stop.length===0,notes:[...new Set(stop.concat(labels))]};
    }).sort((a,b)=>Number(b.free)-Number(a.free)||fourSort(a.slot,b.slot));
  }
  function fourRecoveryView(state) {
    const rows=fourRestorations(state.report,state.previous);
    if(!rows.length)return '';
    return '<details class="four-extra"><summary>原時段可再評估 '+rows.filter(r=>r.free).length+' 堂 · 逐堂看復課條件</summary>'+
      line('依當日 OB 回傳的停課與前次試排待處理課程逐堂檢查。候選間未互相占位，重開前仍須確認老師、器材及人數。')+
      rows.map(({slot,closed,free,notes})=>'<div class="four-alt-item"><strong>'+html([fourTime(slot),fourLocation(slot.room),fourTitle(slot),fourTeacher(slot)].join(' · '))+'</strong>'+
        line((closed?'OB 已取消':'前次待處理，OB 場次仍在')+' · '+(free?'原時段可再評估':'先保留')+(notes.length?' · '+notes.join('、'):''))+'</div>').join('')+
        line('這裡不會恢復 OB、不發代課，也不取消自主練習。')+'</details>';
  }

  function fourRender(state) {
    const {report,view,filter,past}=state, before=view==='before';
    const plan=state.plan=planFourRooms(report,state.choices);
    const count=key=>plan.rows.filter(row=>row.action===key).length;
    const bar=['all','move','review','stop','practice'].map(key=>{
      const n=key==='all'?plan.rows.length:count(key);
      return fourBtn('filter',(key==='all'?'全日':fourActions[key])+' '+n,'',
        `class="is-${key}" data-value="${key}" aria-pressed="${filter===key}" ${n===0&&key!=='all'?'disabled':''}`);
    }).join('');
    const toggle=['after','before'].map(key=>fourBtn('view',key==='after'?'試排後':'原課表','',
      `data-value="${key}" aria-pressed="${view===key}"`)).join('');
    const blocks=fourPreviewBlocks(report).map(b=>`<span>${html(fourLocation(b.room)+'　'+fourTime(b)+'　'+fourNext(b.endTime))}</span>`);
    const pending=plan.rows.filter(row=>row.teacherPending && row.affected).length;
    const alerts=[state.note,...plan.warnings];
    if(state.recalled) alerts.push('這是先前查詢的草案。請重新查詢後再登記包場。');
    if(state.checked) alerts.push('保留原試排供比對。要改用最新課表，請重新查詢。');
    const eligible=(report.items||[]).filter(i=>i.state==='可發代課' && plan.rows.some(r=>
      r.kind==='course' && r.calendarId && r.calendarId===i.calendarId && r.teacherPending && r.action==='stay' && !r.reason));
    return `<div class="four-board">
      <div class="four-top">
        <div><div class="four-date">${html(fourDate(report.date,true))}<small>${report.demo?'範例':'查詢於 '+html(state.readAt)} · 草案</small></div>
        <div class="four-blocks">${blocks.length?fourIcon('clock')+blocks.join(''):'當日未查到已登記包場'}</div></div>
        <div class="four-buttons">${fourBtn('undo','上一步','undo',past.length?'':'disabled')}
          ${fourBtn('handoff','當日交接','list')}${fourBtn('bundle','多日交接','list','class="four-primary"')}</div>
      </div>
      ${alerts.filter(Boolean).map(a=>`<div class="four-alert">${html(a)}</div>`).join('')}
      ${fourAlternatives(state)}
      ${fourRecoveryView(state)}
      <div class="four-tools"><div role="group" aria-label="依試排結果篩選" class="four-filters">${bar}</div>
        <div class="four-switch" role="group" aria-label="課表版本">${toggle}</div></div>
      <div class="four-help">${before?'顯示原教室，切回試排後可換教室或標記擬停。':'點待確認課程，填入各教室的器材和本堂容額後即可試排。移課只列在新教室，待確認及擬停列在原教室。'}
        ${filter==='all'?'':'篩選中，空格不代表可用。'}</div>
      ${fourTable(state)}
      <div class="four-foot"><span>原時段優先，同館間隔 ${html(report.sameVenueMinutes||15)} 分鐘、跨館 ${html(report.crossVenueMinutes||25)} 分鐘。器材和容額只用於這份草案。</span>
        ${Object.keys(state.choices).length?fourBtn('reset','清除設定與指定安排','refresh'):''}</div>
      ${pending?`<div class="four-alert">${pending} 堂受影響課程尚待代課，確認老師後請再核對動線。</div>`:''}
      <details class="four-extra"><summary>可發代課 · ${eligible.length} 堂</summary>
        <p>依查詢當時的課表和包場條件列出。試排移課不會直接開放領課。</p>
        ${eligible.map(i=>`<div class="four-register-row">${html(fourLocation(i.room)+' '+fourTime(i)+'　'+i.courseName)}</div>`).join('')}</details>
      ${fourBlockControls(state)}</div>`;
  }

  function fourScroll(panel,room) {
    const table=panel.querySelector('.four-table-wrap');
    if(table) table.scrollLeft=['C','D'].includes(room)?table.scrollWidth:0;
  }
  function fourStartView(panel,state) {
    fourScroll(panel,state.report.proposal?.room||state.report.blocks?.[0]?.room);
  }
  function fourRefresh(panel,state,anchor) {
    const host=panel.querySelector('[data-course-results]');
    const old=host.querySelector('.four-table-wrap');
    const y=old?.scrollTop||0,x=old?.scrollLeft||0;
    host.innerHTML=fourRender(state);
    const table=host.querySelector('.four-table-wrap');
    if (table && old) {table.scrollTop=y; table.scrollLeft=x;}
    else if(table) fourStartView(panel,state);
    if(anchor) host.querySelector(anchor)?.focus({preventScroll:true});
  }
  function fourOpen(panel,title,body) {
    const dialog=doc.createElement('dialog');
    dialog.className='four-dialog';
    dialog.setAttribute('aria-label',title);
    dialog.innerHTML=`<div class="four-dialog-head"><h3>${html(title)}</h3>${fourBtn('close','','close','aria-label="關閉"')}</div>${body}`;
    panel.append(dialog);
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});
    dialog.showModal();
    return dialog;
  }
  function fourStudents(r) {
    return '預約 '+fourCount(r.enrollmentCount)+'　候補 '+fourCount(r.waitlistCount)+'　原容額 '+fourCount(r.capacity)+
      (r.action==='move'?'　'+r.target+' 目標容額 '+fourCount(r.targetCapacity)+'　器材'+(r.equipmentConfirmed?'已核對':'待核對'):'');
  }
  function fourDetail(panel,state,index) {
    const row=state.plan.rows[index];
    if(!row) return;
    const practice=state.plan.rows.filter(r=>row.practiceConflicts.includes(r.id));
    const choice=state.choices[row.id]||'auto';
    const attrs=val=>`data-index="${index}" data-value="${val}" aria-pressed="${choice===val}"`;
    const rooms=row.options.map(o=>`<button type="button" data-four="choice" ${attrs(o.room)} ${o.allowed?'':'disabled'}>
      <strong>${fourNames[o.room]}</strong><small>${html(o.reason||(row.target===o.room?'目前試排':'原時段可排'))}</small></button>`).join('');
    const stats=['course','special','fixed'].includes(row.kind)?`<p>${html(fourStudents(row))}</p>`:'';
    const limits=row.options.filter(o=>o.canSet).map(o=>{
      const name=html(fourNames[o.room]);
      const options=[['pending','器材待核對'],['confirmed','器材可用'],['unavailable','器材不適用']].map(([key,text])=>
        '<option value="'+key+'"'+(o.equipment===key?' selected':'')+'>'+text+'</option>').join('');
      return '<div data-four-room="'+o.room+'"><strong>'+name+'</strong><select aria-label="'+name+'器材">'+options+
        '</select><input type="number" inputmode="numeric" aria-label="'+name+'本堂上限" min="1" step="1" placeholder="人數上限" value="'+(o.capacity||'')+'"></div>';
    }).join('');
    const settings=limits?'<fieldset class="four-limits"><legend>本堂器材與人數上限</legend>'+
      '<p>請依這堂課在各教室的實際配置填寫。留白會保留待核對，設定只用於本次試排。</p>'+limits+
      '<p role="alert"></p>'+fourBtn('limits','套用並重新試排','','data-index="'+index+'"')+'</fieldset>':'';
    const changes=state.view==='before'?'<p>切回試排後即可調整。</p>':
      rooms?settings+`<h4>指定教室，其他課程會一起重排</h4><div class="four-options">${rooms}</div>
        <div class="four-buttons">${fourBtn('choice','自動安排','',attrs('auto'))}
        ${fourBtn('choice','保留待確認','',attrs('review'))}
        ${fourBtn('choice','擬停這堂','',attrs('stop')+' class="is-stop"')}</div>
        <p>只修改草案。停課、代課、練習與通知須另外處理。</p>`:'';
    const before=state.view==='before';
    fourOpen(panel,fourTitle(row),`<div class="four-info"><strong>${html(fourDate(state.report.date)+' '+fourTime(row))}</strong>
      <p>${html(fourTeacher(row))}　${html(before?fourLocation(row.room):fourMove(row))}</p>${stats}</div>
      ${row.fixedReason&&!row.message?`<p>${html(row.fixedReason)}，保留原時段。</p>`:''}
      ${!before&&row.message?`<p class="four-alert">${html(row.message)}</p>`:''}
      ${before?'':practice.map(p=>`<p>需協調練習　${html(fourTeacher(p)+' · '+fourLocation(p.room)+' '+fourTime(p))}</p>`).join('')}
      ${changes}`);
  }

  function fourChanges(state) {
    return state.plan.rows.filter(r=>r.action!=='stay').sort(fourSort);
  }
  function fourText(state) {
    const changed=fourChanges(state);
    const lines=[(state.report.demo?'【範例】':'')+fourDate(state.report.date,true)+' 調課草案'];
    for(const b of fourPreviewBlocks(state.report)) lines.push(fourLocation(b.room)+' 包場 '+fourTime(b)+'，'+fourNext(b.endTime));
    if(!changed.length) lines.push('目前沒有列入調整的場次。');
    for(const action of ['move','review','stop','practice']) {
      const rows=changed.filter(r=>r.action===action);
      if(!rows.length) continue;
      lines.push('', '【'+fourActions[action]+'】');
      for(const r of rows) {
        const details=[fourTime(r),fourTeacher(r),fourTitle(r),fourMove(r)];
        if(['course','special','fixed'].includes(r.kind)) details.push(fourStudents(r));
        if(r.message) details.push(r.message);
        lines.push(details.join('｜'));
      }
    }
    lines.push('',...state.plan.warnings,'以上為試排，尚未變更課表或通知老師。');
    return lines.join('\n');
  }
  function fourCsv(state) {
    const rows=[['試排日期','時段','原教室','安排','擬移至','課程','授課','預約','候補','原容額','目標容額','器材','OB 場次','備註']];
    for(const b of fourPreviewBlocks(state.report)) rows.push([state.report.date,fourTime(b),fourLocation(b.room),
      b.temporary?'包場試排':'已登記包場','','','','','','','',fourNext(b.endTime)]);
    for(const r of [...state.plan.rows].sort(fourSort)) rows.push([state.report.date,fourTime(r),fourLocation(r.room),fourActions[r.action],
      r.action==='move'?fourLocation(r.target):'',fourTitle(r),fourTeacher(r),fourCount(r.enrollmentCount),fourCount(r.waitlistCount),
      fourCount(r.capacity),r.targetCapacity||'',r.equipmentConfirmed?'已核對':'',r.calendarId||'',r.message]);
    const field=v=>{
      const t=String(v??'').replace(/[\r\n\t]/g,' ');
      return '"'+(/^[\s\u0000-\u001f]*[=+@-]/.test(t)?"'":'')+t.replace(/"/g,'""')+'"';
    };
    const link=doc.createElement('a');
    link.href=root.URL.createObjectURL(new Blob(['\ufeff',rows.map(row=>row.map(field).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
    link.download=(state.report.demo?'範例-':'')+'調課草案-'+state.report.date.replace(/\D/g,'')+'.csv';
    link.click();
    root.setTimeout(()=>root.URL.revokeObjectURL(link.href),30000);
  }
  // Create copyable drafts only. Never infer that an OB change was made or that anyone was notified.
  function buildFourHandoff(states) {
    const clean=value=>String(value??'').replace(/[\r\n\t]+/g,' ').trim();
    const sensitive=t=>/(?:https?:\/\/|[\w.+-]+@[\w.-]+\.\w+|[A-Z][12]\d{8}|(?:\d[\s()-]*){8}|身分證|電話|住址|編號|(?:class|calendar)\s*id)/i.test(t);
    const teacherName=t=>t&&!sensitive(t)&&!/[、,，|｜\n\r]|請假|待代|待定|待確認|待核對|未定|未指派|未指定|未安排|未確認|未確定|未知|不明|^老師$|^代課$|^自主練習$|^[-—?？]+$|^(?:null|undefined|tba|tbd|n\/a|\d+)$/i.test(t);
    const decisionDays=[], overview=[], notes=new Map();
    const byDate=new Map();
    for(const state of states||[]) {
      if(!state?.report?.date || !state.plan?.rows) continue;
      byDate.set(state.report.date.replaceAll('-','/'),state);
    }
    const ordered=[...byDate.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([,s])=>s);
    const sample=ordered.some(s=>s.report.demo)?'【範例】':'';
    const days=ordered.map(state=>{
      const {report,plan,checks}=state;
      const date=report.date, heading=sample+fourDate(date,true);
      const blocks=fourPreviewBlocks(report).map(b=>fourLocation(b.room)+(b.temporary?' 試排包場 ':' 包場 ')+fourTime(b)+'，'+fourNext(b.endTime));
      const warnings=[...new Set([state.note,...(plan.warnings||[])].filter(Boolean).map(clean))];
      const readAt=clean(state.readAt), checkedAt=clean(state.checkedAt);
      const changes=fourChanges(state);
      const attempted=!!state.checked||!!checkedAt||Array.isArray(checks);
      const complete=Array.isArray(checks)&&checks.length===changes.length;
      if(attempted&&!complete) warnings.push('核對結果不完整，請重新核對 OB。');
      if(state.recalled&&!attempted) warnings.push('這是先前查詢的草案，請核對最新課表。');
      const decisions=[], summary=[];
      const rows=changes.map((r,i)=>{
        const {action}=r, practice=action==='practice';
        const source=(r.teachers||[]).length?r.teachers:[r.substituteTeacher||(!r.teacherPending&&r.originalTeacher)||''];
        const names=source.filter(t=>!(r.teacherPending||r.substituteTeacher)||clean(t)!==clean(r.originalTeacher)||clean(t)===clean(r.substituteTeacher));
        const people=[...new Set(names.map(clean).filter(teacherName))];
        const time=fourTime(r), route=fourMove(r), teacher=fourTeacher(r);
        const title=fourTitle(r), students=['course','fixed','special'].includes(r.kind)?fourStudents(r):'';
        const reason=clean(r.message||r.reason);
        const result=complete?checks[i]:null;
        const check=clean(result?.text)||(attempted?'需重新核對':'尚未核對 OB');
        const decision=action==='stop'||(action==='review'&&['course','special','fixed'].includes(r.kind)&&!r.reason);
        const hasPractice=!!r.practiceConflicts?.length;
        const validTeam=people.length>0&&names.every(t=>teacherName(clean(t)))&&!r.teacherPending;
        const movable=action==='move'&&r.kind==='course'&&!hasPractice&&!!r.target&&r.room!==r.target&&r.equipmentConfirmed===true&&
          Number.isSafeInteger(r.targetCapacity)&&r.targetCapacity>0&&Number.isSafeInteger(r.enrollmentCount)&&r.enrollmentCount>=0&&r.enrollmentCount<=r.targetCapacity;
        const match=movable&&validTeam&&result?.match===true;
        const pending=!match;
        const line=[time,teacher,title,route,students,reason,check].filter(Boolean);
        summary.push('【'+fourActions[action]+'】'+line.join('｜'));
        // Only include purpose-specific fields in each message. Free-form notes and OB details stay internal.
        const publicTitle=sensitive(title)||/[\r\n]|人數|預約|候補|內部|備註/.test(title)||
          [...people,clean(r.originalTeacher)].some(t=>t&&title.includes(t))?'課程':title;
        if(decision) {
          const display=people.length?people.join('、')+(r.substituteTeacher?' 代課':''):'';
          const absent=clean(r.originalTeacher);
          const staff=r.teacherPending?[display,teacherName(absent)?absent+' 請假':'','待代課'].filter(Boolean).join('、'):display;
          const choice=action==='stop'?'擬停這一堂':r.kind!=='course'?'需另行安排':
            !r.options?.length?'課程安排待確認':r.options.some(o=>o.allowed)?'請確認保留或停一次':
            r.options.some(o=>o.canSet)?'先核對 '+r.options.filter(o=>o.canSet).map(o=>o.room+' '+o.reason).join('、'):'原時段無空教室，請確認是否停這一堂';
          decisions.push([time,route,staff,publicTitle,students,choice].filter(Boolean).join('｜'));
        }
        if(validTeam&&!r.reason&&((movable&&(!attempted||match))||(practice&&r.kind==='practice'&&!r.waitlisted))) {
          const text=practice?fourDate(date)+' '+time+' '+route+' 的自主練習碰到排課，預計需要調整，後續安排會再通知。':
            fourDate(date)+' '+time+' '+publicTitle+' 預計由'+fourLocation(r.room)+'改到'+fourLocation(r.target)+'，時間不變。';
          for(const name of people) {
            if(!notes.has(name)) notes.set(name,[]);
            notes.get(name).push(text);
          }
        }
        return {action,teacher,time,title,route,students,reason,check,match,pending,decision,practice,people};
      });
      if(decisions.length) decisionDays.push([fourDate(date,true),...blocks,...decisions].join('\n'));
      const audit=[readAt?'查詢 '+readAt:'',checkedAt?'核對 '+checkedAt:''].filter(Boolean).join('，');
      overview.push([heading+' 調課草案',audit,...blocks,...warnings,...(summary.length?summary:['當日沒有列入調整的場次。'])].filter(Boolean).join('\n'));
      return {date,heading,blocks,warnings,readAt,checkedAt,rows};
    });
    const decisionText=decisionDays.length?sample+'雪莉，這幾堂想請妳確認怎麼安排。\n\n'+decisionDays.join('\n\n'):'';
    const teacherDrafts=[...notes].map(([name,lines])=>({name,count:lines.length,
      text:sample+name+(name.endsWith('老師')?'':' 老師')+'好，先跟你說一下預計的調整。\n'+lines.join('\n')}));
    const overviewText=overview.length?overview.join('\n\n')+'\n\n以上為試排，尚未變更課表或通知老師。':'';
    return {days,decisionText,teacherDrafts,overviewText};
  }


  // Render the selected in-memory drafts only. Inline strings never become formula cells.
  async function buildFourWorkbook(states,model) {
    if(!root.JSZip) throw new Error('Excel 元件尚未載入，請重新整理後再試。');
    const key=date=>String(date||'').replaceAll('/','-');
    const byDate=new Map(states.map(s=>[key(s.report.date),s]));
    const days=[...(model.days||[])].sort((a,b)=>key(a.date).localeCompare(key(b.date)));
    if(!days.length||byDate.size!==states.length||days.length!==states.length||
      new Set(days.map(d=>key(d.date))).size!==days.length||
      days.some(d=>!/^\d{4}-\d{2}-\d{2}$/.test(key(d.date))||!byDate.get(key(d.date))?.plan?.rows)) {
      throw new Error('交接日期不完整，請重新選擇要匯出的日期。');
    }
    const zip=new root.JSZip();
    const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    const rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const pkg='http://schemas.openxmlformats.org/package/2006';
    const write=(name,xml)=>zip.file(name,'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+xml);
    const cellText=value=>{
      const str=String(value??'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]/gu,' ');
      if(str.length>32767) throw new Error('單格交接內容過長，請分日檢查。');
      return html(str.replace(/_x(?=[0-9a-f]{4}_)/gi,'_x005F_x'));
    };
    const names=['交接清單',...days.map(d=>key(d.date))];
    const list=(make)=>names.map((name,i)=>make(name,i+1)).join('');
    const sheetPath=i=>`worksheets/sheet${i}.xml`;
    const link=(i,type,target)=>`<Relationship Id="rId${i}" Type="${rel}/${type}" Target="${target}"/>`;
    write('_rels/.rels',`<Relationships xmlns="${pkg}/relationships">${link(1,'officeDocument','xl/workbook.xml')}</Relationships>`);
    write('xl/_rels/workbook.xml.rels',`<Relationships xmlns="${pkg}/relationships">`+
      list((_,i)=>link(i,'worksheet',sheetPath(i)))+link(names.length+1,'styles','styles.xml')+'</Relationships>');
    const part=(file,type)=>`<Override PartName="/xl/${file}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${type}+xml"/>`;
    write('[Content_Types].xml',`<Types xmlns="${pkg}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>`+
      '<Default Extension="xml" ContentType="application/xml"/>'+part('workbook.xml','sheet.main')+part('styles.xml','styles')+
      list((_,i)=>part(sheetPath(i),'worksheet'))+'</Types>');
    write('xl/workbook.xml',`<workbook xmlns="${ns}" xmlns:r="${rel}"><bookViews><workbookView/></bookViews><sheets>`+
      list((name,i)=>`<sheet name="${name}" sheetId="${i}" r:id="rId${i}"/>`)+'</sheets><definedNames>'+
      list((name,i)=>`<definedName name="_xlnm.Print_Titles" localSheetId="${i-1}">'${name}'!$1:$3</definedName>`)+
      '</definedNames></workbook>');
    // Fonts, fills and alignment for ordinary rows, headings and each type of change.
    const styles=[
      ['34493F','FFFFFF'],['FFFFFF','486557',15],['52665A','F3F5F0'],['304D40','DDE9E0',11,true],
      ['3C5F50','F0F5F1',11,true],['175A49','DCF1E8',10],['873C46','F8E4E6',10],['875011','FFF0D5',10],
      ['664A81','F0E9F8',10],['75552A','F5EADA',10],['34493F','F8F9F7']
    ];
    const actionStyle={move:5,stop:6,review:7,practice:8,block:9};
    const fonts=styles.map(([color,,bold])=>`<font>${bold?'<b/>':''}<sz val="${bold||10}"/><color rgb="FF${color}"/><name val="Microsoft JhengHei"/></font>`);
    const fills=styles.map(([,fill])=>`<fill><patternFill patternType="solid"><fgColor rgb="FF${fill}"/><bgColor indexed="64"/></patternFill></fill>`);
    const cells=styles.map((s,i)=>`<xf numFmtId="0" fontId="${i}" fillId="${i+2}" borderId="1" xfId="0" applyFont="1" applyFill="1" applyAlignment="1" applyBorder="1">`+
      `<alignment vertical="center" horizontal="${s[3]?'center':'left'}" wrapText="1" indent="${s[3]?0:1}"/></xf>`);
    const borders=['left','right','top','bottom'].map(k=>`<${k} style="thin"><color rgb="FFDDDED8"/></${k}>`).join('');
    write('xl/styles.xml',`<styleSheet xmlns="${ns}"><fonts count="${fonts.length}">${fonts.join('')}</fonts>`+
      `<fills count="${fills.length+2}"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${fills.join('')}</fills>`+
      `<borders count="2"><border/><border>${borders}<diagonal/></border></borders>`+
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'+
      `<cellXfs count="${cells.length}">${cells.join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`);

    function sheet(number,widths,title,note,headers,items) {
      const last=String.fromCharCode(64+widths.length), merges=[];
      const cols=widths.map((w,i)=>`<col min="${i+1}" max="${i+1}" width="${w}" customWidth="1"/>`).join('');
      const rows=[[[title,1]],[[note,2]],headers.map(s=>[s,3]),...items];
      const data=rows.map((fields,index)=>{
        const n=index+1,merged=fields.length===1;
        if(merged) merges.push(`<mergeCell ref="A${n}:${last}${n}"/>`);
        let lines=1;
        const content=fields.map(([text,style],j)=>{
          const width=(merged?widths.reduce((a,b)=>a+b):widths[j])-4;
          const wrap=String(text||'').split('\n').reduce((k,line)=>k+Math.max(1,
            Math.ceil(line.replace(/[^\x00-\x7f]/g,'xx').length/width)),0);
          lines=Math.max(lines,wrap);
          return `<c r="${String.fromCharCode(65+j)}${n}" s="${style??(n%2?10:0)}" t="inlineStr"><is><t xml:space="preserve">${cellText(text)}</t></is></c>`;
        }).join('');
        return `<row r="${n}" ht="${n===1?35:Math.min(409,Math.max(28,lines*16+10))}" customHeight="1">${content}</row>`;
      }).join('');
      const filter=number===1&&items.length&&items[0].length>1?`<autoFilter ref="A3:${last}${rows.length}"/>`:'';
      write('xl/'+sheetPath(number),`<worksheet xmlns="${ns}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>`+
        `<dimension ref="A1:${last}${rows.length}"/><sheetViews><sheetView showGridLines="0" workbookViewId="0">`+
        '<pane ySplit="3" topLeftCell="A4" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'+
        `<cols>${cols}</cols><sheetData>${data}</sheetData>${filter}<mergeCells count="${merges.length}">${merges.join('')}</mergeCells>`+
        '<printOptions horizontalCentered="1"/><pageMargins left="0.3" right="0.3" top="0.5" bottom="0.5" header="0.2" footer="0.2"/>'+
        '<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>'+
        '<headerFooter><oddFooter>&amp;LSherry Aerial　調課草案&amp;R&amp;P / &amp;N</oddFooter></headerFooter></worksheet>');
    }
    const changes=[],demo=states.some(s=>s.report.demo)?'範例 · ':'';
    days.forEach((day,index)=>{
      const state=byDate.get(key(day.date)), entries=new Map(),loose=[];
      const dayTitle=fourDate(day.date,true);
      for(const r of day.rows) {
        const stage=r.practice?'練習待協調':fourActions[r.action]+(r.decision?' · 待裁決':r.pending?' · 待核對':' · 已核對');
        changes.push([[dayTitle],[r.time],[stage,actionStyle[r.action]],[r.teacher],[r.title],[r.route],
          [r.students],[r.check||'尚未核對',r.match?5:7],[r.reason]]);
      }
      const add=(item,room,text,style)=>{
        const a=fourStartTime(item.startTime),b=fourStartTime(item.endTime);
        if(!fourRooms.includes(room)||a===null||b===null||b<=a){
          loose.push([[['待核對',fourLocation(room),text].join('　'),7]]);
          return;
        }
        if(!entries.has(item.startTime)) entries.set(item.startTime,[[],[],[],[]]);
        entries.get(item.startTime)[fourRooms.indexOf(room)].push([text,style]);
      };
      for(const b of fourPreviewBlocks(state.report)) {
        add(b,b.room,[b.temporary?'包場試排':'已登記包場',fourTime(b),fourNext(b.endTime)].join('\n'),9);
      }
      for(const r of [...state.plan.rows].sort(fourSort)) {
        const move=r.action==='move';
        const tag=move?'移課 · 原'+fourLocation(r.room):r.action==='stay'?'':fourActions[r.action];
        const parts=[tag,fourTime(r),fourTitle(r),fourTeacher(r)];
        if(['course','special','fixed'].includes(r.kind)) parts.push(fourStudents(r));
        if(r.practiceConflicts?.length) parts.push('先協調自主練習');
        if(r.action==='review'||r.action==='stop') parts.push(r.message);
        add(r,move?r.target:r.room,parts.filter(Boolean).join('\n'),actionStyle[r.action]);
      }
      const rows=[];
      for(const time of [...entries.keys()].sort()) {
        const columns=entries.get(time);
        for(let n=0;n<Math.max(...columns.map(c=>c.length));n++) {
          rows.push([[time,4],...columns.map(c=>c[n]||[''])]);
        }
      }
      rows.push(...loose);
      if(!rows.length) rows.push([['當日無可列場次，請核對查詢結果。',7]]);
      for(const warning of day.warnings||[]) rows.push([[warning,7]]);
      sheet(index+2,[12,34,34,34,34],`${demo}四館調課草案　${dayTitle}`,
        [day.readAt&&'查詢 '+day.readAt,day.checkedAt&&'OB 核對 '+day.checkedAt,'依開始時間列出。移課只列新教室，空白不代表可排課。'].filter(Boolean).join('　'),
        ['開始',...fourRooms.map(fourLocation)],rows);
    });
    sheet(1,[23,17,16,19,24,23,23,29,28],`${demo}調課草案　交接清單　${days.length} 天 · ${changes.length} 筆異動`,
      '僅供內部確認，未修改課表或通知老師。各日分頁為全日試排，請另核對器材、容額及練習安排。',
      ['課程日期','時段','安排與待辦','授課或練習','課程','教室安排','預約及容額','OB 核對','備註'],
      changes.length?changes:[[['目前草案無異動，請查看各日分頁。',2]]]);
    return zip.generateAsync({type:'uint8array',compression:'DEFLATE'});
  }


  function fourCheckView(state) {
    const diff=state.checks;
    if(!state.checked) return '';
    if(!Array.isArray(diff)) return '<p>尚無有效的核對結果，請重新核對 OB。</p>';
    return `<h4>${state.report.demo?'範例比對':'核對結果'} · ${html(state.checkedAt)} · ${diff.filter(d=>d.match).length} / ${diff.length} 相符</h4>`+
      diff.map(d=>`<div class="four-diff"><span>${html(d.label)}</span><strong class="${d.match?'is-matched':''}">${html(d.text)}</strong></div>`).join('')+
      '<p>依原場次編號核對，不會修改資料。比對目標容額。器材與停課請另確認。</p>';
  }

  function fourBundle(panel,state) {
    const days=[...fourState(panel).days.values()].filter(s=>!!s.report.demo===!!state.report.demo)
      .sort((a,b)=>a.report.date.localeCompare(b.report.date));
    const selected=new Set(days.filter(s=>!s.needsReload));
    const dialog=fourOpen(panel,'多日交接',`<div class="four-pack">
      <div class="four-buttons" role="group" aria-label="選擇交接日期">${days.map((s,i)=>
        `<button type="button" data-batch-day="${i}" aria-pressed="${selected.has(s)}" ${s.needsReload?'disabled':''}>${html(fourDate(s.report.date))}${s.needsReload?' 請重查':''}</button>`).join('')}</div>
      <p>只整理這次登入查過的日期。登出或重整前請先下載，草稿不會自動傳送。</p>
      <div class="four-buttons four-sections" role="group" aria-label="交接內容">
        <button type="button" data-batch-tab="days" aria-pressed="true">每日異動</button>
        <button type="button" data-batch-tab="decision" aria-pressed="false">給雪莉</button>
        <button type="button" data-batch-tab="teacher" aria-pressed="false">給各老師</button>
      </div>
      <div data-batch-view></div>
      <div role="status" data-batch-status></div>
      <div class="four-buttons four-pack-actions">
        <button type="button" data-batch-copy>${fourIcon('copy')}複製文字</button>
        <button type="button" class="four-primary" data-batch-xlsx>${fourIcon('download')}下載 Excel</button>
      </div></div>`);
    dialog.classList.add('four-bundle');
    const get=sel=>dialog.querySelector(sel);
    const view=get('[data-batch-view]'), status=get('[data-batch-status]');
    const download=get('[data-batch-xlsx]'), copy=get('[data-batch-copy]');
    let tab='days', teacher='', model, picked, text='', busy=false;
    function render() {
      status.textContent='';
      picked=days.filter(s=>selected.has(s));
      model=buildFourHandoff(picked);
      const drafts=model.teacherDrafts;
      const draft=drafts.find(d=>d.name===teacher)||drafts[0];
      teacher=draft?.name||'';
      text=tab==='decision'?model.decisionText:tab==='teacher'?draft?.text||'':model.overviewText;
      copy.disabled=!text;
      download.disabled=!picked.length||busy;
      if(!picked.length) {view.textContent='請選擇至少一天。';return;}
      if(tab==='days') {
        view.innerHTML=model.days.map(day=>`<section>
          <h4>${html(day.heading)}<small>${day.rows.length} 筆${day.checkedAt?' · '+html(day.checkedAt)+' 核對':''}</small></h4>
          ${day.blocks.map(b=>`<p>${html(b)}</p>`).join('')}
          ${day.warnings.map(w=>`<p class="four-alert">${html(w)}</p>`).join('')}
          ${day.rows.map(r=>`<div class="four-entry">
            <strong>${html(r.time)}</strong><div><b>${html([r.teacher,r.title].filter(Boolean).join(' · '))}</b>
            <span>${html([r.students,r.reason].filter(Boolean).join(' · '))}</span></div>
            <div><b>${html(fourActions[r.action]+' · '+r.route)}</b><span class="${r.match?'is-matched':''}">${html(r.check)}</span></div>
          </div>`).join('')||'<p>當日沒有需要調整的場次。</p>'}</section>`).join('');
      } else {
        const people=tab==='teacher'&&draft?`<label>收件老師<select data-batch-person>${drafts.map((d,i)=>
          `<option value="${i}" ${d===draft?'selected':''}>${html(d.name)}（${d.count} 筆）</option>`).join('')}</select></label>`:'';
        view.innerHTML=text?people+`<textarea readonly aria-label="訊息草稿">${html(text)}</textarea>`:
          tab==='teacher'?'目前沒有可整理的個別訊息。請先核對有疑問的場次。':'這幾天沒有需要雪莉決定的課。';
      }
    }
    dialog.addEventListener('change',e=>{
      if(e.target.matches('[data-batch-person]')) {
        teacher=model.teacherDrafts[Number(e.target.value)]?.name;
        render();get('[data-batch-person]')?.focus({preventScroll:true});
      }
    });
    dialog.addEventListener('click',async e=>{
      const btn=e.target.closest('button');
      if(!btn||btn.disabled) return;
      const {batchDay,batchTab}=btn.dataset;
      if(batchDay!=null) {
        const s=days[Number(batchDay)];
        if(!s||s.needsReload) return;
        if(selected.has(s)) selected.delete(s);else selected.add(s);
        btn.setAttribute('aria-pressed',String(selected.has(s)));render();
      } else if(batchTab) {
        tab=batchTab;
        for(const b of dialog.querySelectorAll('[data-batch-tab]')) b.setAttribute('aria-pressed',String(b===btn));
        render();
      } else if(btn===copy&&text) {
        const value=text;
        try {
          await root.navigator.clipboard.writeText(value);
          if(dialog.open&&value===text) status.textContent='已複製，尚未傳送。';
        } catch {
          if(!dialog.open||value!==text) return;
          const box=get('textarea')||doc.createElement('textarea');
          if(!box.isConnected) {box.readOnly=true;box.value=value;status.replaceChildren(box);}
          box.focus();box.select();status.append('已選取全文，請按複製。');
        }
      } else if(btn===download&&picked.length&&!busy) {
        busy=true;download.disabled=true;status.textContent='整理每日課表中…';
        const pack=model;
        try {
          const bytes=await buildFourWorkbook(picked,pack);
          if(!dialog.open||!dialog.isConnected||pack!==model||fourSnapshot(panel)!==state) return;
          const link=doc.createElement('a');
          const dates=pack.days.map(d=>d.date.replace(/\D/g,''));
          link.href=root.URL.createObjectURL(new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
          link.download=(state.report.demo?'範例-':'')+'四館調課-'+dates[0]+(dates.length>1?'至'+dates.at(-1):'')+'.xlsx';
          dialog.append(link);link.click();link.remove();
          root.setTimeout(()=>root.URL.revokeObjectURL(link.href),30000);
          status.textContent='已產生 '+dates.length+' 天的 Excel。';
        } catch(error) {status.textContent=error.message||'無法產生 Excel，請稍後再試。';}
        finally {busy=false;download.disabled=!picked.length;}
      }
    });
    render();
  }

  function fourHandoff(panel,state) {
    fourOpen(panel,'當日交接草案',`<p>包含當日所有變更，無論目前篩選哪一種。只供確認，不會傳送。</p>
      <textarea readonly aria-label="交接草案">${html(fourText(state))}</textarea>
      <div class="four-buttons">${fourBtn('copy','複製文字','copy','class="four-primary"')}${fourBtn('csv','下載全日 CSV','download')}
      ${fourBtn('compare',state.report.demo?'模擬核對 OB':'重新核對 OB','refresh',fourChanges(state).length?'':'disabled')}</div>
      <div data-four-copy role="status"></div><div data-four-compare role="status">${fourCheckView(state)}</div>`);
  }


  function compareFourRooms(state,fresh) {
    const normalized=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/\s+/g,'');
    const teachers=r=>(r.teachers||[]).map(normalized).sort().join('|');
    if(!fresh||fresh.warning||!Array.isArray(fresh.schedule)||fresh.date!==state.report.date) {
      throw new Error(fresh?.warning||'無法取得同一天的完整課表，請稍後再核對。');
    }
    const occupiedRows=new Set(planFourRooms(fresh).rows.filter(r=>r.affected).map(r=>r.id));
    return fourChanges(state).map(row=>{
      const label=[row.startTime,fourTeacher(row),fourTitle(row)].join(' · ');
      const status=(text,match=false)=>({label,text,match});
      if(row.action==='practice'||row.action==='review'||row.local||!row.calendarId) return status('需人工確認');
      const hits=fresh.schedule.filter(r=>!r.local && String(r.calendarId)===String(row.calendarId));
      if(!hits.length) return status('找不到原場次，請核對是否已取消或另建');
      if(hits.length>1) return status('場次重複，請核對');
      const now=hits[0];
      const actual={...now,courseName:now.obCourseName??now.courseName,teachers:now.obTeachers??now.teachers};
      if(row.action==='stop') return status('原場次仍在，請確認停課安排');
      const changed=[];
      if([row,now].some(r=>!Number.isSafeInteger(r.capacity)||r.capacity<=0||
        ![r.enrollmentCount,r.waitlistCount].every(n=>Number.isSafeInteger(n)&&n>=0))) changed.push('預約、候補或容額資料不完整');
      if(now.room!==row.target) changed.push('目前在'+fourLocation(now.room));
      const prefix=/^\s*([A-D])\s*(?:教室|館)?\s*[-－–—]/i.exec(actual.courseName||'');
      if(prefix&&prefix[1].toUpperCase()!==now.room) changed.push('課名與教室代號不同');
      if(now.startTime!==row.startTime||now.endTime!==row.endTime) changed.push('時間 '+fourTime(now));
      if(normalized(fourTitle(row))!==normalized(fourTitle(actual))||now.kind!==row.kind) changed.push('課別或難度有變');
      const registered = now.registeredTitle ? {...now, courseName:now.registeredTitle} : now;
      if (normalized(fourTitle(registered)) !== normalized(fourTitle(actual))) changed.push('教室登記課別與 OB 不同');
      if (teachers(now) !== teachers(actual)) changed.push('教室登記老師與 OB 不同');
      if(row.teacherPending||now.teacherPending||!teachers(row)||teachers(row)!==teachers(actual)) changed.push('老師待核對');
      if(now.reason) changed.push(now.reason);
      if(occupiedRows.has(now.id) && !now.reason) changed.push('包場或場次資料待核對');
      if(!row.equipmentConfirmed||!Number.isSafeInteger(row.targetCapacity)||row.targetCapacity<=0) changed.push('目標教室器材或容額待核對');
      else if(now.capacity!==row.targetCapacity) changed.push('容額 '+fourCount(now.capacity)+'，目標 '+row.targetCapacity);
      if(now.enrollmentCount!==row.enrollmentCount||now.waitlistCount!==row.waitlistCount) changed.push('預約或候補有變');
      if(now.enrollmentCount!=null&&now.capacity!=null&&now.enrollmentCount>now.capacity) changed.push('預約超過容額');
      const overlap=fresh.schedule.some(other=>{
        if(other===now) return false;
        const team=(other.obTeachers??other.teachers??[]).concat(other.teachers||[]).map(normalized);
        const shared=actual.teachers?.some(t=>team.includes(normalized(t)));
        if(other.room&&other.room!==now.room&&!shared) return false;
        const cross=shared && (!other.room || (other.room<'C')!==(now.room<'C'));
        const gap=cross?(fresh.crossVenueMinutes||25):15;
        const [a,b,c,d]=[now.startTime,now.endTime,other.startTime,other.endTime].map(fourStartTime);
        return a==null||b==null||c==null||d==null||a>=b||c>=d||(a<d+gap && c<b+gap);
      });
      if(overlap) changed.push('教室或老師的前後場次需核對');
      if(row.practiceConflicts.length) changed.push('請另外確認練習');
      return changed.length?status(changed.join('、')):status(fourLocation(row.target)+' · 時段、課名、老師、目標容額相符',true);
    });
  }
  async function fourCompare(panel,state,button,dialog) {
    const out=dialog.querySelector('[data-four-compare]');
    state.checked=true;
    state.checks=null;
    state.checkedAt='';
    fourRefresh(panel,state);
    out.textContent='讀取當日課表中…';
    button.disabled=true;
    try {
      const report=await api.callApi('getClassroomCourseTool',{tool:'roomRentalPlan',date:state.values.date});
      if(!dialog.open||!dialog.isConnected||fourSnapshot(panel)!==state) return;
      const diff=compareFourRooms(state,report);
      state.note='';
      state.checks=diff;
      state.checkedAt=new Date().toLocaleTimeString('zh-TW',{timeZone:'Asia/Taipei',hour12:false,hour:'2-digit',minute:'2-digit'});
      fourRefresh(panel,state);
      out.innerHTML=fourCheckView(state);
    } catch(error) {
      out.textContent=error.message||'核對未完成，請稍後再試。';
    } finally {button.disabled=false;}
  }
  async function fourClick(panel,button) {
    const {four:op,value}=button.dataset;
    const work=fourState(panel);
    const dialog=button.closest('dialog');
    if(op==='close') {dialog?.close();return;}
    if(op==='day') {
      const next=work.days.get(button.dataset.date);
      if(!next||next===work.active) return;
      if(next.needsReload) {fourNote(panel,'該日查詢未完成，請重新查詢。');return;}
      clearResult(panel);
      for(const input of panel.querySelectorAll('[data-course-field]')) input.value=next.values[input.dataset.courseField]||'';
      work.active=next;
      next.recalled=true;
      results.set(panel,next.report);
      fourDays(panel);
      fourRefresh(panel,next);
      return;
    }
    const state=fourSnapshot(panel);
    if(!state) return;
    const step=state.past;
    if(op==='priority'){
      if(!state.saved)state.saved={choices:state.choices,plan:state.plan};
      step.push(state.choices);if(step.length>60)step.shift();
      state.choices={...state.choices,$sameRoom:!state.choices.$sameRoom};
      state.filter='all';state.view='after';state.checks=null;state.checkedAt='';
      state.note=(state.choices.$sameRoom?'連堂同室優先':'同館優先')+'，保留原時段、指定教室和擬停決定。';
      fourRefresh(panel,state);return;
    }
    if(['pin-plan','swap-plan','drop-plan'].includes(op)) {
      if(op==='pin-plan'&&state.saved&&!root.confirm('以目前草案取代甲案？'))return;
      if(op==='swap-plan'&&state.saved) {
        const saved=state.saved;
        state.saved={choices:state.choices,plan:state.plan};
        state.choices=saved.choices;
        step.push(state.saved.choices);
        if(step.length>60)step.shift();
        state.checks=null;state.checkedAt='';state.filter='all';state.view='after';
        state.note='已切換草案，請重新核對 OB。';
      } else if(op==='pin-plan')state.saved={choices:state.choices,plan:state.plan};
      else if(op==='drop-plan')state.saved=null;
      fourRefresh(panel,state);return;
    }
    if(op==='venue') return fourScroll(panel,value);
    if(op==='detail') return fourDetail(panel,state,Number(button.dataset.index));
    if(op==='bundle') return fourBundle(panel,state);
    if(op==='handoff') return fourHandoff(panel,state);
    if(op==='compare') return fourCompare(panel,state,button,dialog);
    if(op==='csv') return fourCsv(state);
    if(op==='copy') {
      const box=dialog.querySelector('textarea');
      const note=dialog.querySelector('[data-four-copy]');
      try {await root.navigator.clipboard.writeText(box.value); note.textContent='已複製草案。';}
      catch {box.focus(); box.select(); note.textContent='已選取全文，請按複製。';}
      return;
    }
    let focus='';
    if(op==='filter'||op==='view') {
      state[op]=value;
      focus=`[data-four="${op}"][aria-pressed="true"]`;
    } else {
      if(op==='undo') {
        if(!step.length) return;
        state.choices=step.pop();
      } else if(op==='choice'||op==='reset'||op==='limits') {
        const next=Object.assign(Object.create(null),state.choices);
        if(op==='limits') {
          const index=Number(button.dataset.index), row=state.plan.rows[index];
          if(!row?.options.length||state.view!=='after'||!dialog?.open) return;
          const rules=Object.create(null);
          for(const field of dialog.querySelectorAll('[data-four-room]')) {
            const room=field.dataset.fourRoom;
            if(!row.options.some(o=>o.canSet&&o.room===room)) return;
            const input=field.querySelector('input'), capacity=input.value===''?null:Number(input.value);
            if(!input.checkValidity()||(capacity!==null&&(!Number.isSafeInteger(capacity)||capacity<1))) {
              dialog.querySelector('[role="alert"]').textContent='人數上限請填正整數，尚未核對可留白。';
              input.focus();
              return;
            }
            rules[room]={capacity,equipment:field.querySelector('select').value};
          }
          next['$limits:'+row.id]=rules;
          dialog.close();
          focus='[data-four="detail"][data-index="'+index+'"]';
        } else if(op==='choice') {
          const index=Number(button.dataset.index), row=state.plan.rows[index];
          if(!row?.options.length || state.view!=='after'||!dialog?.open) return;
          if(!['auto','stop','review'].includes(value)&&!row.options.some(o=>o.room===value&&o.allowed)) return;
          dialog.close();
          if((next[row.id]||'auto')===value) return;
          if(value==='auto') delete next[row.id]; else next[row.id]=value;
          focus=`[data-four="detail"][data-index="${index}"]`;
        }
        step.push(state.choices);
        if(step.length>60) step.shift();
        state.choices=op==='reset'?Object.create(null):next;
      } else return;
      state.view='after';
      state.filter='all';
      state.note=state.checked?'試排已調整，請重新核對 OB。':'';
      state.checks=null;
      state.checkedAt='';
    }
    fourRefresh(panel,state,focus);
    if(focus && op==='choice') panel.querySelector(focus)?.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  function fourClear(panel) {
    if(panel.dataset.courseTool!=='roomRentalPlan') return;
    panel.querySelector('dialog.four-dialog')?.close();
    const work=fourState(panel);
    work.active=null;
    fourDays(panel);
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
    if(!report||report.warning||report.demo) return;
    const draft=fourSnapshot(panel);
    if(Array.isArray(report.schedule) && (!draft||draft.recalled||draft.checked)) return;
    const block = enabled ? report?.proposal : report?.blocks[Number(button.dataset.blockIndex)];
    if (!block || (!enabled && !block.sources.includes('教室登記'))) return;
    if(!root.confirm((enabled?'確定要在教室系統登記包場？':'確定要撤銷這筆教室包場？')+'\n'+
      block.date+' '+fourLocation(block.room)+' '+fourTime(block)+'\n會影響可安排的時段，不會更改 OB。')) return;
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
    fourClear(panel);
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
    fourClear(panel);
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
        if(tool==='roomRentalPlan') {
          if(!values.date) throw new Error('請先選擇課程日期。');
          if(values.room && (fourStartTime(values.startTime)===null || fourStartTime(values.endTime)===null ||
              values.endTime<=values.startTime)) throw new Error('包場須在同一天，結束時間須晚於開始時間。');
        }
        if (tool==='obCompare') {
          payload.calendarId=values.calendarId || values.candidate;
          payload.recordType=panel.dataset.recordType;payload.recordId=panel.dataset.recordId;
          delete payload.candidate;
        }
        data=await api.callApi('getClassroomCourseTool',payload);
        const render={roomRentalPlan:renderRoomRentalPlan,closure:renderClosure,maintenance:renderMaintenance,eligibility:renderEligibility,obCompare:renderComparison}[tool];
        if(tool!=='roomRentalPlan') markup=render(data,panel);
      }
      if (!panel.isConnected || requests.get(panel)!==serial) return;
      if(tool==='roomRentalPlan') {
        if(!data||data.warning||String(data.date).replaceAll('/','-')!==values.date) {
          throw new Error(data?.warning||'無法取得指定日期的課表，請重新查詢。');
        }
        markup=Array.isArray(data.schedule)?fourRemember(panel,data,values):renderRoomRentalPlan(data);
      }
      results.set(panel,data);output.innerHTML=markup;status.textContent='';
      if(tool==='roomRentalPlan'&&Array.isArray(data.schedule)) fourStartView(panel,fourSnapshot(panel));
    } catch (error) {
      if (panel.isConnected && requests.get(panel)===serial) {
        if(tool==='roomRentalPlan') {
          const old=[...fourState(panel).days.values()].find(s=>s.values.date===values.date);
          if(old) {old.needsReload=true;old.checks=null;old.checkedAt='';}
        }
        status.textContent=error.message;
      }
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
    doc.addEventListener('click',e=>{
      const button=e.target.closest?.('[data-four]'), panel=button?.closest('.four-work');
      if(!panel || button.disabled) return;
      fourClick(panel,button).catch(error=>fourNote(panel,error.message||'操作未完成，請重新查詢。'));
    });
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
      const limits=e.target.closest?.('.four-dialog .four-limits');
      if(limits) {
        limits.querySelector('[role="alert"]').textContent='請先套用器材和上限，再指定教室。';
        limits.closest('dialog').querySelectorAll('[data-four="choice"]').forEach(button=>button.disabled=true);
      }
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


  // IG Stories. The preview and downloads are generated by the same renderer.
  function igPages(items) {
    const pages = [];
    // The board is already sorted by date, start time and room. Keep that order within each story.
    for (const stopped of [false, true]) {
      const columns = igColumns(items.filter(row => Boolean(row.cancelled) === stopped));
      for (let i = 0; i < columns.length; i += 2) {
        pages.push(columns.slice(i, i + 2).flatMap(col => col.days.flatMap(day => day.lines.map(line => line.row))));
      }
    }
    return pages;
  }

  function igDate(row) {
    const day = new Date(row.date + 'T12:00:00Z');
    return Number(row.date.slice(5,7)) + '/' + Number(row.date.slice(8)) + ' (' + '日一二三四五六'[day.getUTCDay()] + ')';
  }

  function igTeacher(row) {
    if (row.cancelled) return '停課';
    const names = { '@N.a🧘🏻♀️': 'Nana', 'Sherry❤雪莉': 'Sherry 雪莉', '卡拉 卡拉': '卡拉',
      'Liz 🌰': 'Liz', '小mo(子涵）': '小mo（子涵）' };
    return Object.prototype.hasOwnProperty.call(names, row.teacher) ? names[row.teacher] : row.teacher;
  }

  function igCourse(row) {
    return String(row.course || '').replace(/\s*\((\d+)min\)/gi, '（$1分）');
  }

  // Use the same line breaks for the on-screen preview, standalone PNG and ZIP on any device.
  function igWrap(text, width, size) {
    const lines = [];
    let line = '', used = 0;
    const tokens = text.match(/Lv\.?\s*\d+(?:\s*[~～–-]\s*\d+)?|[a-zA-Z0-9]+|\S|\s/giu) || [];
    const length = str => Array.from(str).reduce((sum, ch) => sum + size *
      (/[ .il]/.test(ch) ? 0.3 : /[MW]/.test(ch) ? 0.95 : /[A-Z]/.test(ch) ? 0.66 : /[\x00-\x7f]/.test(ch) ? 0.55 : 1), 0);
    function add(token) {
      const w = length(token);
      if (line && used + w > width) {
        lines.push(line.trimEnd());
        line = '';
        used = 0;
      }
      if (!line && !token.trim()) return;
      line += token;
      used += w;
    }
    for (const token of tokens) {
      if (length(token) > width) Array.from(token).forEach(add);
      else add(token);
    }
    if (line) lines.push(line.trimEnd());
    return lines;
  }

  function igColumns(rows) {
    if (!rows.length) return [];
    const capacity = 1378, heading = 48;
    const days = [];
    for (const row of rows) {
      const course = igWrap((row.room ? row.room + '－' : '') + igCourse(row), row.cancelled ? 275 : 188, 21);
      const teacher = igWrap((row.cancelled ? '' : '→ ') + (igTeacher(row) || ''), row.cancelled ? 64 : 152, 19);
      const height = 19 + 29 * Math.max(1, course.length, teacher.length);
      let day = days[days.length - 1];
      if (!day || day.date !== row.date || day.height + height > capacity) {
        day = {date: row.date, height: heading, lines: []};
        days.push(day);
      }
      day.lines.push({row, course, teacher, height});
      day.height += height;
    }
    // Find the fewest stories first, then balance all columns without splitting a normal day.
    function pack(limit) {
      const columns = [];
      for (const day of days) {
        let col = columns[columns.length - 1];
        if (!col || col.height + day.height > limit) {
          col = {days: [], height: 0};
          columns.push(col);
        }
        col.days.push(day);
        col.height += day.height;
      }
      return columns;
    }
    const count = 2 * Math.ceil(pack(capacity).length / 2);
    let lo = Math.max(...days.map(d => d.height)), hi = capacity;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (pack(mid).length <= count) hi = mid;
      else lo = mid + 1;
    }
    return pack(lo);
  }

  function igDraw(canvas, board, pages, page) {
    canvas.width = 1080;
    canvas.height = 1920;
    const c = canvas.getContext('2d');
    const rows = pages[page], stopped = rows[0].cancelled;
    const month = Number(board.month.slice(5)) - 1;
    const english = 'JANUARY FEBRUARY MARCH APRIL MAY JUNE JULY AUGUST SEPTEMBER OCTOBER NOVEMBER DECEMBER'.split(' ');
    const chinese = '一 二 三 四 五 六 七 八 九 十 十一 十二'.split(' ');
    const stamp = date => date.slice(5).replace('-', '/');
    const first = stamp(rows[0].date), last = stamp(rows[rows.length - 1].date);
    const face = '"PingFang TC", "Microsoft JhengHei", "Noto Sans TC", sans-serif';
    function write(text, x, y, size, weight, max, align = 'left', color = '#fff', tracking = 0) {
      c.font = weight + ' ' + size + 'px ' + face;
      c.fillStyle = color;
      c.textBaseline = 'middle';
      c.textAlign = align;
      if ('letterSpacing' in c) c.letterSpacing = tracking + 'px';
      c.fillText(text, x, y, max);
      return Math.min(max, c.measureText(text).width);
    }
    function rounded(x, y, w, h, r, fill, border) {
      c.beginPath();
      c.moveTo(x + r, y);
      c.arcTo(x+w,y,x+w,y+h,r);
      c.arcTo(x+w,y+h,x,y+h,r);
      c.arcTo(x,y+h,x,y,r);
      c.arcTo(x,y,x+w,y,r);
      c.closePath();
      c.fillStyle = fill;
      c.fill();
      if (border) {
        c.strokeStyle = border;
        c.lineWidth = 1;
        c.stroke();
      }
    }
    // Match the studio's November story artwork at its original 1080 × 1920 size.
    const sky = c.createLinearGradient(-210,210,1290,1710);
    sky.addColorStop(0,'#b8c4eb');
    sky.addColorStop(0.45,'#91a3d5');
    sky.addColorStop(1,'#6f83b9');
    c.fillStyle = sky;
    c.fillRect(0,0,1080,1920);
    c.save();
    c.translate(994,58);
    c.scale(1,1.875);
    const light = c.createRadialGradient(0,0,0,0,0,618);
    light.addColorStop(0,'#ffffff35');
    light.addColorStop(1,'#ffffff00');
    c.fillStyle = light;
    c.fillRect(-620,-620,1240,1240);
    c.restore();
    c.strokeStyle = '#ffffff2b';
    c.lineWidth = 2;
    for (const [x,y,rx,ry,angle] of [[1015,60,159,209,25],[1008,31,199,64,25],
      [47.5,1870.5,116.5,116.5,0],[112,1801,73,73,0],[196,1732,27,27,0]]) {
      c.beginPath();
      c.ellipse(x,y,rx,ry,angle*Math.PI/180,0,2*Math.PI);
      c.stroke();
    }
    write('COURSE ANNOUNCEMENT · ' + english[month],76,134,23,650,900,'left','#ffffffe6',4);
    const title = chinese[month] + '月份' + (stopped ? '停課' : '代課') + (board.correction ? '更正' : '');
    const titleWidth = write(title,76,207,66,800,750);
    write('♥︎',76+titleWidth+42,207,52,800,62);
    const dateLabel = first === last ? first : first + '—' + last;
    c.font = '700 22px ' + face;
    const pill = Math.ceil(c.measureText(dateLabel).width) + 32;
    rounded(76,275,pill,46,23,'#3e4f7e55');
    write(dateLabel,92,298,22,700,pill-32);
    write('如有異動，請依 OB 系統為準',98+pill,298,20,500,440,'left','#ffffffe8');
    if (!board.closed || board.pending?.length) write('草稿・待確認',1004,298,23,750,196,'right');

    const columns = igColumns(rows);
    // Give a short list larger type and one wide panel instead of two nearly empty columns.
    const combined = columns.reduce((sum,col) => sum + col.height, 0);
    const single = columns.length === 1 || (rows.length <= 8 && combined <= 830);
    const panels = single ? [{days: columns.flatMap(col => col.days)}] : columns;
    const height = single ? combined : Math.max(...columns.map(col => col.height));
    const zoom = Math.min(single ? 1.85 : 1, 1378 / height);
    const stretch = Math.min(1.65, 1378 / (height * zoom));
    const panelHeight = Math.min(1420, Math.round(height * zoom * stretch) + 42);
    panels.forEach((col, i) => {
      const x = 76 + i * 478, width = single ? 928 : 450;
      const panel = c.createLinearGradient(0,349,0,349+panelHeight);
      panel.addColorStop(0,'#ffffff26');
      panel.addColorStop(1,'#ffffff12');
      rounded(x,349,width,panelHeight,26,panel,'#ffffff48');
      c.save();
      c.translate(x+19,370);
      c.scale(zoom,zoom);
      const right = (width - 38) / zoom;
      let top = 0;
      for (const day of col.days) {
        const mid = top + 18 * stretch;
        write(stamp(day.date),0,mid,25,800,76);
        c.fillStyle = '#ffffff4a';
        c.fillRect(82,mid,right-82,1);
        top += 39 * stretch;
        for (const line of day.lines) {
          const y = top + 24 * stretch;
          write(line.row.time,0,y,21,600,59,'left','#ffffffe6');
          line.course.forEach((value,j) => write(value,67,y+j*29,21,600,right - (stopped ? 139 : 227)));
          line.teacher.forEach((value,j) => write(value,right,y+j*29,19,750,stopped ? 64 : 152,'right'));
          top += line.height * stretch;
          c.fillStyle = '#ffffff23';
          c.fillRect(0,top-1,right,1);
        }
        top += 9 * stretch;
      }
      c.restore();
    });
    write('SHERRY AERIAL STUDIO',76,1855,19,700,800,'left','#ffffffdb',1);
    write((page+1)+' / '+pages.length,1004,1855,19,500,150,'right','#ffffffdb',1);
    return canvas;
  }

  // This comparison stays outside the public renderer, ZIP, and image alt text.
  function igChanges(board) {
    if (board.history === 'missing') return '<p class="item-meta">沒有上次已發的逐堂內容，無法列出差異。下次標記已發後會保留本版。</p>';
    if (board.history === 'none') return '<p class="item-meta">尚無已發版本可比較。</p>';
    if (board.history === 'pending') return '<p class="item-meta">待核對完成後再比對，避免把未確認的課誤列為移除。</p>';
    const changes = board.changes || [];
    if (!changes.length) return board.history === 'available' ? '<p class="item-meta">與上次已發的內容相同。</p>' : '';
    const fields = {date:'日期', time:'時間', room:'教室', course:'課名', teacher:'老師', cancelled:'代課／停課'};
    const label = row => [igDate(row),row.time,row.room+' 教室',igCourse(row),igTeacher(row)].map(html).join('　');
    const counts = type => changes.filter(item=>item.type===type).length;
    return `<details class="ig-changes" open>
      <summary>與上次已發比對　新增 ${counts('added')}・移除 ${counts('removed')}・異動 ${counts('updated')}</summary>
      <ul>${changes.map(change=>{
        const title = change.type === 'added' ? '新增' : change.type === 'removed' ? '移除' :
          (change.fields || []).map(field=>fields[field]).filter(Boolean).join('、')+'變更';
        return `<li><strong>${html(title)}</strong>
          ${change.before ? '<p>上次　'+label(change.before)+'</p>' : ''}
          ${change.after ? '<p>目前　'+label(change.after)+'</p>' : ''}</li>`;
      }).join('')}</ul></details>`;
  }

  // Rebuild only the public columns by reversing the diff. Delete all after-rows
  // first, so swapping time slots cannot erase another class.
  function igRevision(board) {
    if(!board.closed||board.pending?.length||!board.changed||board.history!=='available'||!board.changes?.length)return null;
    const key=r=>[r.date,r.time,r.room].join(' ');
    const signature=r=>JSON.stringify([r.date,r.time,r.room,r.course,r.teacher,!!r.cancelled]);
    const past=new Map(board.items.map(r=>[key(r),r]));
    if(past.size!==board.items.length)return null;
    for(const {after} of board.changes)if(after) {
      const match=past.get(key(after));
      if(!match||signature(match)!==signature(after))return null;
      past.delete(key(after));
    }
    for(const {before} of board.changes)if(before) {
      if(past.has(key(before)))return null;
      past.set(key(before),before);
    }
    const old=igPages([...past.values()].sort((a,b)=>key(a).localeCompare(key(b))));
    const current=igPages(board.items),replace=[],remove=[];
    current.forEach((page,i)=>{
      if(current.length!==old.length||page.map(signature).join('\n')!==old[i].map(signature).join('\n'))replace.push(i);
    });
    old.forEach((_,i)=>{if(i>=current.length)remove.push(i)});
    const describe=r=>[igDate(r),r.time,r.room+' 教室',igCourse(r),igTeacher(r)].join(' ');
    const text=[Number(board.month.slice(5))+' 月課表更正'];
    for(const {before,after} of board.changes) {
      if(!before&&!after)return null;
      if(!after)text.push('原公告「'+describe(before)+'」已移除，請以 OB 課表為準。');
      else if(!before)text.push('新增｜'+describe(after));
      else text.push('原｜'+describe(before)+'\n改為｜'+describe(after));
    }
    return {replace,remove,text:text.join('\n\n')};
  }
  function igCorrectionMarkup(revision) {
    if(!revision)return '';
    return '<details open class="ig-changes ig-revision"><summary>更正限動 · 發布前請核對</summary>'+
      (revision.remove.length?line('請手動撤下舊圖第 '+revision.remove.map(i=>i+1).join('、')+' 張。'):'')+
      (revision.replace.length?'<p>點選要預覽的更正圖。總張數改變時，每張頁碼也會更新。</p>'+
        '<div class="ig-actions">'+revision.replace.map(i=>'<button class="compact-button" type="button" data-ig="correction" data-page="'+i+'">更正第 '+(i+1)+' 張</button>').join('')+
        '<button type="button" class="compact-button" data-ig="normal">看一般版</button></div>':'')+
      '<textarea readonly aria-label="更正限動文案" rows="5">'+html(revision.text)+'</textarea>'+
      '<button type="button" class="compact-button" data-ig="copyCorrection">核對並複製文案</button>'+
      line('從公告移除不代表復課。更正圖只列最新課表，原圖與發文須自行處理。')+'</details>';
  }

  function mountIg(container, board, request, message = '') {
    const pages = igPages(board.items), revision = igRevision(board);
    const total = pages.length;
    const ready = board.closed && !board.pending.length;
    const [year,month] = board.month.split('-');
    const monthLabel = year + ' 年 ' + Number(month) + ' 月';
    const stops = board.items.filter(item => item.cancelled).length;
    const title = !board.closed ? '領課尚未結束' : board.done ? (total ? '已發 IG' : '原貼文已處理') : board.pending.length ? '名單待確認' :
      board.changed ? '上次發佈後有變動' : board.reopened ? '已恢復提醒' : total ? '可以出圖' : '本月沒有代課或停課';
    const text = row => [igDate(row),row.time,row.room,igCourse(row),igTeacher(row)].join('　');
    container.innerHTML = `
      <section class="ig-panel admin-home-card">
        ${board.monthOptions?.length ? `<div class="ig-actions ig-months" role="group" aria-label="公告月份">${board.monthOptions.map(option=>
          `<button class="compact-button" type="button" data-ig="month" data-month-key="${html(option.month)}" aria-pressed="${option.month === board.month}">${option.current ? '本月' : '次月'} · ${Number(option.month.slice(5))} 月${option.remind ? '（待處理）' : ''}</button>`
        ).join('')}</div>` : ''}
        <div class="admin-panel-heading"><h3>${html(monthLabel)}｜IG 代課公告</h3>
          <button class="compact-button" type="button" data-ig="refresh">更新名單</button></div>
        <div class="ig-layout">
          <div class="ig-copy">
            <h4>${title}</h4>
            <p>${board.items.length-stops} 堂代課　${stops} 堂停課${total ? '　共 ' + total + ' 張' : ''}</p>
            ${board.sentAt ? `<p class="item-meta">上次標記　${html(board.sentAt)}　${html(board.actor)}</p>` : ''}
            ${igChanges(board)}${igCorrectionMarkup(revision)}
            ${!board.closed ? '<p>目前是預覽。結束本輪代課後，再確認公告內容。</p>' : ''}
            ${board.changed && !total && !board.pending.length ? '<p>原公告的場次已全部移除，請先處理原貼文。</p>' : ''}
            ${board.pending.length ? `<details class="ig-issues" open><summary>還有 ${board.pending.length} 堂未放入圖中</summary>
              <ul>${board.pending.map(row=>`<li>${html([row.date,row.time,row.course].join(' '))}<br>${html(row.reason)}</li>`).join('')}</ul>
              <div class="ig-actions"><button type="button" data-admin-go-tab="obWork" class="compact-button">前往 OB 核對</button>
              <button type="button" data-admin-go-tab="closureManagement" class="compact-button">關課管理</button></div></details>` : ''}
            ${total ? `<details class="ig-rows" ${root.matchMedia?.('(min-width: 960px)').matches ? 'open' : ''}><summary>核對公告文字</summary><div>${pages.flat().map(row=>
              `<p ${row.cancelled ? 'class="ig-stop"' : ''}>${[igDate(row),row.time,row.room,igCourse(row),igTeacher(row)].map(cell => '<span>'+html(cell)+'</span>').join('')}</p>`
            ).join('')}</div></details>` : ''}
            <div class="ig-actions">
              ${total && ready ? '<button class="primary-button inline-button" type="button" data-ig="download">下載這張 PNG</button>' : ''}
              ${total > 1 && ready && root.JSZip ? '<button class="compact-button" type="button" data-ig="zip">全部下載 ZIP</button>' : ''}
            </div>
            ${total && ready ? '<p class="item-meta">限時動態尺寸 1080 × 1920。手機可長按圖片儲存。</p>' : ''}
            ${ready && (total || board.changed || board.done || board.reopened) ? `<div class="ig-finish"><button type="button" class="compact-button" data-ig="receipt">${board.done ? '恢復提醒' : total ? '標記已發 IG' : '原貼文已處理'}</button>
              <p class="item-meta">只更新教室工作台的提醒，不會代發 IG。</p></div>` : ''}
            <p role="status" class="ig-feedback">${html(message)}</p>
          </div>
          ${total ? `<div class="ig-preview">
            ${total > 1 ? '<div class="ig-paging"><button type="button" class="compact-button" data-ig="prev">上一張</button><strong aria-live="polite"></strong><button type="button" class="compact-button" data-ig="next">下一張</button></div>' : ''}
            <img data-ig-image alt="代課公告預覽">
          </div>` : ''}
        </div>
      </section>`;
    const panel = container.querySelector('.ig-panel');
    const image = panel.querySelector('[data-ig-image]');
    const feedback = panel.querySelector('.ig-feedback');
    const button = key => panel.querySelector('[data-ig="'+key+'"]');
    const canvas = container.ownerDocument.createElement('canvas');
    let page = 0, busy = false, correction = false;
    const kind = i => pages[i][0].cancelled ? '停課' : '代課';
    const filename = i => 'Sherry-Aerial-' + board.month + '-' + (correction ? '更正-' : '') + kind(i) + '-' + String(i+1).padStart(2,'0') + '.png';
    function draw() {
      if (!panel.isConnected || !total) return;
      if (total > 1) {
        panel.querySelector('.ig-paging strong').textContent = kind(page) + ' ' + (page+1) + ' / ' + total;
        button('prev').disabled = !page || busy;
        button('next').disabled = page === total-1 || busy;
      }
      panel.querySelectorAll('[data-ig="correction"]').forEach(b=>b.setAttribute('aria-pressed',correction && Number(b.dataset.page)===page));
      if (button('zip')) button('zip').disabled=correction||busy;
      if (button('download')) button('download').textContent=correction?'下載更正圖 PNG':'下載本張 PNG';
      image.src = igDraw(canvas,{...board,correction},pages,page).toDataURL('image/png');
      image.alt = monthLabel + (correction?'更正':'') + kind(page) + '公告第 ' + (page+1) + ' 張。' + pages[page].map(text).join('。');
    }
    if (total) draw();
    function save(href, name) {
      if (!panel.isConnected) return;
      const a = container.ownerDocument.createElement('a');
      a.href = href;
      a.download = name;
      panel.appendChild(a);
      a.click();
      a.remove();
    }
    panel.addEventListener('click', async event => {
      const target = event.target.closest('[data-ig]');
      if (!target || busy || target.disabled) return;
      const action = target.dataset.ig;
      if (action === 'month' && target.dataset.monthKey === board.month) return;
      if (action === 'correction' || action === 'normal') {
        if(!revision)return;
        if(action==='correction') {
          const i=Number(target.dataset.page);
          if(!revision.replace.includes(i))return;
          page=i;
        }
        correction=action==='correction';
        draw();
        image?.scrollIntoView?.({block:'nearest'});
        return;
      }
      if (action === 'prev' || action === 'next') {
        correction=false;
        page = Math.min(total-1,Math.max(0,page + (action === 'next' ? 1 : -1)));
        draw();
        return;
      }
      if (action === 'receipt') {
        const question = board.done ? '恢復工作台的 IG 提醒？' : !total ? '已處理原貼文，收起提醒？' :
          '確認 ' + monthLabel + ' 的 ' + total + ' 張公告都已手動發到 IG？';
        if (!root.confirm(question + ' 這會同步更新管理端的提醒。')) return;
      }
      busy = true;
      panel.querySelectorAll('[data-ig]').forEach(el => el.disabled = true);
      feedback.textContent = '正在核對最新名單…';
      try {
        const monthKey = action === 'month' ? target.dataset.monthKey : board.month;
        const latest = await request('getSubstituteIgBoard',{month:monthKey},panel);
        if (!latest || !panel.isConnected) return;
        if (latest.month !== monthKey) throw new Error('公告月份已變動，請重新整理。');
        if (action === 'month') return mountIg(container,latest,request);
        if (action === 'refresh' || ['month','signature','revision','closed','done'].some(key => board[key] !== latest[key]) ||
            JSON.stringify(board.pending) !== JSON.stringify(latest.pending)) {
          return mountIg(container,latest,request,action === 'refresh' ? '名單已更新。' : '資料有變動，請確認新名單後再操作。');
        }
        if (!ready) return;
        if (action === 'copyCorrection' || correction && action==='download') {
          const checked=igRevision(latest);
          if(!checked||JSON.stringify(checked)!==JSON.stringify(revision))return mountIg(container,latest,request,'比對內容有變動，請重新核對。');
          if(action==='copyCorrection') {
            try {await root.navigator.clipboard.writeText(checked.text);feedback.textContent='已複製更正文案。';}
            catch {const box=panel.querySelector('.ig-revision textarea');box.focus();box.select();feedback.textContent='已選取文案，請複製。';}
            return;
          }
        }
        if (action === 'receipt') {
          const result = await request('setSubstituteIgReceipt',{month:board.month,signature:board.signature,
            revision:board.revision,sent:!board.done},panel);
          if (result && panel.isConnected) mountIg(container,result,request,result.done ? '已收起工作台提醒。' : '已恢復工作台提醒。');
          return;
        }
        if (action === 'download') save(image.src,filename(page));
        else if (action === 'zip') {
          const zip = new root.JSZip();
          pages.forEach((_,i) => {
            const png = igDraw(canvas,board,pages,i).toDataURL('image/png');
            zip.file(filename(i),png.split(',')[1],{base64:true});
          });
          const url = root.URL.createObjectURL(await zip.generateAsync({type:'blob'}));
          save(url,'Sherry-Aerial-'+board.month+'-IG.zip');
          root.setTimeout(()=>root.URL.revokeObjectURL(url),30000);
        }
        feedback.textContent = board.done ? '已準備下載。' : '已準備下載。發完 IG 再標記完成。';
      } catch(error) {
        feedback.textContent = error.message || '無法核對名單，請更新資料。';
      } finally {
        busy = false;
        if (panel.isConnected) {
          panel.querySelectorAll('[data-ig]').forEach(el => el.disabled = false);
          draw();
        }
      }
    });
  }

  function monthlyWorkspace() {
    // Only the server can mark a row matched. There is no OB write action here.
    const lights={all:'全部',green:'可處理',amber:'待確認',red:'有衝突',done:'已核對'};
    const inputLimit=12;
    const ready=r=>r.flag==='green' && ((r.source==='own'&&r.status==='已同意') || (r.source==='sub'&&r.status==='已領取')) &&
      !!(r.id && r.version && r.calendarId && r.teacher && r.course && r.classId && r.date && r.room && r.time &&
        r.targetTime && r.originalTeacher && r.originalCourse);
    // OB may already match at preparation. Keep such rows for readback only.
    const needsChange=r=>ready(r)&&r.atTarget===false;
    const kind=r=>r.source==='own'?'本人調課':'代課';
    const place=r=>({A:'晴光 A',B:'晴光 B',C:'劍潭 C',D:'劍潭 D'})[r.room]||r.room||'教室待確認';
    const before=r=>[r.originalTeacher,r.time,r.originalCourse];
    const after=r=>[r.teacher,r.targetTime||r.time,r.course];
    function line(r,old=false) {
      const initial=before(r);
      return `<span>${(old?initial:after(r)).map((x,i)=>!old&&x!==initial[i]?
        `<mark>${html(x||'待確認')}</mark>`:html(x||'待確認')).join(' · ')}</span>`;
    }
    function summary(r) {
      const explanation=ready(r)&&typeof r.atTarget==='boolean'
        ?(r.atTarget?'建批時已相符，請直接核對，勿重複修改。':'建批時尚未相符，調整前請再查 OB。')
        :r.reason;
      return `<section class="mb-detail"><strong>${html(r.date)}　${html(place(r))} · ${kind(r)}</strong>
        <div>原本　${line(r,true)}</div><div>改為　${line(r)}</div>
        <small>場次 ${html(r.calendarId||'待核對')}　目標課程編號 ${html(r.classId||'待核對')}</small>
        ${r.durationMinutes||r.capacity?`<small>${r.durationMinutes?'時長 '+html(r.durationMinutes)+' 分鐘　':''}${r.capacity?'建批時容額 '+html(r.capacity)+' 人':''}</small>`:''}
        ${r.note?`<small>老師備註　${html(r.note)}</small>`:''}${r.reply?`<small>審核回覆　${html(r.reply)}</small>`:''}
        ${explanation?`<small>${html(explanation)}</small>`:''}
        ${r.verifiedAt?`<small>${html(r.verifiedAt)}　${html(r.verifiedBy)} 核對</small>`:''}</section>`;
    }
    const keyOf=r=>JSON.stringify([r.source,String(r.id)]);
    const samePlan=(a,b)=>a.length===b.length&&a.every((r,i)=>['id','source','calendarId','teacher','time','targetTime','classId',
      'course','date','room','originalTeacher','originalCourse','teacherId','durationMinutes','version'].every(k=>String(r[k]||'')===String(b[i][k]||'')));
    function handoff(batch) {
      const rows=batch.items.filter(needsChange);
      if(!rows.length)return '';
      const clean=x=>String(x??'').replace(/[\u0000-\u001f\u007f\u2028\u2029]/g,' ').trim();
      const notes=rows.map((r,i)=>[
        `${i+1}. ${clean(r.date)} ${clean(place(r))}｜${kind(r)}｜Calendar ID ${clean(r.calendarId)}`,
        `原本　${before(r).map(clean).join(' · ')}`,
        `改為　${after(r).map(clean).join(' · ')}｜Class ID ${clean(r.classId)}`+
        (r.teacherId?'｜指導者 ID '+clean(r.teacherId):'')+(r.capacity?'｜容額 '+clean(r.capacity)+' 人':'')+
        (r.durationMinutes?'｜'+clean(r.durationMinutes)+' 分鐘':'')
      ].join('\n'));
      return [`教室調課｜批次 ${clean(batch.batchId)}｜${clean(batch.createdAt)} 建批時待調整 ${rows.length} 堂`,
        '請以 OB 現況為準。等我在場確認才改這批，已相符就略過。逐堂確認容額、課卡適用性與器材，遇到預約、候補、衝突或資訊不符請先停，不取消重建。',
        ...notes].join('\n\n');
    }
    function btn(action,label,cls='',disabled=false) {
      return `<button type="button" class="${cls}" data-mb="${action}"${disabled?' disabled':''}>${html(label)}</button>`;
    }
    function options(items,name,value) {
      return option('',name)+Array.from(new Set(items.filter(Boolean))).sort().map(x=>
        `<option value="${html(x)}"${x===value?' selected':''}>${html(x)}</option>`).join('');
    }
    function flag(r) {
      const light=Object.prototype.hasOwnProperty.call(lights,r.flag)&&r.flag!=='all'?r.flag:'amber';
      return `<span class="mb-flag"><i class="mb-dot mb-${light}"></i>${lights[light]}</span>`;
    }
    function row(r,index,checked) {
      const detail=Array.from(new Set([r.status,r.reason])).filter(v=>v&&v!==lights[r.flag]).join(' · ');
      const canReview=r.source==='own'&&['待審核','已同意'].includes(r.status)&&r.flag!=='done';
      return `<tr data-mb-index="${index}" class="${checked?'mb-picked':''}"><td><label>
        <input type="checkbox" aria-label="${html([r.date,place(r),...after(r)].join(' '))}"${ready(r)?'':' disabled'}${checked?' checked':''}></label></td>
        <td><strong>${html(r.date)}</strong><small>${html(place(r))} · ${kind(r)}</small></td>
        <td data-label="原本">${line(r,true)}</td><td data-label="改為">${line(r)}
        ${r.note?`<small>備註　${html(r.note)}</small>`:''}</td>
        <td>${flag(r)}<small>${html(detail)}</small>
        ${canReview?btn('review',r.status==='待審核'?'審核申請':'查看或退回'):''}</td></tr>`;
    }

    let active=null;
    function clear() {
      if(!active)return;
      const prior=active;
      active=null;
      prior.dispose();
    }
    function mount(host,request,refresh,onRows) {
      if(active && active.host===host && host?.firstChild)return;
      clear();
      if(!host || typeof request!=='function')return;
      const document=host.ownerDocument;
      const board=document.createElement('div'), modal=document.createElement('dialog');
      board.className=modal.className='mb-tools';
      modal.setAttribute('aria-labelledby','mb-title');
      host.replaceChildren(board,modal);
      const current=()=>active?.host===host && host.isConnected && board.parentNode===host;
      const q=(selector,scope=board)=>scope.querySelector(selector);
      let data=null,shown=[],busy=false,needRefresh=false,stop=false,checking=false,dirty=false;
      let light='all',source='all',teacher='',date='',view='',review=null,plan=[],batch=null;
      const selected=new Set();
      const picked=()=>data.items.filter(r=>ready(r)&&selected.has(keyOf(r)));
      const mounted=()=>current() && host.getClientRects().length && !document.hidden;
      const onHidden=()=>{if(document.hidden)stop=true};
      const message=(value='',warn=false,scope=board)=>{
        const msg=q('[data-mb-msg]',scope);
        if(msg){msg.textContent=value;msg.classList.toggle('mb-warn',warn)}
      };
      function dispose(){
        stop=true;
        document.removeEventListener('visibilitychange',onHidden);
        if(modal.open)modal.close();
        host.replaceChildren();
      }
      active={host,dispose};
      document.addEventListener('visibilitychange',onHidden);
      const status='<div class="mb-msg" role="status" data-mb-msg></div>';
      const lid=()=>{board.innerHTML=`<div class="mb-card"><div class="mb-head"><div>
        <h3>分批調課</h3><small>本人調課申請與已領代課，可以分次整理、逐堂核對。</small></div>
        ${btn('load','查看分批調課','mb-main')}</div></div>${status}`};
      lid();

      function setList() {
        const items=data.items;
        if(!items.some(r=>r.teacher===teacher))teacher='';
        if(!items.some(r=>r.date===date))date='';
        const filtered=items.filter(r=>(source==='all'||r.source===source)&&(!teacher||r.teacher===teacher)&&(!date||r.date===date));
        shown=filtered.filter(r=>light==='all'||r.flag===light);
        const counts=Object.entries(lights).map(([key,label])=>
          `<button type="button" data-mb="filter" data-value="${key}" aria-pressed="${key===light}">${key==='all'?'':`<i class="mb-dot mb-${key}"></i>`}
          ${label}<b>${key==='all'?filtered.length:filtered.filter(r=>r.flag===key).length}</b></button>`).join('');
        const sources=Object.entries({all:'所有來源',own:'本人調課',sub:'代課'}).map(([key,label])=>
          `<button type="button" data-mb="source" data-value="${key}" aria-pressed="${key===source}">${label}</button>`).join('');
        const history=data.history.map((entry,i)=>{
          const count=entry.items.filter(r=>r.flag==='done').length;
          return `<div class="mb-line mb-flex mb-space"><div><strong>${html(entry.createdAt)} · ${html(entry.actor)}</strong>
            <small>已核對 ${count} / ${entry.items.length} 堂　批次 ${html(entry.batchId)}</small></div>
            <button type="button" data-mb="resume" data-index="${i}">${entry.items.some(ready)?'繼續核對':'查看紀錄'}</button></div>`;
        }).join('');
        board.innerHTML=`<section class="mb-card"><div class="mb-head"><div><h3>${html(data.month)}　分批調課</h3>
          <small>審核本人申請後，勾選要處理的課。建立清單或核對都不會改動 OB。</small></div>
          <div class="mb-flex">${btn('load','重新查詢')}${btn('fold','收起','mb-link')}</div></div>
          <div class="mb-flex mb-counts">${counts}</div>
          <div class="mb-line mb-flex mb-space"><div class="mb-flex mb-sources">${sources}</div>
          <div class="mb-flex mb-filters"><select aria-label="調整後老師" data-mb-filter="teacher">${options(items.map(r=>r.teacher),'調整後老師',teacher)}</select>
          <select aria-label="日期" data-mb-filter="date">${options(items.map(r=>r.date),'全部日期',date)}</select></div></div>
          ${status}
          ${shown.length?`<table aria-label="調課對照表"><thead><tr><th>勾選</th><th>日期及教室</th><th>原課表</th><th>這次要改成</th><th>檢查結果</th></tr></thead>
            <tbody>${shown.map((r,i)=>row(r,i,selected.has(keyOf(r)))).join('')}</tbody></table>`:
            `<p class="mb-line">${items.length?'沒有符合這組篩選條件的課。':'這個月尚無調課或代課異動。'}</p>`}
          </section><div class="mb-dock mb-flex mb-space" data-mb-dock></div>
          <details class="mb-card"><summary class="mb-head">查看分批紀錄（${data.history.length}）</summary>
          ${history||'<p class="mb-line">還沒有建立過這個月的調課清單。</p>'}</details>`;
        dock();
      }
      function dock() {
        const choice=picked(),n=choice.length;
        const hidden=choice.filter(r=>!shown.includes(r)).length;
        const available=shown.filter(r=>ready(r)&&!selected.has(keyOf(r))).length, left=inputLimit-n;
        const pickLabel=left>0&&available>left?'勾選前 '+left+' 堂綠燈':'勾選列表綠燈';
        board.querySelectorAll('tr[data-mb-index]').forEach(tr=>{
          const checked=selected.has(keyOf(shown[Number(tr.dataset.mbIndex)]));
          tr.classList.toggle('mb-picked',checked);q('input',tr).checked=checked;
        });
        q('[data-mb-dock]').innerHTML=`<div><strong>${n?'已選 '+n+' 堂':'本批尚未選課'}</strong> ${n?btn('clear','清除勾選','mb-link'):''}
          <small>${hidden?`包含不在目前列表內的 ${hidden} 堂，預覽會一併列出。`:`每批最多 ${inputLimit} 堂，只核對選定場次。`}</small></div>
          <div class="mb-flex">${btn('pick',pickLabel,'',left<=0||!available)}
          ${btn('preview',n?`預覽這 ${n} 堂`:'預覽這批','mb-main',!n||n>inputLimit)}</div>`;
      }
      async function reload(feedback=''){
        data=null; selected.clear(); lid();
        const load=q('[data-mb="load"]');
        load.disabled=true;load.textContent='正在整理…';
        const response=await request('getMonthlyBatches',{});
        if(!current())return;
        if(!response || !response.month || !Array.isArray(response.items) || !Array.isArray(response.history) ||
          !response.history.every(h=>h.batchId&&Array.isArray(h.items)))throw Error('調課清單不完整，請重新查詢。');
        data=response;needRefresh=false;setList();message(feedback);
        if (typeof onRows==='function') onRows(data.items);
      }
      function show(name,title,description,content,actions) {
        view=name;
        modal.innerHTML=`<div class="mb-head"><div><h3 id="mb-title">${html(title)}</h3><small>${html(description)}</small></div></div>
          <div class="mb-scroll">${content}</div><div class="mb-line">${status}<div class="mb-flex mb-actions">${actions}</div></div>`;
        if(!modal.open)modal.showModal();
        q('.mb-scroll',modal).scrollTop=0;
      }
      function openBatch(record) {
        batch=record;
        const todo=batch.items.filter(ready), changes=todo.filter(needsChange);
        show('batch',`分批紀錄 · ${batch.items.length} 堂`,`${batch.createdAt}　${batch.actor}　批次 ${batch.batchId}`,
          `${todo.length?`<p class="mb-msg">以 OB 現況為準，已相符的課請勿重複修改。${changes.length?'待調整的課請在場確認容額、課卡適用性與器材，再由 Codex 或管理員修改 OB。':''}核對相符才會更新教室紀錄。</p>
            <label class="mb-check"><input type="checkbox" data-mb-continuous>連續核對這批剩下的 ${todo.length} 堂，遇到異常即停</label>`:''}
            ${batch.items.map(r=>`<div>${flag(r)} ${summary(r)}</div>`).join('')}`,
          btn('close','回清單')+(changes.length?btn('copy',`複製待改 ${changes.length} 堂`):'')+
            (todo.length?btn('check',changes.length?'OB 已改，開始核對':'讀取 OB 並核對','mb-main'):''));
      }
      function ask(r){
        review=r;
        show('review',r.status==='待審核'?'審核調課申請':'已同意的調課申請','審核只更新申請狀態，不會改動 OB。',summary(r)+
          '<label>回覆老師（選填，最多 300 字）<textarea data-mb-reply rows="2" maxlength="300"></textarea></label>',
          btn('close','返回')+btn('reject',r.status==='待審核'?'駁回申請':'退回申請')+
          (r.status==='待審核'?btn('approve','同意申請','mb-main',r.flag==='red'):''));
      }
      async function closeBox(note='') {
        if(modal.open)modal.close();
        view='';review=null;plan=[];batch=null;
        if(current()&&dirty&&typeof refresh==='function'){dirty=false;await refresh()}
        if(current()&&needRefresh)await reload(note);
      }
      async function reviewItem(decision){
        const reply=q('[data-mb-reply]',modal).value.trim();
        const item=review;
        if(!item || item.source!=='own'||(decision==='approve'&&item.status!=='待審核'))return;
        needRefresh=true;
        const result=await request('reviewOwnAdjustment',{id:item.id,version:item.version,decision,reply});
        if(!current())return;
        if(!result?.ok)throw Error('尚未確認審核結果。');
        await closeBox(decision==='approve'?'已同意申請，請確認最新檢查結果後再勾選。':'已退回申請。');
      }
      async function prepare(){
        if(!plan.length||plan.length>inputLimit||!plan.every(ready))return;
        needRefresh=true;
        const record=await request('prepareMonthlyBatch',{items:JSON.stringify(plan.map(r=>({id:r.id,version:r.version,source:r.source})))});
        if(!current())return;
        if(!record?.batchId||!Array.isArray(record.items)||!samePlan(plan,record.items)||!record.items.every(ready)){
          throw Error('實際清單與預覽有差異，請先重新核對分批紀錄。');
        }
        openBatch(record);
      }
      async function copy(){
        const text=handoff(batch); if(!text)return;
        try {
          await root.navigator.clipboard.writeText(text);
          if(current())message('已複製待改場次，尚未送出。',false,modal);
        } catch(_){
          if(!current())return;
          const area=document.createElement('textarea');
          area.rows=6;area.readOnly=true;area.value=text;area.setAttribute('aria-label','待改清單');
          q('.mb-scroll',modal).prepend(area);area.focus();area.select();
          message('請複製選取的清單。',false,modal);
        }
      }
      async function verify(continuous) {
        const pending=batch.items.filter(ready);
        if(!pending.length)return;
        stop=false; checking=true;needRefresh=true;
        try{
          for(const [index,r] of pending.entries()){
            if(!mounted()||stop)break;
            show('progress',`核對第 ${index+1} 堂，共 ${pending.length} 堂`,'正在讀取 OB，只有相符的場次才會更新教室紀錄。',
              summary(r),btn('stop','這堂核對完就停'));
            const result=await request('checkMonthlyBatchItem',{batchId:batch.batchId,id:r.id,source:r.source});
            if(!current())return;
            if(result?.matched!==true){
              show('unmatched','核對已暫停',result?.reason||'尚未核對相符。請回清單檢查最新資料。',summary(r),btn('close','回清單','mb-main'));
              return;
            }
            dirty=true;r.flag='done';r.status='已核對';r.reason=result.reason||'已與 OB 核對相符';
            const left=pending.length-index-1;
            if(!left||!continuous||stop||!mounted()){
              show('checked',`這堂已核對，剩下 ${left} 堂可核對`,left?'未處理的課可在分批紀錄中繼續。':'這批可核對的場次都已完成。',summary(r),
                btn('close',left?'先停在這堂':'回清單')+(left&&!stop&&mounted()?btn('next','核對下一堂','mb-main'):''));
              return;
            }
          }
        }finally{checking=false}
      }
      function stopAfter(){
        stop=true;
        const button=q('[data-mb="stop"]',modal);
        if(button){button.disabled=true;button.textContent='本堂核對後將暫停'}
      }
      const allowed={review:['approve','reject'],preview:['prepare'],batch:['check','copy'],checked:['next']};
      async function action(e){
        const target=e.target.closest('button[data-mb]');
        if(!target||target.disabled||!current())return;
        const op=target.dataset.mb;
        if(checking&&op==='stop')return stopAfter();
        if(busy)return;
        if(modal.open&&(!modal.contains(target)|| (op!=='close'&&!allowed[view]?.includes(op))))return;
        busy=true;
        try {
          if(op==='load')return await reload();
          if(op==='close')return await closeBox();
          if(!data)return;
          if(op==='fold'){selected.clear();data=null;lid();return}
          if(op==='filter'||op==='source'){
            if(op==='filter')light=target.dataset.value;else source=target.dataset.value;
            return setList();
          }
          if(op==='review')return ask(shown[Number(target.closest('tr').dataset.mbIndex)]);
          if(op==='resume')return openBatch(data.history[Number(target.dataset.index)]);
          if(op==='pick'||op==='clear'){
            if(op==='clear')selected.clear();
            else for(const item of shown)if(ready(item)&&selected.size<inputLimit)selected.add(keyOf(item));
            dock();return;
          }
          if(op==='preview'){
            plan=picked();
            if(plan.length&&plan.length<=inputLimit)show('preview',`預覽這 ${plan.length} 堂`,'只建立交接清單。若同一堂曾列入其他批次，先前批次的這堂會失效。',
              plan.map(summary).join(''),btn('close','回去調整')+btn('prepare','建立本批清單','mb-main'));
            return;
          }
          if(op==='copy')return await copy();
          if(op==='approve'||op==='reject'||op==='prepare'){
            modal.querySelectorAll('button,textarea').forEach(el=>el.disabled=true);
            message('處理中，請稍候…',false,modal);
            if(op==='prepare')return await prepare();
            return await reviewItem(op);
          }
          if(op==='check'||op==='next'){
            const continuous=op==='check'&&q('[data-mb-continuous]',modal).checked;
            return await verify(continuous);
          }
        } catch(err){
          if(!current())return;
          const reason=err?.message||'連線異常';
          if(modal.open){
            needRefresh=true;
            show('error','已暫停，請重新查詢','請先查看最新結果，避免重複送出。',`<p class="mb-msg mb-warn">${html(reason)}</p>`,btn('close','回清單並重查','mb-main'));
          }else{lid();message(reason,true)}
        } finally{busy=false}
      }
      board.onclick=modal.onclick=action;
      modal.oncancel=e=>{e.preventDefault();if(checking)stopAfter();else if(!busy)q('[data-mb="close"]',modal)?.click()};
      board.onchange=e=>{
        if(!current()||!data||modal.open||busy)return;
        const t=e.target;
        if(t.dataset.mbFilter){
          if(t.dataset.mbFilter==='teacher')teacher=t.value;else date=t.value;
          setList();return;
        }
        if(t.type!=='checkbox')return;
        const item=shown[Number(t.closest('tr').dataset.mbIndex)];
        if(t.checked&&ready(item)){
          if(selected.size<inputLimit)selected.add(keyOf(item));else message(`每批最多 ${inputLimit} 堂，請分批整理。`,true);
        }else selected.delete(keyOf(item));
        dock();
      };
    }
    return {mount,clear,ready,samePlan,handoff};
  }
  root.MonthlyBatches=monthlyWorkspace();

  root.ClassroomCourseTools={planFourRooms,fourRestorations,fourPlanStats,compareFourRooms,buildFourHandoff,buildFourWorkbook,bind,adminPanel,obPanel,applyPlan,resetTeacher,
    ig:{pages:igPages, draw:igDraw, mount:mountIg, changes:igChanges,revision:igRevision}};
})(typeof window==='undefined' ? globalThis : window);

(function(root) {
  'use strict';
  root.vvipNoticeDesk = function(container, plan, entries, run) {
    const doc=container.ownerDocument;
    function el(tag,text,cls='') {
      const node=doc.createElement(tag);
      node.className=cls;
      if (text!=null) node.textContent=text;
      return node;
    }
    function block(parent,title,expanded) {
      const group=el('details',null,'classroom-row');
      group.open=!!expanded;
      group.append(el('summary',title));
      parent.append(group);
      return group;
    }
    if (!plan?.month) {container.append(el('p','公告資料尚未備妥，請更新。'));return;}
    const list=(entries || []).filter(e=>e.month===plan.month);
    const sent=new Map(list.filter(e=>e.kind==='noticeSent').map(e=>[e.ref,e]));
    const events=new Map(list.filter(e=>e.kind==='noticePlan').map(e=>[e.ref,e]));
    const upcoming=[...events.values()].sort((a,b)=>Number(sent.has(a.ref))-Number(sent.has(b.ref)) || a.detail.advanceAt.localeCompare(b.detail.advanceAt));
    const busy=new Set();
    function button(parent,label,job) {
      const btn=el('button',label,'compact-button');
      btn.type='button';
      btn.addEventListener('click',async()=>{
        if (busy.has(btn)) return;
        busy.add(btn); btn.disabled=true;
        try { await job(); }
        catch (e) { status(parent,e.message || '操作失敗，請更新後再試。'); }
        finally { busy.delete(btn); btn.disabled=false; }
      });
      parent.append(btn);
    }
    function status(parent,message) {
      let node=parent.querySelector(':scope > [data-vvip-result]');
      if (!node) {
        node=el('p',null,'main-meta');node.dataset.vvipResult='';node.setAttribute('role','status');parent.append(node);
      }
      node.textContent=message;
    }
    function textBox(parent,label,value,type,limit) {
      const wrap=el('label',null,'classroom-field');
      const control=el(type==='textarea'?'textarea':'input',null,'claim-control');
      if (type==='textarea') control.rows=4; else control.type=type;
      control.style.cssText='box-sizing:border-box;width:100%;min-width:0;max-width:100%';
      control.value=value || '';
      if (limit) control.maxLength=limit;
      wrap.style.gridTemplateColumns='minmax(0,1fr)';
      wrap.append(el('span',label),control);parent.append(wrap);
      return control;
    }
    function draft(parent,ref,revision,text,expired) {
      const posted=sent.get(ref);
      if (posted) parent.append(el('p','已登記發出　'+(posted.at || ''),'main-meta'));
      if (posted && posted.detail?.revision!==revision) parent.append(el('p','上次公告後內容有異動，請比對再補充。'));
      const box=textBox(parent,'社群公告稿',text,'textarea');
      box.readOnly=true;
      if (expired) return;
      button(parent,'複製公告',async()=>{
        try { await root.navigator.clipboard.writeText(text); status(parent,'已複製，尚未傳送。'); }
        catch (_) {box.focus();box.select();status(parent,'請手動複製已選取的文字。');}
      });
      if (ref && !posted) button(parent,'登記已發出',()=>{
        if (root.confirm('確認已自行發到 VVIP 社群？只登記完成，不會代發訊息。'))
          return run({action:'noticeSent',ref,revision,confirmed:true});
      });
    }
    function editor(parent,entry) {
      const detail=entry?.detail || {}, edit=block(parent,entry?'編輯預告':'新增活動預告');
      const title=textBox(edit,'活動標題',detail.title,'text',60);
      const body=textBox(edit,'給 VVIP 的內容',detail.body,'textarea',1000);
      const advance=textBox(edit,'VVIP 預告時間（台灣）',detail.advanceAt?.replace(' ','T'),'datetime-local');
      const publish=textBox(edit,'對外公告時間（台灣）',detail.publicAt?.replace(' ','T'),'datetime-local');
      edit.append(el('p','對外日期請選 '+plan.month+'。到時會在此顯示提醒，由妳貼到社群。','main-meta'));
      button(edit,'儲存預告',()=>{
        if (!title.value.trim() || !body.value.trim() || !advance.value || !publish.value ||
            advance.value>=publish.value || publish.value.slice(0,7)!==plan.month) {
          status(edit,'請填妥標題與內容，VVIP 預告須早於所選月份的對外公告。');return;
        }
        return run({action:'noticePlan',title:title.value.trim(),body:body.value.trim(),advanceAt:advance.value,publicAt:publish.value,
          ref:entry?.ref || '',revision:detail.revision || ''});
      });
    }
    const monthlyRef='monthly-'+plan.month;
    const active=upcoming.filter(e=>!sent.has(e.ref) && e.detail.advanceAt<=plan.now && plan.now<e.detail.publicAt);
    const monthly=block(container,'優先選課公告　'+(sent.has(monthlyRef)?'已登記':plan.canCopy?'可複製':'待確認'),plan.canCopy && !sent.has(monthlyRef));
    monthly.append(el('p','建議登記期間　'+plan.scheduledOpenAt+' ～ '+plan.scheduledCloseAt,'main-meta'),
      el('p','一般預約　'+plan.generalBookingAt+'（台灣時間）','main-meta'));
    if (plan.openedAt || plan.closeAt) monthly.append(el('p','本期設定　'+(plan.openedAt || '開放時間待確認')+' ～ '+(plan.closeAt || '截止時間待確認')));
    for (const warning of plan.warnings || []) monthly.append(el('p',warning));
    if (plan.canCopy) draft(monthly,monthlyRef,plan.revision,plan.draft,false);
    else if (sent.has(monthlyRef)) monthly.append(el('p','已登記發出　'+sent.get(monthlyRef).at,'main-meta'));
    if (plan.leaveDraft) draft(block(monthly,'單獨預告老師請假日期'),null,'',plan.leaveDraft,false);
    const overdue=upcoming.filter(e=>!sent.has(e.ref) && plan.now>=e.detail.publicAt).length;
    const area=block(container,'活動預告　'+active.length+' 則待發'+(overdue?' · '+overdue+' 則已過期':''),active.length);
    editor(area);
    for (const entry of upcoming) {
      const {title,body,advanceAt,publicAt,revision}=entry.detail;
      const posted=sent.has(entry.ref), expired=plan.now>=publicAt;
      const label=posted?'已登記':expired?'已過公開時間':advanceAt<=plan.now?'待發':'預定';
      const card=block(area,label+'｜'+title+'　'+advanceAt,active.includes(entry));
      card.append(el('p','對外公告　'+publicAt,'main-meta'));
      draft(card,entry.ref,revision,title+'\n'+body,expired);
      if (!posted && !expired) editor(card,entry);
    }
  };
})(typeof window==='undefined' ? globalThis : window);

(function(root) {
  'use strict';
  const reviewedHeaders=['會員年度','OB學員編號','學員姓名','Email',...Array.from({length:12},(_,i)=>(i+1)+'月'),'全年點數'];
  // One record per line, including the header. Never infer a roster from a debit export.
  function reviewedRows(source,separator){
    if(!source || source.length>1024*1024 || source.includes('\0'))throw Error('請選擇 UTF-8 CSV，或貼上含標題的名單。');
    const lines=source.replace(/^\uFEFF/,'').replace(/[\r\n]+$/,'').split(/\r\n?|\n/);
    if(lines.length>501)throw Error('一次最多匯入 500 位學員。');
    const rows=lines.map((line,i)=>{
      const fields=[];
      let value='',quoted=false,closed=false;
      for(let j=0;j<=line.length;j++){
        const ch=line[j];
        if(quoted){
          if(ch===undefined)throw Error('第 '+(i+1)+' 列引號不完整。');
          if(ch!=='"')value+=ch;
          else if(line[j+1]==='"'){value+='"';j++;}
          else{quoted=false;closed=true;}
        }else if(ch===separator||ch===undefined){
          fields.push(value.trim());value='';closed=false;
          if(fields.length>reviewedHeaders.length)break;
        }else if(ch==='"'&&!value&&!closed)quoted=true;
        else if(closed||ch==='"')throw Error('第 '+(i+1)+' 列引號格式錯誤。');
        else value+=ch;
      }
      if(fields.length!==reviewedHeaders.length)throw Error('第 '+(i+1)+' 列須有 17 欄，請使用已核對名單範本。');
      return fields;
    });
    if(rows.shift().some((h,i)=>h!==reviewedHeaders[i]))throw Error('標題或順序不符，請使用已核對名單範本。');
    if(!rows.length)throw Error('請在標題下加入已核對的學員。');
    return rows;
  }
  root.vvipAnnualDesk=function(host,api){
    const doc=host.ownerDocument;
    function el(tag,text,cls){
      const n=doc.createElement(tag);
      if(text!=null)n.textContent=text;
      if(cls)n.className=cls;
      return n;
    }
    function line(...kids){const n=el('div',null,'vy-line');n.append(...kids);return n;}
    const note=t=>el('p',t,'vy-note');
    const head=t=>el('h3',t);
    const metrics=(pairs)=>{
      const bar=el('div',null,'vy-stats');
      pairs.forEach(([title,value])=>{const box=el('div');box.append(el('span',title),el('strong',String(value)));bar.append(box);});
      return bar;
    };
    const yearNow=+api.today.slice(0,4);
    let month=api.today.slice(0,7).replace('/','-');
    if(month<'2027-01')month='2027-01';
    if (/^20\d{2}-(0[1-9]|1[0-2])$/.test(api.pendingMonth) && api.pendingMonth>='2027-01' &&
        +api.pendingMonth.slice(0,4)<=yearNow) month=api.pendingMonth;
    let practiceDay=typeof api.practiceDay==='string' && /^20\d{2}-\d{2}-\d{2}$/.test(api.practiceDay) &&
      api.practiceDay>='2027-01-01' && api.practiceDay<=api.today.replaceAll('/','-') ? api.practiceDay : '';
    if(practiceDay)month=practiceDay.slice(0,7);
    let tab=practiceDay?'practice':'list',data,preview,selected='',busy=false;
    const desk=el('section',null,'vy-desk'),nav=el('nav'),body=el('div',null,'vy-body'),message=el('div');
    const tabs={list:'年度名單',guide:'福利總覽',points:'資格試算',practice:'自主練習',notice:'社群公告'};
    const live=()=>desk.isConnected && api.valid();
    const status=(s,error=false)=>{message.textContent=s;message.className=error?'vy-error':'vy-status';};
    message.setAttribute('role','status');
    async function safe(fn){
      if(busy||!live())return;
      busy=true;desk.setAttribute('aria-busy','true');status('處理中…');
      try {await fn();if(live()&&message.textContent==='處理中…')status('');}
      catch(err){if(live())status(err.message||'目前無法讀取，請稍後重新整理。',true);}
      finally{busy=false;desk.removeAttribute('aria-busy');}
    }
    const check=()=>{if(!live())throw Error('畫面已切換，請重新登入。');};
    function button(text,job,primary=false){
      const b=el('button',text,primary?'compact-button vy-primary':'compact-button');b.type='button';
      b.addEventListener('click',()=>safe(job));return b;
    }
    function select(label,options,value,callback){
      const n=el('select',null,'vy-select');n.setAttribute('aria-label',label);
      options.forEach(([v,t])=>{const o=el('option',t);o.value=v;n.append(o);});
      n.value=value;
      n.addEventListener('change',()=>{if(busy){n.value=value;return;}safe(()=>callback(n.value));});return n;
    }
    async function request(input,write=false){
      check();
      const arg={...input,month};
      if(write){arg.revisionKey=data.revision;arg.commit=true;}
      const r=await api.post(write?'saveClassroomVvipYear':'getClassroomVvipYear',{input:arg});
      check();return r;
    }
    const read=(action,extra)=>request({action,...extra});
    const copy=async(text)=>{await root.navigator.clipboard.writeText(text);status('已複製，尚未傳送。');};
    async function mutate(payload){
      const r=await request(payload,true);
      if(payload.action==='importReviewed')tab='list';
      if(payload.action==='leaveProgress'||payload.action==='cancelIntent')noticeRef=payload.ref;
      preview=null;
      await refresh();
      status(r.message||'已更新。');return r;
    }
    function refreshMonth(v){
      practiceDay='';month=v;preview=null;selected='';return refresh();
    }
    function setupNav(){
      nav.replaceChildren();
      const years=[];
      for(let y=yearNow+1;y>=2027;y--)years.push([String(y),y+' 年']);
      const months=Array.from({length:12},(_,i)=>[String(i+1).padStart(2,'0'),(i+1)+' 月']);
      const controls=line(select('會員年度',years,month.slice(0,4),y=>refreshMonth(y+month.slice(4))),
        select('權益月份',months,month.slice(5),m=>refreshMonth(month.slice(0,5)+m)),button('更新',refresh));
      nav.append(controls);
      const sub=line();sub.classList.add('vy-tabs');
      for(const [id,label] of Object.entries(tabs)){
        if(id==='practice'&&!data.canPractice)continue;
        const b=button(label,()=>goTab(id));
        b.setAttribute('aria-pressed',String(tab===id));sub.append(b);
      }
      nav.append(sub);
    }
    let noticeRef=api.cancelRef;
    async function refresh(){
      body.replaceChildren();nav.replaceChildren();
      data=await read('dashboard');preview=null;
      if(noticeRef){
        const ref=noticeRef;
        noticeRef='';
        const hits=data.pendingCancellations?.filter(item=>item.ref===ref && item.source==='member')||[];
        const match=hits.length===1 && data.published && hits[0];
        const member=match && data.members.find(p=>p.active && p.memberId===match.memberId);
        if(!member){
          setupNav();status('這筆申請已處理或不在待辦中，請回名單確認。');
          body.append(button('返回名單',refresh));
          return;
        }
        month=match.month;
        setupNav();
        await showMember(member,match);
        body.querySelector?.('.vvb-panel details[open] summary')?.focus();
        return;
      }
      setupNav();await draw();
    }
    function personDetails(p){
      const details=el('details');
      details.append(el('summary',p.name+'　'+(p.issues?.length?'待核對':p.points+' 點')),note('OB '+p.obUserId+' · '+p.email));
      if(p.issues?.length)details.append(note(p.issues.join('、')));
      const grid=el('div',null,'vy-months');
      p.monthly.forEach((v,i)=>grid.append(el('span',(i+1)+' 月　'+(p.issues?.length||preview?.result.missingMonths.includes(i+1)?'—':v))));
      details.append(grid);
      if(preview && p.debitLines?.length){
        const rows=preview.rows;
        const list=el('div',null,'vy-debits');
        details.append(note('計入 '+p.debitLines.length+' 堂 · 點選月份查看實扣與原檔列號'),list);
        details.addEventListener('toggle',()=>{
          if(!details.open||list.childElementCount)return;
          const byMonth=Array.from({length:12},()=>[]);
          p.debitLines.forEach(([n,md])=>byMonth[Math.floor(md/100)-1].push([n,md]));
          byMonth.forEach((matches,i)=>{
            if(!matches.length)return;
            const group=el('details');
            group.append(el('summary',(i+1)+' 月 · '+matches.length+' 堂 · '+p.monthly[i]+' 點'));
            group.addEventListener('toggle',()=>{
              if(!group.open||group.childElementCount>1)return;
              matches.sort((a,b)=>a[1]-b[1]||a[0]-b[0]);
              for(const [n,md] of matches){
                const row=rows[n-2];
                const detail=el('div',null,'vy-debit');
                detail.append(el('span',(i+1)+'/'+md%100+'　'+row[7]),el('strong',Number(row[8])+' 點'),
                  note(String(row[5]).replace(/\s*點(?:課)?卡?$|\s*points?$/i,'')+' 點卡 · 預約 '+row[4]+' · 原檔第 '+n+' 列'));
                group.append(detail);
              }
            });
            list.append(group);
          });
        });
      }
      return details;
    }
    async function showMember(member,focus){
      selected=member.memberId;
      const {entries}=await read('history',{memberId:selected});
      // Match the exact request again after loading history. A stale link must
      // never open another pending request for the same member or month.
      if(focus){
        const rows=entries.filter(e=>e.month===month && e.memberId===member.memberId);
        const matches=rows.filter(e=>e.ref===focus.ref && /^leave(Request|Close)$/.test(e.kind));
        const latest=focus.generalLeave
          ? matches.length===1 && matches[0]
          : rows.filter(e=>/^cancel(Hold|Release|Confirm)$/.test(e.kind)).at(-1);
        if(latest?.kind!==(focus.generalLeave?'leaveRequest':'cancelHold') || latest.ref!==focus.ref ||
            latest.detail.source!=='member'){
          selected='';status('這筆申請已異動，請回名單確認。');
          body.append(button('返回名單',refresh));
          return;
        }
      }
      const box=el('div');
      const back=button('返回名單',()=>{selected='';return refresh();});
      body.replaceChildren(line(back,head(member.name)),note('OB '+member.obUserId+' · '+member.email+' · '+month),box);
      root.vvipOtherBenefits(box,member,month,entries,async payload=>{
        check();
        if(['cancelPreview','cancelList','cancelInspect','leaveInspect'].includes(payload.action))return request({...payload,memberId:member.memberId});
        if(busy)throw Error('請稍候再試。');
        let result;
        // Leave a scoped view after processing. Do not open a different request.
        if(focus)selected='';
        let failure;
        await safe(async()=>{
          try {result=await mutate({...payload,memberId:member.memberId});}
          catch(error){failure=error;throw error;}
        });
        if(failure)throw failure;
        return result;
      },focus || data.pendingCancellations?.find(item=>!item.generalLeave && item.memberId===selected && item.month===month),
        focus?.ref);
    }
    function goTab(id){
      practiceDay='';tab=id;selected='';preview=null;setupNav();return draw();
    }
    function portalActions(){
      const bar=line();
      if(data.portalUrl) {
        const open=el('a','開啟學員頁 ↗','compact-button vy-portal');
        open.href='vvip.html';open.target='_blank';open.rel='noopener noreferrer';
        bar.append(open,button('複製學員連結',()=>copy(data.portalUrl)));
      }
      return bar;
    }
    function showGuide(){
      const box=el('div',null,'vy-item');
      box.append(line(head('學員入口'),el('span',data.published&&data.members.length?'已啟用':'名單未啟用','vy-tag')),
        note('學員傳「VVIP」給官方 LINE，即可進入會員中心。用登記的 Email 驗證後，可查本人額度、登記狀態和入會紀錄。'),portalActions());
      body.append(box,metrics([['每月優先選課','4 堂'],['免費練習','60 分鐘'],['每月免費取消','1 次'],['指定周邊','95 折']]));
      const guide=el('div',null,'vy-guide');
      const entry=(title,text)=>{
        const section=el('section');section.append(head(title),note(text));guide.append(section);return section;
      };
      entry('優先選課與請假預告','一般預約前約 3 至 5 天公告登記期限和老師請假日。依送出順序安排，額滿列候補。小編在 OB 完成後再確認，退選等一般開放後由學員辦理。');
      const practiceDemo=entry('自主練習試算','只算已成立、已結束的練習。陪同者分開計算。試算不查 OB，也不會扣點。');
      const result=el('output',null,'vy-calc');
      result.setAttribute('aria-live','polite');
      const recalculate=()=>{
        const billed=Number(duration.value)-(stage.value==='first'?60:0);
        result.textContent='折抵 '+(Number(duration.value)-billed)+' 分鐘 · 應扣 '+billed/30+' 點'+
          (billed?'（'+practiceBreakdown(billed/30)+'）':'');
      };
      const duration=select('試算練習時間',[['60','60 分鐘'],['90','90 分鐘'],['120','120 分鐘']],'90',recalculate);
      const stage=select('試算福利狀態',[['first','本月第一次'],['used','本月已用完']],'first',recalculate);
      practiceDemo.append(line(duration,stage),result);recalculate();
      entry('免費取消與退點','學員傳「VVIP 取消」給官方 LINE，登入會員中心選課。只有確認申請免費取消後才保留額度。店長須在開課前至少 1 小時到 OB 核實人數，退選後仍達開課門檻才能辦理退選退點。逾時請只查紀錄。學員申請須先核對、確認使用免費額度，收到 OB 退點後才會自動核銷。尚未確認用途及管理端保留須手動核對。未結案時請核對退點或確認未辦理後解除保留。');
      entry('病假處理','病假不扣免費取消額度。若已有保留，請先轉病假。先在官方 LINE 核實就醫證明並登記，只有學員主動說明當下無法就醫，才由 Tako 逐筆決定是否同意後補。退選後人數不足時，須至少提前 2 小時完成請假。關課後核實老師和其他學員的通知，OB 已通知的對象不用重發。證明核實後才能結案。');
      entry('周邊折扣','在官方 LINE 或現場向雪莉、Tako 購買享 95 折。其他老師現場販售照原價。登記時以單號防止重複。');
      entry('會員卡、禮物與社群','每年記名卡、入會禮、加入專屬社群各登記一次。另可按活動登記回饋小禮。');
      entry('活動預告','週年慶等活動在對外公開前先通知 VVIP 社群。「社群公告」可整理文稿和時間，發出後再登記。');
      body.append(guide,line(button('查看年度名單',()=>goTab('list')),button('整理社群公告',()=>goTab('notice'))));
    }
    async function openCancellation(memberId,key,ref){
      month=key;selected=memberId;
      if(ref)noticeRef=ref;
      await refresh();
      check();
      body.querySelector?.('.vvb-panel details[open] summary')?.focus();
    }
    function showPendingCancellations(){
      if(!data.published || !data.pendingCancellations?.length)return;
      const members=new Map(data.members.map(p=>[p.memberId,p]));
      const pending=data.pendingCancellations.filter(item=>members.has(item.memberId));
      if(!pending.length)return;
      for(const general of [true,false]){
        const group=pending.filter(item=>!!item.generalLeave===general);
        if(!group.length)continue;
        body.append(head(data.year+(general?(group.every(item=>item.medical)?' 年病假待審核':' 年請假待審核'):' 年免費取消待核對')+' · '+group.length+' 筆'),
          note(general?'請假不占 VVIP 額度。下方列出申請或上次核對時的期限，請進入待辦即時核對 OB 人數，若不足，須在開課至少 2 小時前完成請假。':
            '以下僅保留額度。請先查 OB 預約與退點紀錄，避免重複辦理。'));
        for(const item of group){
          const member=members.get(item.memberId);
          const card=el('article',null,'vy-item');
          const low=general && item.belowMinimum;
          const due=item.time-(low?7200000:3600000);
          const expired=item.expired || !Number.isFinite(item.time) || (general&&!low?Date.now()>=due:Date.now()>due);
          const badge=el('span',general?(item.medical?'病假':'一般請假'):item.source==='member'?'學員申請':'管理端保留','vy-tag');
          const timing=general?(item.progress?'上次核對期限 ':'申請時期限 '):'辦理期限 ';
          const title=general?'查看請假審核':'查看退點核對';
          const open=button(title,()=>openCancellation(item.memberId,item.month,item.source==='member'?item.ref:null),true);
          open.setAttribute('aria-label',title+' · '+member.name+' · '+item.label);
          card.append(line(badge,el('strong',member.name),note('OB '+member.obUserId)),el('strong',item.label),
            line(el('span',timing+item.deadline,'vy-note'),
              expired&&!item.processed?el('strong','已逾時，僅核對紀錄','vy-error'):el('span',general?'待審核':'待核對','vy-tag'),open));
          if(item.deadlineNeedsReview===true && !expired && !item.processed)
            card.append(el('strong','同堂另有申請，期限可能提前，請立即核對 OB。','vy-error'));
          if(general && (item.medical||item.progress)){
            const {closed,teacher,students,proof,deferred}=item.progress||{};
            const done=[],todos=[];
            if(low||closed||teacher||students){
              if(closed)done.push('已確認關課');else todos.push('核對人數與關課');
              if(teacher)done.push('已通知老師');else todos.push('核對老師通知');
              if(students)done.push('已通知學員');else todos.push('核對學員通知');
            }else if(item.processed)done.push('已核對退選');
            else todos.push('核對 OB');
            if(deferred===true)done.push('Tako 已同意本次後補');
            if(proof)done.push('已核實就醫證明');
            else if(deferred===true)todos.push('追蹤補交就醫證明');
            else todos.unshift('核實就醫證明');
            if(done.length)card.append(note(done.join('、')));
            card.append(note(todos.length?'待處理 · '+todos.join('、'):'待核對結案'));
          }
          body.append(card);
        }
      }
    }
    function showList(){
      const roster=data.members, cand=data.people;
      showPendingCancellations();
      if(data.managed&&!data.summary&&!cand.length&&!roster.length){
        const empty=el('section',null,'vy-item');
        empty.append(line(head(data.year+' 年 VVIP'),el('span','尚未建立名單','vy-tag')),
          note('可匯入 '+(data.year-1)+' 年逐筆實扣明細試算，或匯入管理員已依出席紀錄核對的達標名單。'),
          note('限 16、36、60、100 點卡的常態課，全年滿 500 點。前一年會員不會自動續會。'),
          line(button('先看福利總覽',()=>goTab('guide')),button('匯入實扣明細',()=>goTab('points')),reviewedEntry()));
        body.append(empty,head('開通順序'),note('核對全年點數 → 邀請達標學員 → 登記接受 → 啟用名單'),
          note('12 月提前選 1 月的課，依 12 月資格登記。1 月起的福利使用新年度名單。'));
        return;
      }
      const names=new Map();
      cand.forEach(p=>{const key=p.name.toLowerCase();names.set(key,(names.get(key)||0)+1);});
      const joined=cand.filter(p=>p.state==='join').length;
      const scope=data.published?'已啟用 · '+data.year+' 年 1 月 1 日至 12 月 31 日':
        data.managed?'本年度尚未啟用，上一年度權益不會延續。':'目前沿用原選課名單。啟用年度名單後，只有接受邀請的會員能使用該年度福利。';
      body.append(metrics([['符合資格',data.summary?cand.length:'—'],['待邀請',cand.filter(p=>p.state==='candidate').length],
        ['接受邀請',joined],['年度會員',data.published?roster.length:'—']]),note(scope));
      if(data.summary?.source==='reviewedAttendance')body.append(note('管理員已核對名單。依 '+(data.year-1)+' 年出席紀錄與常態課應扣點數試算，未採用逐筆實扣。'));
      if(!data.published && joined){
        body.append(button('啟用 '+joined+' 位年度會員',async()=>{
          if(root.confirm('確定將 '+data.year+' 年的選課及福利改用這 '+joined+' 位會員？未接受邀請者無法使用。原紀錄會保留。'))
            await mutate({action:'publish'});
        },true));
      }
      if(!data.summary)body.append(button('匯入 '+(data.year-1)+' 年扣點明細',()=>{tab='points';setupNav();return draw();}));
      const filter=el('input');filter.type='search';filter.placeholder='找姓名、Email 或 OB 編號';filter.setAttribute('aria-label',filter.placeholder);
      const list=el('div');
      body.append(note('提前選課依登記當月的會員資格。12 月可先登記次年 1 月課程，次年福利另計。'),head(data.published?'年度會員與邀請進度':'邀請進度'),filter,list);
      function render(){
        list.replaceChildren();
        const match=p=>[p.name,p.email,p.obUserId].join(' ').toLowerCase().includes(filter.value.trim().toLowerCase());
        for(const p of cand.filter(match)){
          const item=el('article',null,'vy-item');
          const badge=el('strong',({candidate:'待邀請',invite:'已邀請',join:p.active?'會員':'已接受',stop:'已停用'})[p.state],'vy-tag');
          item.append(line(badge,personDetails(p)));
          if(names.get(p.name.toLowerCase())>1)item.append(note('同名會員 · OB '+p.obUserId+' · '+p.email));
          const c=data.counts[p.memberId];
          if(c){
            item.append(note(Number(month.slice(5))+' 月選課 '+c.selected+' / 4　免費取消'+
              (c.cancel==='cancelConfirm'?'已用':c.cancel==='cancelHold'?'已保留':'未用')+'　入會項目 '+c.used.length+' / 3'));
          }
          const actions=line();
          function mark(action,label,warning){
            actions.append(button(label,async()=>{
              if(root.confirm(p.name+' · OB '+p.obUserId+'　'+warning))await mutate({action,memberId:p.memberId});
            }));
          }
          if(['candidate','stop'].includes(p.state)){
            actions.append(button('複製邀請',()=>copy(p.name+' 同學您好，恭喜您符合 '+data.year+' 年 VVIP 資格！我們想邀請您加入，享有每月優先登記 4 堂、免費自主練習 60 分鐘、符合條件的免費取消 1 次及指定管道周邊 95 折。願意加入請回覆我們，謝謝！')));
            mark('invite','登記已邀請','確認已自行發出邀請？');
          }
          if(p.state==='invite')mark('join','確認接受','確認本人已接受邀請？');
          if(p.active)actions.append(button('查看與使用福利',()=>showMember(p),true));
          if(c?.openHolds?.length) {
            item.append(note('尚有請假或取消待辦。完成核對後才能停用。'));
            for(const key of c.openHolds)actions.append(button('處理 '+key+' 請假與取消',()=>openCancellation(p.memberId,key)));
          } else if(['join','invite'].includes(p.state))mark('stop','停用','確認停止這一年度的資格？');
          item.append(actions);list.append(item);
        }
        if(!list.childElementCount)list.append(note(cand.length?'沒有符合條件的會員。':'尚未建立邀請名單。'));
        if(!data.managed && roster.length){
          list.append(head('原選課名單 · '+roster.length+' 人'));
          for(const p of roster.filter(match))list.append(el('div',p.name+'　'+p.email,'vy-item'));
        }
      }
      filter.addEventListener('input',render);render();
    }
    function canImportReviewed(){
      return data.managed && !data.summary && !data.published && !data.people.length && !data.members.length;
    }
    function reviewedEntry(){
      const b=button('匯入已核對名單',showReviewedImport,true);
      b.disabled=!canImportReviewed();
      return b;
    }
    function downloadReviewed(){
      const link=el('a');
      link.href=URL.createObjectURL(new Blob(['\uFEFF',reviewedHeaders.join(','),'\r\n'],{type:'text/csv;charset=utf-8'}));
      link.download='VVIP已核對名單範本.csv';
      doc.body.append(link);
      try{link.click();}finally{link.remove();setTimeout(()=>URL.revokeObjectURL(link.href),1000);}
    }
    function showReviewedImport(){
      if(!canImportReviewed())throw Error('本年度已有名單，無法使用已核對名單覆蓋。');
      tab='points';preview=null;setupNav();
      const year=data.year,yr=year-1;
      const form=el('section',null,'vy-item'),result=el('div');
      const file=el('input'),paste=el('textarea');
      file.type='file';file.accept='.csv';file.setAttribute('aria-label','已核對名單 CSV');
      paste.rows=4;paste.autocomplete='off';paste.spellcheck=false;
      paste.setAttribute('aria-label','貼上已核對名單');
      paste.placeholder='從 Excel 複製含標題的 17 欄後貼上';
      let serial=0;
      function reset(){
        serial++;preview=null;result.replaceChildren();status('');
      }
      file.addEventListener('change',()=>{reset();if(file.files?.length)paste.value='';});
      paste.addEventListener('input',()=>{reset();if(paste.value)file.value='';});
      form.append(head('匯入已核對名單'),note('會員年度 '+year+' 年。請先依 '+yr+' 年 1 至 12 月出席紀錄，按各常態課應扣點數核對。這是試算名單，非逐筆實扣。'),
        note('限 16、36、60、100 點卡，排除特別課。只填全年滿 500 點的學員，每人一列，無點數的月份填 0，最多 500 位。'),
        line(button('下載已核對名單範本',downloadReviewed),button('切換到實扣明細',()=>goTab('points'))),
        note('選擇 UTF-8 CSV 或從 Excel 貼上，請保留範本標題。兩者擇一，以最後輸入為準。'),
        line(file),paste,line(button('預覽已核對名單',inspect,true)));
      body.replaceChildren(form,result);
      async function inspect(){
        reset();
        const seq=serial,selectedFile=file.files?.[0],text=paste.value;
        const current=()=>seq===serial && form.isConnected && tab==='points' && data.year===year &&
          file.files?.[0]===selectedFile && paste.value===text && canImportReviewed();
        let rows,r;
        file.disabled=paste.disabled=true;
        try{
          if(selectedFile){
            if(!/\.csv$/i.test(selectedFile.name)||!selectedFile.size||selectedFile.size>1024*1024)
              throw Error('請使用 1 MB 以內的 UTF-8 CSV。');
            const bytes=await selectedFile.arrayBuffer();
            let csv;
            try{csv=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}
            catch(_){throw Error('請另存為 UTF-8 CSV 後再試。');}
            rows=reviewedRows(csv,',');
          }else rows=reviewedRows(text,'\t');
          if(!current())return;
          r=await read('reviewedPreview',{rows});
        }finally{file.disabled=paste.disabled=false;}
        if(!current())return;
        if(r.source!=='reviewedAttendance'||r.year!==year||!r.digest||r.issueCount!==0||r.missingMonths.length||
           r.eligibleCount!==rows.length||r.people.length!==rows.length||r.people.some(p=>!p.eligible||p.points<500))
          throw Error('名單未通過全年資格核對，請確認每位學員的資料後重新預覽。');
        const snapshot=preview={result:r,rows};
        result.append(head(year+' 年待邀請預覽　'+r.eligibleCount+' 位'),
          note('點姓名查看 OB 編號、Email 及各月點數。建立後只列為待邀請，不發送邀請、不啟用會員。'));
        for(const p of r.people)result.append(line(personDetails(p)));
        if(!r.finalizable){result.append(note('請在 '+year+' 年內建立待邀請名單，目前僅提供預覽。'));return;}
        result.append(button('建立待邀請名單',async()=>{
          if(preview!==snapshot||!current())throw Error('預覽已失效，請重新預覽。');
          if(!root.confirm('已核對 '+yr+' 年全年出席、卡別與常態課應扣點數，並排除特別課？確定建立 '+year+' 年 '+r.eligibleCount+' 位待邀請名單？不發送邀請、不啟用會員。'))return;
          preview=null;result.replaceChildren();
          await mutate({action:'importReviewed',digest:r.digest,rows,confirmed:true});
        },true));
      }
    }
    function showPoints(){
      const yr=data.year-1;
      body.append(line(head(yr+' 年逐筆實扣試算 · 滿 500 點列入邀請'),canImportReviewed()?reviewedEntry():note('本年度已有名單，無法再匯入已核對名單。')),
        note('限 16、36、60、100 點卡。只計常態課實扣淨額，排除特別課、退點及取消。以預約編號去重。'),
        note('請依範本準備每筆預約。課程類型填「常態課」等實際類型，狀態填「已扣點」「已退點」或「已取消」。不可用課程定價或整張卡的累計點數代替。'));
      const file=el('input');file.type='file';file.accept='.csv,.xlsx';file.setAttribute('aria-label','上一年度扣點明細');
      file.addEventListener('change',()=>{
        if(preview){preview=null;while(body.childElementCount>4)body.lastChild.remove();}
        status('');
      });
      body.append(line(button('下載 CSV 範本',()=>root.vvipDownloadPointsTemplate()),file,button('預覽試算',async()=>{
        file.disabled=true;
        try{
          const rows=await root.vvipReadPointsFile(file.files[0],data.year);
          const result=await read('preview',{rows});
          preview={result,rows};body.replaceChildren();showPoints();
        }finally{file.disabled=false;}
      },true)));
      if(!preview)return;
      const {result:r,rows}=preview;
      body.append(metrics([['已達標',r.eligibleCount+' 人'],['計入',r.counted+' 筆'],['已排除',r.excluded+' 筆'],['重複',r.duplicate+' 筆']]));
      if(!r.finalizable)body.append(note(yr+' 年尚未結束，目前僅提供預覽。'));
      if(r.missingMonths.length)body.append(note('明細未涵蓋 '+r.missingMonths.join('、')+' 月，請核對。'));
      if(r.issueCount){
        const problems=el('details');problems.open=true;
        problems.append(el('summary','待核對 '+r.issueCount+' 筆（最多顯示 100 筆）'));
        r.issues.forEach(i=>problems.append(note(i)));body.append(problems);
      }
      if(r.finalizable && !r.issueCount && !r.missingMonths.length && r.eligibleCount && !data.published && !data.people.some(p=>p.state!=='candidate')){
        body.append(button('建立邀請名單',async()=>{
          if(root.confirm('確認這份明細涵蓋 '+yr+' 全年？會保留 '+r.eligibleCount+' 位達標者的年度與各月統計，取代未邀請草稿，不會發送邀請。'))
            await mutate({action:'import',digest:r.digest,rows,confirmed:true});
        },true));
      }
      const search=el('input');search.type='search';search.placeholder='搜尋姓名、Email 或 OB 編號';
      search.setAttribute('aria-label',search.placeholder);
      const people=el('div');let shown=0,matches=r.people;
      search.addEventListener('input',()=>{
        const key=search.value.trim().toLowerCase();
        matches=r.people.filter(p=>[p.name,p.email,p.obUserId].join(' ').toLowerCase().includes(key));
        people.replaceChildren();shown=0;append();
      });
      const more=button('顯示更多',append);
      function append(){
        for(const p of matches.slice(shown,shown+50)){
          people.append(line(el('span',p.eligible?'達標':p.issues.length?'待核對':r.finalizable&&!r.missingMonths.length?'未達標':'目前未滿','vy-tag'),personDetails(p)));
        }
        if(!matches.length)people.append(note(r.people.length?'查無符合條件的學員。':'沒有可列入的實扣明細。'));
        shown+=50;more.hidden=shown>=matches.length;
      }
      body.append(search,people,more);append();
    }
    function practiceUnits(hour,halfHour){
      const parts=[];
      if(hour)parts.push('一般 2 點 × '+hour);
      if(halfHour)parts.push('「原」1 點 × '+halfHour);
      return parts.join(' ＋ ');
    }
    function practiceBreakdown(points){
      if(!Number.isInteger(points)||points<=0)return '';
      return practiceUnits(Math.floor(points/2),points%2);
    }
    const practicePolicy='距開始不足 2 小時取消或未到都照常計點，VVIP 仍適用每月 60 分鐘折抵。';
    const practiceFlags=s=>(s.lateCharge?'臨時取消　':'')+(s.waived?'已免扣　':'');
    const practiceSlot=s=>s.date+' '+s.room+' 館 '+s.startTime+'–'+s.endTime;
    async function practiceParts({takenRef,waivedRef,saved}={}){
      const title=head(month+' 自主練習 · 逐筆扣點');
      let stale=false;
      const controls=line(button('重新核對',()=>practiceParts(),true),
        button(practiceDay?'返回當日':'返回整月',()=>practice(false)));
      body.replaceChildren(title,controls);
      status('正在核對整月練習與 OB 預約…');
      const r=await read('practiceParts');
      if(!r||r.month!==month||!Array.isArray(r.items)||r.items.some(i=>!i||!Array.isArray(i.parts)||i.parts.some(p=>!p)))
        throw Error('無法確認本月明細，請重新核對，勿重複扣點。');
      if(takenRef){
        const matches=r.items.flatMap(i=>i.parts).filter(p=>p.ref===takenRef);
        if(matches.length!==1||matches[0].stage==='ready')throw Error('取出結果與最新狀態不符。');
      }
      if(waivedRef){
        const matches=r.items.flatMap(i=>i.visits||[]).filter(v=>v.ref===waivedRef);
        if(matches.length!==1||matches[0].waived!==true||matches[0].canWaive)
          throw Error('免扣結果與最新狀態不符。');
      }
      status(saved?.message||'');
      body.append(note(practicePolicy+' 特殊情況請在取出前由 Tako 確認免扣。'));
      body.append(note('取出本筆會先鎖定，尚未扣點。請在 Codex 逐筆核准 OB 預約，可能發出預約通知。送出後請重新核對，勿再手動扣點。'));
      if(!r.items.length)body.append(note('本月尚無已結束的練習。'));
      const stages={ready:'待處理',later:'等待前筆核實',pending:'已鎖定，待核對 OB',found:'查到預約，待核實課卡',verified:'已核實',blocked:'暫停扣點'};
      const amount=n=>Number.isInteger(n)?n+' 點':'待查';
      async function submit(action,p,prompt,reason){
        if(stale||!title.isConnected||!root.confirm(prompt))return;
        stale=true;
        body.replaceChildren(title,controls);
        try{
          const input={action,ref:p.ref,version:p.version};
          if(action==='practiceDrop')input.neverSent=true;
          if(action==='practiceWaive')input.reason=reason;
          const result=await request(input,true);
          if(!result?.message)throw Error('未收到確認。');
          await practiceParts({saved:result,takenRef:action==='practiceTake'&&p.ref,waivedRef:action==='practiceWaive'&&p.ref});
        }catch(err){
          if(!live())return;
          body.replaceChildren(title,controls,note('結果待確認，請勿重送、撤回或手動扣點。請先重新核對 OB 預約與課卡。'));
          status(err.message||'無法確認處理結果。',true);
        }
      }
      function waiver(item,v,slot){
        const box=line();
        const open=button('免扣',()=>{
          const input=el('input');
          input.setAttribute('aria-label','免扣原因');
          input.placeholder='免扣原因（必填，限 60 字）';
          input.maxLength=60;
          input.required=true;
          const hint=el('span');
          hint.setAttribute('role','alert');
          const confirm=button('確認免扣',()=>{
            const reason=input.value.replace(/[\u200b-\u200d\ufeff]/g,'').trim();
            if(!reason||reason.length>60){
              hint.textContent='請填寫 1 至 60 字的免扣原因。';
              input.focus?.();
              return;
            }
            hint.textContent='';
            return submit('practiceWaive',v,item.name+' '+slot+'（'+amount(v.points)+'）'+
              '\n確定整次練習免扣？原因為「'+reason+'」。\n此操作不會退點，將重新計算本月 VVIP 折抵。',reason);
          },true);
          box.replaceChildren(note('整次免扣後會重新計算本月 VVIP 的 60 分鐘折抵，不會退還 OB 點數。'),input,hint,confirm,
            button('取消免扣',()=>box.replaceChildren(open)));
          input.focus?.();
        });
        box.append(open);
        return box;
      }
      function renderPart(card,item,p,first,slot){
        const label=p.order+'/'+p.count+' · '+(p.points===1?'原 ':p.points===2?'一般 ':'')+amount(p.points);
        const row=line(el('strong',label),el('span',stages[p.stage]||'暫停扣點','vy-tag'));
        card.append(row);
        if(p.calendarId)card.append(note('OB 場次 '+(p.calendarDate||'')+' #'+p.calendarId+(p.bookingId?' · 預約 #'+p.bookingId:'')));
        if(p.owner)card.append(note('處理人 '+p.owner));
        if(p!==first||typeof p.ref!=='string'||!p.ref.trim()||typeof p.version!=='string'||!p.version.trim()||
           ![1,2].includes(p.points))return;
        const summary=item.name+' '+slot+'（'+label+'）';
        if(p.stage==='ready'){
          row.append(button('取出本筆',()=>submit('practiceTake',p,summary+'。要鎖定本筆嗎？此步尚未扣點。'),true));
        }else if(p.stage==='pending'&&p.mine===true){
          if(takenRef===p.ref&&typeof saved?.instruction==='string'&&saved.instruction.trim()){
            const box=el('div');
            let copied=false;
            box.append(note('本筆指示含個資，只貼到自己的 Codex 私人對話。僅限本筆，送過或結果未明都不可重送。'),
              button('複製給 Codex',async()=>{
                if(stale||copied||!box.isConnected)return;
                await copy(saved.instruction);
                copied=true;
                box.replaceChildren(note('已複製。送出後請重新核對，若逾時請勿重送或撤回。'));
              },true));
            card.append(box);
          }
          card.append(note('僅限確定從未送出時撤回。逾時或結果不明請先核對，勿撤回或重送。'),
            button('撤回未送出',()=>submit('practiceDrop',p,summary+'。確定從未送出這筆 OB 預約？若逾時或結果不明，請按取消。')));
        }else if(p.stage==='found'&&p.mine===true&&p.bookingId){
          row.append(button('確認已實扣',()=>submit('practiceVerify',p,summary+'。已核對 OB 預約 #'+p.bookingId+'，本人已付款課卡的扣點前後餘額也相符？此步只記錄核對結果。'),true));
        }
      }
      const cards=[];
      let updatedCard;
      for(const item of r.items){
        const card=el('section',null,'vy-item'),first=item.parts.find(p=>p.stage!=='verified');
        card.append(head((item.name||'學員身分待查')+(item.vip?' · VVIP':'')),note(item.email||'請先核對學員身分'),
          el('strong',(item.due===0?'當月免扣':'當月應扣 '+amount(item.due))+' · OB 預約估算 '+amount(item.obPoints)));
        if(item.reason)card.append(el('p',item.reason,'vy-error'));
        // A waiver covers an entire visit, even if OB requires two reservations.
        const visits=new Map();
        for(const v of item.visits||[]){
          if(!v.ref||visits.has(v.ref))throw Error('練習編號不完整或重複，請先重新核對。');
          visits.set(v.ref,{visit:v,parts:[]});
        }
        for(const p of item.parts){
          if(item.visits){
            const entry=visits.get(p.visitRef);
            if(!entry||practiceSlot(entry.visit)!==practiceSlot(p))
              throw Error('分筆與練習時段不符，請先重新核對。');
            entry.parts.push(p);
          }else{
            // Earlier versions return only the ordered parts and no waiver permissions.
            const slot=practiceSlot(p);
            if(!visits.has(slot))visits.set(slot,{parts:[]});
            visits.get(slot).parts.push(p);
          }
        }
        for(const {visit:v,parts} of visits.values()){
          const slot=practiceSlot(v||parts[0]);
          if(v?.waived&&parts.length)throw Error('免扣紀錄與分筆不符，請先重新核對。');
          const lineText=slot+'　'+practiceFlags(v||parts[0])+
            (v?.freeMinutes?'抵 '+v.freeMinutes+' 分鐘　':'')+(v&&!v.waived?amount(v.points):'');
          const canWaive=v?.canWaive===true&&!v.waived&&Number.isInteger(v.points)&&v.points>=0&&
            typeof v.ref==='string'&&v.ref.trim()&&typeof v.version==='string'&&v.version.trim()&&
            !parts.some(p=>p.owner||p.bookingId||['pending','found','verified'].includes(p.stage));
          if(canWaive)card.append(line(note(lineText),waiver(item,v,slot)));
          else card.append(note(lineText));
          for(const p of parts)renderPart(card,item,p,first,slot);
        }
        cards.push(card);
        if((takenRef&&first?.ref===takenRef)||(waivedRef&&visits.has(waivedRef)))updatedCard=card;
      }
      // Present actions only after the whole readback has passed consistency checks.
      body.append(...cards);
      updatedCard?.scrollIntoView?.({block:'nearest'});
    }
    async function chargeNotice(){
      const day=practiceDay;
      body.replaceChildren(head(day.replaceAll('-','/')+' 自主練習扣點核對'),
        line(button('重新核對',chargeNotice,true),button('逐筆扣點',()=>practiceParts()),button('查看整月',()=>goTab('practice'))));
      status('正在讀取最新登記與 OB 紀錄…');
      const r=await read('practiceDay',{day});
      if(!r || r.day!==day || !Array.isArray(r.items))throw Error('核對資料不完整，請重新整理。');
      status('');
      if(!r.items.length){
        body.append(note('這一天目前沒有待核對的扣點。無須依舊訊息補扣。'));return;
      }
      body.append(metrics([['可能需補扣',r.dueCount+' 人'],['本日待核對上限',r.points+' 點'],['資料有差異',r.reviewCount+' 人']]),
        note('OB 專用場次按月合計，無法對應每次練習。請到「逐筆扣點」核對狀態，勿依差額直接補扣。此頁不會扣點。'));
      const amount=n=>Number.isInteger(n)?n+' 點':'待查';
      for(const item of r.items){
        const card=el('section',null,'vy-item');
        const missing=item.kind==='due' && Number.isInteger(item.points) && item.points>0;
        card.append(head((item.name||'學員身分待查')+(item.vip?' · VVIP':'')),
          el('strong',missing?'本日最多核對 '+amount(item.points):
            item.kind==='coveredExcess'?'本日全額折抵，當月 OB 預約估算偏高。先查課卡實扣，勿直接補扣或退點。':'資料有差異，先勿補扣'),
          note(item.email||'請先核對學員身分'));
        for(const s of item.slots)card.append(note(s.room+' 館 '+s.startTime+'–'+s.endTime+'　'+
          practiceFlags(s)+(s.freeMinutes?'已抵 '+s.freeMinutes+' 分鐘　':'')+'試算 '+amount(s.points)));
        card.append(note('當月試算 '+amount(item.monthDue)+' · OB 預約估算 '+amount(item.monthOb)));
        if(item.reasons?.length)card.append(note(item.reasons.join('、')));
        if(item.email)card.append(button('複製學員 Email',()=>copy(item.email)));
        body.append(card);
      }
    }
    function eveningControls(r){
      const enabled=r.reminder===true;
      const toggle=button(enabled?'停用晚間提醒':'啟用晚間提醒',async()=>{
        if(root.confirm(enabled?'停止傳送自主練習扣點站內提醒給 Tako 老師？':'只在當晚有待核對的練習時，傳一則站內訊息給 Tako 老師？'))
          await mutate({action:'setPracticeReminder',enabled:!enabled});
      });
      const panel=el('section',null,'vy-item');
      panel.append(line(el('strong','Tako 晚間站內提醒 · '+(enabled?'已啟用':'已停用')),toggle),
        note('台灣時間 23:05 起核對當日練習。僅有差額或資料需確認時才合併傳一則，不會自動扣點。'));
      if(r.evening){
        const text={sent:'已傳站內訊息',clear:'沒有待辦',running:'核對中',retry:'等待重試',
          failed:'未完成，請手動核對',recipient:'請核對 Tako 的管理權限',roster:'尚待啟用名單',skipped:'本次略過'};
        panel.append(line(note(r.evening.day+' · '+(text[r.evening.state]||'待確認')),
          button('查看當日',()=>{practiceDay=r.evening.day;return chargeNotice();})));
      }
      return panel;
    }
    function monthlySessionControls({enabled,last,capacity}){
      const toggle=button(enabled?'停用每月開場':'啟用每月開場',async()=>{
        const prompt=enabled?'停用每月開場與本月補場？已開的場次會保留。':
          '啟用每月開場與本月補場？排程會在 OB 新增小編專用場次，不會替學員預約或扣點。';
        if(root.confirm(prompt))await mutate({action:'setPracticeMonthly',enabled:!enabled});
      });
      const panel=el('section',null,'vy-item');
      panel.append(line(el('strong','每月開場 · '+(enabled?'已啟用':'已停用')),toggle),
        note('下月開場自 2027 年 1 月 25 日起。每月 25 日至月底凌晨 3 點，核對下月小編專用 1 點、2 點場各一場，缺少才開。'),
        note('本月補場自 2027 年 1 月 2 日起。每天凌晨 3 點半核對，已有場次且同點數場次全滿才補場，每種點數每月最多補一場。不替學員預約或扣點。'));
      for(const [label,result] of [['下月開場',last],['本月補場',capacity]]){
        const detail=result?result.day+' 核對 '+result.month+' · '+result.status:'尚無核對紀錄';
        panel.append(el('p',label+' · '+detail,result?.review?'vy-error':'vy-note'));
      }
      if(last?.review||capacity?.review)panel.append(el('p','場次衝突或資料異常，請先至 OB 核對，系統不會重送。','vy-error'));
      return panel;
    }
    async function practice(liveCheck){
      if(!data.canPractice)throw Error('需要課程與 VVIP 管理權限才能查看。');
      const ready=data.published && data.members.length>0;
      if(!ready){
        body.append(head('自主練習 · '+month),note('本年度尚無啟用會員，暫不計算應扣點數或查詢 OB。'),
          button('查看練習試算',()=>goTab('guide'),true));
        return;
      }
      if(practiceDay)return chargeNotice();
      const r=await read(liveCheck?'reconcile':'practice');
      const total=(name,unit)=>{
        const known=r.items.filter(i=>Number.isFinite(i[name]));
        return !known.length&&r.items.length?'待核對':known.reduce((sum,i)=>sum+i[name],0)+unit;
      };
      const auto=button(r.auto?'停用凌晨核對':'啟用凌晨核對',async()=>{
        if(root.confirm(r.auto?'要停止每日核對嗎？':'從 2027 年 1 月的練習開始，每日凌晨 2 時段自動比對 OB，僅記錄核對摘要，不會扣點或發通知。'))
          await mutate({action:'setAuto',enabled:!r.auto});
      });
      body.replaceChildren(head('自主練習 · '+month),
        note('只計已成立且已結束的練習，陪同者各自計算。'+practicePolicy),
        note('OB 小編專用課每小時用一般 2 點，多半小時用「原」1 點。90 分鐘一般為 3 點，VVIP 當月首次為 1 點。'),
        eveningControls(r),
        ...(typeof r.monthlySessions?.enabled==='boolean'?[monthlySessionControls(r.monthlySessions)]:[]),
        line(button('核對 OB 場次',()=>practice(true),true),button('逐筆扣點',()=>practiceParts()),auto),
        note('OB 欄依小編專用場次及預約估算，尚須核實課卡實扣。此處不會新增預約、扣點或退點。'));
      if(r.last)body.append(note('上次自動核對 '+r.last.day+' · '+r.last.month+' '+r.last.status+
        (r.last.count!=null?'，共 '+r.last.count+' 人，'+r.last.review+' 人待核對。':'')));
      if(r.issues.length)body.append(el('p',r.issues.join('。'),'vy-error'));
      body.append(metrics([['參與',r.items.length+' 人'],['福利折抵',total('freeMinutes',' 分')],['已知應扣',total('due',' 點')],['待核對',r.items.filter(i=>i.review).length+' 人']]));
      const amount=v=>v==null?'待查':v+' 點';
      for(const item of r.items){
        const card=el('details',null,'vy-item');
        card.append(el('summary',(item.name||'OB 學員')+(item.vip?' · VVIP':'')+'　應扣 '+amount(item.due)+'　OB '+amount(item.obPoints)+'　'+item.status));
        card.append(note(item.email||'請核對身分'));
        for(const s of item.slots){
          const split=practiceBreakdown(s.points);
          card.append(note(practiceSlot(s)+'　'+practiceFlags(s)+
            (s.freeMinutes?'抵 '+s.freeMinutes+' 分鐘　':'')+amount(s.points)+(split?'（'+split+'）':'')));
        }
        if(item.obUnits&&item.obPoints>0)
          card.append(note('OB 預約明細　'+practiceUnits(item.obUnits.hour,item.obUnits.halfHour)+'，實扣仍須核對。'));
        if(item.reasons.length)card.append(note(item.reasons.join('、')));
        if(item.delta>0){
          card.append(note('差 '+item.delta+' 點。請到「逐筆扣點」確認每次練習，勿依月差額另扣。'));
          if(item.delta%2===1 && !r.sessions?.some(s=>s.classId==='176'))
            card.append(note('本月未查到「原」補半小時場次，請核對。'));
        }
        if(item.delta<0)card.append(note('OB 多 '+(-item.delta)+' 點，請勿重扣。'));
        body.append(card);
      }
      if(!r.items.length)body.append(note('目前沒有已結束、可列入核對的練習。'));
    }
    async function draw(){
      body.replaceChildren();
      if(tab==='guide')return showGuide();
      if(tab==='points')return showPoints();
      if(tab==='practice')return practice(false);
      if(tab==='notice'){
        const n=await read('notices');
        root.vvipNoticeDesk(body,n.plan,n.entries,async input=>{
          if(busy)throw Error('請稍候。');
          let result;await safe(async()=>{result=await mutate(input);});return result;
        });return;
      }
      const member=data.members.find(p=>p.memberId===selected);
      if(member && selected)return showMember(member);
      showList();
    }
    desk.append(line(button('返回選課管理',api.back),el('h2','年度會員與福利')),nav,message,body);
    host.replaceChildren(desk);safe(refresh);
  };
})(typeof window==='undefined'?globalThis:window);
