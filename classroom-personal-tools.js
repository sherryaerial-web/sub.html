(function(root) {
  'use strict';
  function element(tag, value, cls) {
    const node=document.createElement(tag);
    if (value!=null) node.textContent=value;
    if (cls) node.className=cls;
    return node;
  }
  const titles={handover:'代課交接卡',preferences:'我的代課意願',matches:'按意願找老師',weekChanges:'這週哪些課變了？',checklist:'我的報到清單',roster:'新老師報到進度',report:'回報這個畫面',reports:'老師畫面回報',calendar:'訂閱我的課表',wallpaper:'週課表鎖屏桌布',recap:'2026 年度回顧卡',draw:'抽獎逐筆對帳',bell:'鈴鐺公告',drift:'發布後來源異動',comparison:'跨月薪資差額',deadline:'36 小時核薪進度'};
  const financeTools=['bell','drift','comparison','deadline'];
  function button(text,fn) {
    const n=element('button',text,'compact-button');n.type='button';n.addEventListener('click',fn);return n;
  }
  function choice(values){
    const select=element('select',null,'admin-select');
    values.forEach(([key,label])=>{const opt=element('option',label);opt.value=key;select.append(opt);});
    return select;
  }
  function field(label,control){const n=element('label',null,'classroom-field');n.append(element('span',label),control);return n;}
  function copy(text){
    if(navigator.clipboard && root.isSecureContext) return navigator.clipboard.writeText(text);
    const box=element('textarea');box.value=text;(document.querySelector('dialog[open]')||document.body).append(box);box.select();
    const ok=document.execCommand('copy');box.remove();if(!ok)throw Error('請長按文字複製。');
  }
  function iso(date){return date.toISOString().slice(0,10);}
  function weekDates(today,shift){
    const start=new Date(today.replace(/\//g,'-')+'T00:00:00Z'),day=(start.getUTCDay()+6)%7;
    start.setUTCDate(start.getUTCDate()-day+shift*7);
    return Array.from({length:7},(_,i)=>iso(new Date(start.getTime()+i*86400000)).replace(/-/g,'/'));
  }
  function fitText(ctx,text,width){
    if(ctx.measureText(text).width<=width) return text;
    const chars=Array.from(text);while(chars.length && ctx.measureText(chars.join('')+'…').width>width) chars.pop();
    return chars.join('')+'…';
  }
  function cardCanvas(title,subtitle,rows,wallpaper,palette) {
    const canvas=document.createElement('canvas'), w=1080,top=wallpaper?480:230;
    const h=wallpaper?Math.max(2340,top+170+rows.length*64):Math.max(1120,top+230+rows.length*108);
    canvas.width=w;canvas.height=h;
    const ctx=canvas.getContext('2d'), accent=palette||'#77586d';
    ctx.fillStyle='#f8f4ef';ctx.fillRect(0,0,w,h);
    ctx.fillStyle=accent;ctx.fillRect(70,top-68,90,9);
    ctx.font='bold 63px sans-serif';ctx.fillText(fitText(ctx,title,w-140),66,top+10);
    ctx.fillStyle='#504b51';ctx.font='32px sans-serif';ctx.fillText(fitText(ctx,subtitle,w-140),70,top+76);
    let y=top+155;
    rows.forEach(row=>{
      ctx.fillStyle=row.heading?accent:'#322e32';ctx.font=(row.heading?'bold ':'')+(row.heading?'39px':'33px')+' sans-serif';
      ctx.fillText(fitText(ctx,row.text,w-140),70,y);y+=wallpaper?64:103;
    });
    ctx.font='25px sans-serif';ctx.fillStyle=accent;ctx.fillText('Sherry Aerial Studio',70,h-60);
    return canvas;
  }
  function imagePreview(container,canvas,name){
    let url=null, disposed=false;
    const link=element('a','儲存 PNG 圖片','compact-button');
    canvas.className='classroom-card-preview';canvas.setAttribute('role','img');canvas.setAttribute('aria-label',name);
    container.replaceChildren(canvas);
    canvas.toBlob(blob=>{
      if(!blob || disposed||!container.isConnected||canvas.parentNode!==container)return;
      url=URL.createObjectURL(blob);link.href=url;link.download=name+'.png';container.append(link);
      if(navigator.canShare && typeof File==='function'){
        const file=new File([blob],name+'.png',{type:'image/png'});
        if(navigator.canShare({files:[file]})) container.append(button('儲存或分享',()=>navigator.share({files:[file]}).catch(()=>{})));
      }
    },'image/png');
    return ()=>{disposed=true;if(url)URL.revokeObjectURL(url);};
  }
  function timedInput(value) {
    const input=element('input',null,'claim-control');
    input.type='time';input.value=value;
    return input;
  }
  function checkGroup(values, selected) {
    const container=element('div',null,'teaching-days');
    const boxes=values.map(([v,text])=>{
      const input=element('input');input.type='checkbox';input.checked=selected.includes(v);
      const label=element('label',null,'classroom-check');
      label.append(input,document.createTextNode(text));container.append(label);
      return {v,input};
    });
    return {container,read:()=>boxes.filter(b=>b.input.checked).map(b=>b.v)};
  }
  function describeWeekChange(change,initial) {
    const a=change.from,b=change.to;
    if(!a)return initial?'課表':'新增';
    if(!b)return '已移出課表';
    const clean=s=>s.title.replace(/^[A-D]\s*[－—–-]\s*/,'');
    const fields=[];
    if(a.date!==b.date || a.start!==b.start || a.end!==b.end) fields.push('改時段');
    if(a.room!==b.room) fields.push('換教室');
    if(clean(a)!==clean(b)) fields.push('換課');
    return fields.join('、')||'授課方式變更';
  }

  function install(options) {
    const dialog=document.getElementById('classroom-tool-dialog'), body=dialog.querySelector('[data-tool-body]'), status=dialog.querySelector('[role=status]');
    let epoch=0,cleanup=null;
    function clear(){epoch++;if(cleanup)cleanup();cleanup=null;body.replaceChildren();status.textContent='';}
    function close(){if(dialog.open)dialog.close();clear();}
    dialog.querySelector('[data-tool-close]').addEventListener('click',close);
    // A queued close from the last tool must not dispose a newly opened report or download.
    dialog.addEventListener('close',()=>{if(!dialog.open)clear();});
    async function open(tool,substituteId){
      if(!titles[tool])return;
      const owner=options.context();
      if(!owner.teacher || owner.acting){options.notice('請回到本人帳號操作。');return;}
      clear();const visit=epoch;
      const active=()=>epoch===visit && options.context().teacher===owner.teacher && !options.context().acting;
      const api=async(action,params={})=>{
        if(!active()) throw Error('登入身分已改變。');
        const data=await options.api(action,params);
        if(!active()) throw Error('畫面已切換。');return data;
      };
      function message(value){if(active())status.textContent=value;}
      function action(name,fn){return button(name,async event=>{
        const b=event.currentTarget; b.disabled=true;message('');
        try{await fn();}catch(e){message(e.message);} finally{b.disabled=false;}
      });}
      function showCard(node,canvas,name){if(cleanup)cleanup();cleanup=imagePreview(node,canvas,name);}
      dialog.querySelector('h2').textContent=titles[tool];
      if(!dialog.open)dialog.showModal();
      try{
        if(financeTools.includes(tool)){
          cleanup=root.ClassroomFinanceTools.mount(body,tool,{callApi:api,callPostApi:api,month:owner.month});return;
        }
        if(tool==='report'){
          const note=element('textarea');note.maxLength=500;note.rows=4;
          const id=crypto.randomUUID(), course=element('input'),time=element('input');
          course.value=owner.course||'';course.maxLength=100;time.value=owner.classTime||'';time.maxLength=40;
          body.append(element('p',owner.pageLabel+' · 教室系統 '+owner.version),field('相關課程（選填）',course),field('日期與時間（選填）',time),field('遇到什麼問題？',note),
            action('送出回報',async()=>{await api('saveClassroomScreenReport',{page:owner.page,version:owner.version,course:course.value,classTime:time.value,message:note.value,reportId:id});body.replaceChildren(element('p','已送到管理端的「老師畫面回報」。'));}));return;
        }
        message('讀取中…');
        if(tool==='preferences') {
          const data=await api('getClassroomAvailability');
          const prior=data.available || {days:[],venues:[],cross:true,start:'09:00',end:'22:00'};
          const days=checkGroup([[1,'一'],[2,'二'],[3,'三'],[4,'四'],[5,'五'],[6,'六'],[0,'日']],prior.days);
          const venues=checkGroup([['A/B','晴光 A、B'],['C/D','劍潭 C、D']],prior.venues);
          const start=timedInput(prior.start),end=timedInput(prior.end);
          const cross=choice([['yes','可跨館，預留 25 分鐘'],['no','同一天只接同館']]);
          cross.value=prior.cross?'yes':'no';
          async function save(remove) {
            const available={days:days.read(),venues:venues.read(),start:start.value,end:end.value,cross:cross.value==='yes'};
            if(!remove && (!available.days.length || !available.venues.length || !available.start || available.start>=available.end))
              throw Error('請選星期、館別及有效起訖時間。');
            await api('saveClassroomAvailability',{month:data.month,target:data.target,revision:data.revision,
              remove:remove?'yes':'no',available:JSON.stringify(available)});
            body.replaceChildren(element('p',remove?'已清除意願。':'已儲存。教室在邀請頁可查詢符合此時段的老師。'));
          }
          body.append(element('p',data.target+' 代課 · 填寫到 '+data.month+' 月底有效。只供教室篩選，不會替你領課或改掉已領的課。'),
            field('每週可代日',days.container),field('可代館別',venues.container),
            field('最早開始',start),field('最晚下課',end),field('換館',cross),action('儲存意願',()=>save(false)));
          if(data.available)body.append(action('清除這輪意願',()=>save(true)));
          message('');return;
        }
        if(tool==='matches') {
          const data=await api('getClassroomWillingTeachers');
          if(!data.items.length){message('目前沒有可比對的待領課程。');return;}
          const select=choice(data.items.map((s,i)=>[i,s.date+' '+s.time+' '+s.course]));
          const result=element('div'),roster=Array.from(document.querySelectorAll('.admin-teacher-checkbox'));
          body.append(field('選擇次月待領的課',select),result);
          function renderCandidates(){
            const slot=data.items[Number(select.value)];
            const matched=roster.filter(box=>slot.teachers.includes(box.value) && !box.disabled);
            result.replaceChildren(element('p',slot.teachers.length?'符合時間與館別的老師：'+slot.teachers.join('、'):'無符合意願的老師，仍可查看完整邀請名單。'),
              element('p','只比對本月填寫的意願、授課時段及換館。請另核對可教項目。原有邀請範圍不變。'));
            if(matched.length)result.append(action('只勾符合的 '+matched.length+' 位，回去確認',async()=>{
              if(roster.some(b=>!b.isConnected))throw Error('邀請頁已更新，請重新比對。');
              if(roster.some(b=>b.checked&&!matched.includes(b))&&!root.confirm('取代前面這輪已勾選的老師？'))return;
              for(const b of roster)if(!b.disabled)b.checked=matched.includes(b);
              for(const b of matched)b.dispatchEvent(new Event('change',{bubbles:true}));
              close();
            }));
          }
          select.addEventListener('change',renderCandidates);renderCandidates();message('');return;
        }
        if(tool==='handover') {
          const data=await api('getClassroomTeachingCard',{substituteId});
          const params={substituteId,key:data.key,revision:data.revision};
          body.append(element('h3',data.summary),element('p',(data.owner?'接手老師：':'原授課老師：')+data.counterpart));
          const labels=['器材與場地','上次進度','下次練習與注意事項'];
          if(data.owner){
            body.append(element('p','只寫教學內容，不填學生姓名、身體狀況或聯絡資訊。儲存後由接手老師在「我的代課」查看。'));
            const fields=labels.map((label,i)=>{
              const input=element('textarea',null,'claim-control');input.maxLength=120;input.rows=2;
              input.value=data.notes[i]||'';body.append(field(label,input));return input;
            });
            body.append(action('儲存交接',async()=>{
              const notes=fields.map(f=>f.value.trim());
              if(!notes.some(Boolean)&&!root.confirm('清空這堂課的交接內容？'))return;
              await api('saveClassroomTeachingCard',{...params,notes:JSON.stringify(notes)});
              body.replaceChildren(element('p',notes.some(Boolean)?'已儲存。接手老師可以在代課紀錄查看。':'已清除交接。'));
              message('');
            }));
          } else if(data.notes.some(Boolean)){
            data.notes.forEach((text,i)=>{if(text)body.append(element('strong',labels[i]),element('p',text));});
            if(!data.readAt)body.append(action('標為已讀',async()=>{
              const r=await api('ackClassroomTeachingCard',params);
              body.replaceChildren(element('p','已於 '+r.readAt+' 確認看過。'));
            }));
          } else {message('這堂還沒有交接內容。');return;}
          message(data.readAt?'接手老師已於 '+data.readAt+' 閱讀。':data.notes.some(Boolean)?'尚未標為已讀。':'');
          return;
        }
        if(tool==='weekChanges') {
          const choose=choice([[0,'本週'],[1,'下週']]),list=element('div');
          body.append(field('查看區間',choose),list);
          let serial=0;
          async function renderChanges(){
            const shift=Number(choose.value),request=++serial;
            list.replaceChildren();message('正在比對課表…');
            let data;
            try{data=await api('getClassroomTeachingWeek',{shift});}catch(e){if(serial===request)message(e.message);return;}
            if(request!==serial)return;
            message(data.initial?'第一次檢視，先確認這週的課表，再記錄為比較基準。':'和上次記錄相比，有 '+data.changes.length+' 堂異動。');
            list.append(element('p',data.week+' 起 · 只比對今天起的正課與代課。移出可能為停課、轉交或資料異動，請向教室確認。'));
            const desc=i=>[i.date.slice(5),i.start+'–'+i.end,i.room+' 教室',i.title].join(' · ');
            const groups=new Map();
            data.changes.forEach(c=>{
              const label=describeWeekChange(c,data.initial);
              const key=label==='換教室'?[c.to.date.slice(5),c.from.room+' → '+c.to.room,'時段不變'].join(' · '):'';
              if(!groups.has(key))groups.set(key,[]);
              groups.get(key).push({c,label});
            });
            groups.forEach((rows,key)=>{
              let section=list;
              if(key&&rows.length>=2){
                section=element('details');section.append(element('summary',key+' · '+rows.length+' 堂'));list.append(section);
              }
              rows.forEach(({c,label})=>{
                const card=element('article',null,'list-item single-column');
                card.append(element('strong',label));
                if(c.from)card.append(element('p','原本 '+desc(c.from)));
                if(c.to)card.append(element('p',desc(c.to)));
                section.append(card);
              });
            });
            if(data.initial||data.changes.length)list.append(action('記錄目前課表已看過',async()=>{
              choose.disabled=true;
              try{
                await api('ackClassroomTeachingWeek',{shift,version:data.version});
                list.replaceChildren(element('p','已記錄，下次可以只看異動。'));message('');
              }finally{choose.disabled=false;}
            }));
          }
          choose.addEventListener('change',renderChanges);await renderChanges();return;
        }
        if(tool==='reports'){
          const list=element('div');body.append(element('p','更新處理進度只供管理端追蹤，不會傳送訊息給老師。'),list);
          let offset=0;const more=action('載入較早回報',async()=>load());
          async function load(){const data=await api('getClassroomScreenReports',{offset});
            data.items.forEach(r=>{const box=element('article',null,'classroom-row');box.append(element('strong',r.teacher+' · '+r.at),
              element('p',r.message),element('small',[r.course,r.classTime,r.page,'v'+r.version].filter(Boolean).join(' ｜ ')));
              const status=choice(['待處理','處理中','已修復','已回覆'].map(s=>[s,s])),stamp=element('small');
              function show(){
                status.value=r.status||'待處理';
                stamp.textContent=[status.value,r.updatedBy,r.updatedAt].filter(Boolean).join(' · ');
              }
              show();
              box.append(stamp,field('處理進度',status),action('儲存進度',async()=>{
                if(status.value===r.status)return;
                status.disabled=true;
                try{
                  Object.assign(r,await api('saveClassroomReportStatus',{reportKey:r.reportKey,revision:r.revision,reportStatus:status.value}));
                  message('進度已儲存。');
                }finally{show();status.disabled=false;}
              }));
              list.append(box);});
            if(!data.items.length && !offset)list.append(element('p','目前沒有老師回報。'));
            offset=data.next;more.hidden=offset==null;message('');}
          body.append(more);await load();return;
        }
        if(tool==='checklist'){
          let record=await api('getClassroomOnboarding');
          const list=element('div');body.append(list);
          function render(){
            list.replaceChildren(element('p',(record.type==='formal'?'正式老師':record.type==='substitute'?'代課老師':'共用項目 · 身分待教室指定')+' ｜ 已完成 '+record.items.filter(i=>i.done).length+' / '+record.items.length));
            record.items.forEach(item=>{const input=element('input');input.type='checkbox';input.checked=item.done;
              const label=element('label',null,'classroom-check');label.append(input,document.createTextNode(item.label));list.append(label);
              input.addEventListener('change',async()=>{
                list.querySelectorAll('input').forEach(x=>x.disabled=true);
                try{record=await api('saveClassroomOnboardingItem',{item:item.id,done:input.checked,revision:record.revision});message('已儲存。');}
                catch(e){message(e.message);try{record=await api('getClassroomOnboarding');}catch(_){}}
                if(active())render();
              });
            });
          }
          render();body.append(action('複製清單給 LINE',async()=>{await copy(record.items.map(i=>(i.done?'☑ ':'☐ ')+i.label).join('\n'));message('已複製。');}));
        } else if(tool==='roster'){
          const rows=await api('getClassroomOnboardingRoster');
          const select=choice(rows.map((r,i)=>[i,r.teacher+' ｜ '+(r.type==='formal'?'正式':r.type==='substitute'?'代課':'待指定')+' ｜ '+r.items.filter(x=>x.done).length+'/'+r.items.length]));
          const detail=element('div');body.append(field('在職老師',select),detail);
          function render(){const r=rows[Number(select.value)];detail.replaceChildren();if(!r)return;
            const type=choice([['','選擇版本'],['formal','正式老師'],['substitute','代課老師']]);type.value=r.type;
            const missing=r.items.filter(i=>!i.done);
            detail.append(field('報到版本',type),action('儲存版本',async()=>{const data=await api('assignClassroomOnboarding',{teacher:r.teacher,type:type.value,revision:r.revision});rows[Number(select.value)]=data;
              select.selectedOptions[0].textContent=data.teacher+' ｜ '+(data.type==='formal'?'正式':'代課')+' ｜ '+data.items.filter(x=>x.done).length+'/'+data.items.length;render();message('已儲存。');}),
              element('h3','尚待確認（'+missing.length+'）'));
            missing.forEach(i=>detail.append(element('p','☐ '+i.label)));
          }
          select.addEventListener('change',render);render();
        } else if(tool==='calendar'){
          let state=await api('getClassroomCalendarStatus');
          function render(key){
            body.replaceChildren(element('p',state.active?'已開啟私人課表訂閱。':'可訂閱未來 32 天的個人課表。課程異動會在行事曆下次更新時顯示。'));
            if(key){
              const url=new URL(options.appUrl);url.search='';url.searchParams.set('action','teacherCalendar');url.searchParams.set('key',key);
              const box=element('input');box.readOnly=true;box.value=url.href;
              const apple=element('a','加入 Apple 行事曆','compact-button');apple.href=url.href.replace(/^https:/,'webcal:');
              body.append(field('私人網址，持有者可讀取你的課表',box),apple,action('複製訂閱網址',async()=>{await copy(box.value);message('已複製。');}),element('p','Google 日曆可在電腦版「其他日曆」選擇「透過網址新增」。'));
            }
            body.append(action(state.active?'更換訂閱網址':'建立私人訂閱網址',async()=>{
              if(state.active&&!root.confirm('更換後舊網址會失效，確定更換？'))return;
              const key=Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');
              state=await api('issueClassroomCalendar',{newKey:key,revision:state.revision});render(key);
            }));
            if(state.active)body.append(action('停用訂閱',async()=>{if(!root.confirm('停用目前的私人課表網址？'))return;state=await api('revokeClassroomCalendar',{revision:state.revision});render();}));
          }
          render();
        } else if(tool==='wallpaper'){
          const data=await api('getTeacherHomeDashboard'),select=choice([['1','下週'],['0','本週']]);
          const panel=element('div');body.append(field('顯示哪一週',select),panel);
          function render(){
            const dates=weekDates(data.today,Number(select.value)), lines=[];
            dates.forEach((date,i)=>{
              lines.push({heading:true,text:['週一','週二','週三','週四','週五','週六','週日'][i]+'   '+date.slice(5)});
              const items=data.scheduleByDate[date]||[];
              if(!items.length)lines.push({text:date<data.today?'已過日期，請參考歷史紀錄':'當天沒有排課'});
              items.forEach(item=>lines.push({text:[item.startTime+(item.endTime?'–'+item.endTime:''),item.room,item.title,item.kind==='waitlist'?'候補':''].filter(Boolean).join('  ')}));
            });
            showCard(panel,cardCanvas('我的一週課表',dates[0]+' — '+dates[6],lines,true,options.accent()),'週課表-'+dates[0].replace(/\//g,'-'));
          }
          select.addEventListener('change',render);render();
        } else if(tool==='recap'){
          const now=options.today(),max=Math.min(12,now.slice(0,4)==='2026'?Number(now.slice(5,7)):now.slice(0,4)>'2026'?12:0);
          const parts=[],failed=[],flags={total:true,substitutes:true,venues:true},filters=element('div'),panel=element('div');
          body.append(filters,panel);for(const [key,text] of [['total','授課堂數'],['substitutes','代課堂數'],['venues','場館分布']]){
            const box=element('input');box.type='checkbox';box.checked=true;const label=element('label',null,'classroom-check');label.append(box,document.createTextNode(text));filters.append(label);
            box.addEventListener('change',()=>{flags[key]=box.checked;render();});
          }
          function render(){
            if(!parts.length)return;
            const count=key=>parts.reduce((s,r)=>s+(Number(r[key])||0),0), lines=[];
            if(flags.total)lines.push({text:'授課 '+count('total')+' 堂'});
            if(flags.substitutes)lines.push({text:'其中代課 '+count('substitutes')+' 堂'});
            if(flags.venues)for(const venue of ['晴光','劍潭','館別待確認']){
              const value=parts.reduce((sum,r)=>sum+(r.venues[venue]||0),0);if(value)lines.push({text:venue+'   '+value+' 堂'});
            }
            if(!lines.length){panel.replaceChildren(element('p','請選擇至少一項要放在回顧卡上的統計。'));return;}
            const limited=failed.length||parts.some(r=>r.coverage!=='complete');
            const note=(limited?'依可核對紀錄':'統計至')+' '+now+' · '+parts.length+' 個月';
            showCard(panel,cardCanvas('我的 2026 空中回顧',note,lines,false,options.accent()),'Sherry-Aerial-2026-回顧');
          }
          for(let i=1;i<=max;i++){
            message('核對 '+i+' / '+max+' 月…');
            const month='2026-'+String(i).padStart(2,'0');
            try{const r=await api('getClassroomRecapMonth',{month});if(r.coverage==='missing')failed.push(month);else parts.push(r);}
            catch(e){if(!active())return;failed.push(month);}
          }
          render();message(parts.length?'已核對 '+parts.length+' 個月'+(failed.length?'。缺資料的月份 '+failed.join('、'):'')+(parts.some(r=>r.coverage==='partial')?'。部分月份採已發布薪資明細。':'。'):'目前沒有可核對的年度資料。');return;
        } else if(tool==='draw'){
          const campaigns=await api('getClassroomDrawCampaigns');if(!campaigns.length){message('目前沒有啟用的活動。');return;}
          const select=choice(campaigns.map(c=>[c.id,c.name])),grades=element('div'),rows=element('div');body.append(field('活動',select),element('p','資料來自目前的抽獎名單、領獎紀錄與已保留的核對註記。舊測試若已清除且沒有留下紀錄，無法逐筆還原。'),grades,rows);
          let activeGrade='',offset=0,seq=0;
          async function load(append){
            const seqNo=++seq;message('讀取抽獎名單與領獎紀錄中…');
            const result=await api('getClassroomDrawAudit',{campaignId:select.value,grade:activeGrade,offset:append?offset:0});if(seqNo!==seq)return;
            grades.replaceChildren();if(!append)rows.replaceChildren();
            Object.entries(result.grades).sort().forEach(([grade,n])=>grades.append(action(grade+' ｜ '+n.valid+' 筆中獎 · '+n.excluded+' 筆排除 · '+n.review+' 筆待核對',async()=>{activeGrade=grade;await load(false);})));
            result.items.forEach(r=>{const box=element('article',null,'classroom-row');
              box.append(element('strong',r.teacher+' · '+r.prize),element('p',[r.at,r.fulfillment,{valid:'計入',excluded:'排除',review:'待核對'}[r.status],r.reason].filter(Boolean).join(' ｜ ')));
              if(r.canMark){
                function mark(excluded,label){return action(label,async()=>{
                  const reason=root.prompt('填寫核對原因。這個註記只影響對帳統計。');if(!reason)return;
                  await api('markClassroomDrawAudit',{campaignId:select.value,id:r.id,fingerprint:r.fingerprint,revision:r.revision,excluded,reason});await load(false);
                });}
                if(r.status!=='excluded')box.append(mark(true,'標記測試並排除'));
                if(r.status==='excluded'||r.status==='review')box.append(mark(false,'確認計入'));
              }
              rows.append(box);
            });
            rows.querySelector('[data-more]')?.remove();offset=result.next;
            if(offset!=null){const more=action('更多紀錄',()=>load(true));more.dataset.more='1';rows.append(more);}
            message(Object.keys(result.grades).length?(activeGrade?'本級共 '+result.total+' 筆可核對紀錄。':'選擇獎級查看每一筆。'):'這個活動尚無可核對的中獎紀錄。');
          }
          select.addEventListener('change',()=>{activeGrade='';load(false).catch(e=>message(e.message));});await load(false);return;
        }
        message('');
      } catch(error){message(error.message||'無法載入，請稍後再試。');}
    }
    document.addEventListener('click',event=>{const entry=event.target.closest('[data-classroom-open]');if(entry){event.preventDefault();open(entry.dataset.classroomOpen,entry.dataset.substituteId);}});
    const logo=document.getElementById('classroom-egg');
    let taps=[], season=null;
    function seasonForLogo(){
      if (!season || Date.now()>season.expires) {
        season={expires:Date.now()+300000,promise:options.api('getClassroomSeason').then(data=>!!data.anniversary).catch(()=>false)};
      }
      return season.promise;
    }
    logo.addEventListener('click',()=>{
      const now=Date.now(), owner=options.context().teacher;
      if(!owner)return;
      taps=taps.filter(t=>now-t<1000);
      taps.push(now);
      const theme=seasonForLogo();
      if(taps.length<3)return;
      taps=[];
      const spr=element('span',null,'classroom-logo-surprise');
      spr.setAttribute('aria-hidden','true');
      const ns='http://www.w3.org/2000/svg',icon=document.createElementNS(ns,'svg'),shape=document.createElementNS(ns,'use');
      icon.setAttribute('viewBox','0 0 40 44');
      shape.setAttribute('href',Math.random()<.5?'#apparatus-hoop':'#apparatus-silks');
      icon.append(shape);spr.append(icon);logo.append(spr);
      theme.then(active=>{if(active && spr.isConnected && owner===options.context().teacher){
        spr.classList.add('classroom-anniversary-ball');spr.replaceChildren(document.createTextNode('★'));
      }});
      setTimeout(()=>spr.remove(),1400);
    });
    return {open,close};
  }
  const api={install,weekDates,fitText,titles};
  root.ClassroomPersonalTools=api;
  if(typeof module!=='undefined')module.exports=api;
})(typeof window==='undefined'?globalThis:window);

// Teacher-owned schedule proposals. Only the server supplies the active month,
// owner, grouping keys, permitted catalogue and revisions. No OB writes here.
(function(root) {
  'use strict';
  let panel = null;
  const stylesheet = `
  #monthly-requests {min-width:0; margin:12px 0 18px; color:var(--ink); line-height:1.55; font-size:14px; overflow-wrap:anywhere}
  #monthly-requests:empty {display:none}
  #monthly-requests details {background:var(--surface); border:1px solid var(--line); border-radius:14px}
  #monthly-requests summary {padding:13px 15px; color:var(--sea-800); font-size:16px; font-weight:700; cursor:pointer}
  #monthly-requests summary small {font-size:13px; color:var(--muted); margin-left:10px; font-weight:500}
  #monthly-requests .mr-body {padding:0 15px 15px}
  #monthly-requests .mr-bar {display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px}
  #monthly-requests .mr-bar strong {min-width:0; flex:1 1 10em}
  #monthly-requests .mr-muted {color:var(--muted); font-size:13px}
  #monthly-requests .mr-status {color:var(--sea-800); margin-block:8px; font-weight:600; white-space:pre-line}
  #monthly-requests .mr-status:empty {display:none}
  #monthly-requests .mr-error {color:var(--danger)}
  #monthly-requests :is(button,select,input,textarea) {font:inherit; max-width:100%; min-width:0}
  #monthly-requests button {min-height:40px; white-space:normal}
  #monthly-requests button:disabled {cursor:not-allowed; opacity:.72}
  #monthly-requests .mr-field {display:grid; grid-template-columns:minmax(0,1fr); gap:5px; margin-top:13px; font-weight:600}
  #monthly-requests :is(select,input[type=time],textarea) {display:block; width:100%; min-height:44px; padding:9px; background:var(--surface); color:var(--ink); border:1px solid var(--line-strong); border-radius:8px; font-weight:400; font-size:16px; text-overflow:ellipsis}
  #monthly-requests .mr-editor {margin:10px 0 16px; max-width:740px}
  #monthly-requests .mr-editor .mr-bar {margin-top:14px}
  #monthly-requests .mr-dates {display:flex; flex-wrap:wrap; gap:8px; margin:7px 0 0}
  #monthly-requests .mr-date {display:flex; align-items:center; min-height:44px; gap:8px; padding:8px 11px; border:1px solid var(--line); border-radius:8px; cursor:pointer; font-weight:600}
  #monthly-requests .mr-date:has(input:checked) {border-color:var(--sea-700); color:var(--sea-800); background:var(--aqua-100)}
  #monthly-requests .mr-warning {color:var(--warm); font-size:13px; margin-top:6px}
  #monthly-requests .mr-preview {margin:14px 0 9px; white-space:pre-line; padding:10px 12px; background:var(--soft); border-radius:8px}
  #monthly-requests .mr-history {border-top:1px solid var(--line); margin-top:16px; padding-top:14px}
  #monthly-requests article {border-top:1px solid var(--line); padding:12px 0; margin-top:9px; display:grid; gap:6px; grid-template-columns:minmax(0,1fr); justify-items:start; white-space:pre-line}
  #monthly-requests .mr-state {color:var(--sea-800); background:var(--aqua-100); font-weight:600; padding:3px 8px; border-radius:5px; font-size:13px}
  #monthly-requests .mr-history .mr-bar {width:100%}
  @media(max-width:480px){
    #monthly-requests summary small {display:block; margin:2px 0 0 17px}
    #monthly-requests summary {padding:12px}
    #monthly-requests .mr-body {padding:0 12px 12px}
  }`;
  function node(tag, text, cls) {
    const n = document.createElement(tag);
    if (text != null) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  }
  function button(text, onClick, cls = 'compact-button') {
    const b = node('button', text, cls);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }
  function field(name, input) {
    const n = node('label', null, 'mr-field');
    n.append(node('span', name), input);
    return n;
  }
  function option(value, text) {
    const o = node('option', text);
    o.value = value;
    return o;
  }
  function labelDate(date) {
    const d = new Date(date.replace(/\//g,'-') + 'T00:00:00Z');
    return !Number.isFinite(+d) ? date : (d.getUTCMonth()+1) + '/' + d.getUTCDate() + '（' + '日一二三四五六'[d.getUTCDay()] + '）';
  }
  function roomLabel(room) {
    return ({A:'晴光 A', B:'晴光 B', C:'劍潭 C', D:'劍潭 D'})[room] || room;
  }
  function clear() {
    if (panel) panel.replaceChildren();
    panel = null;
  }
  function mount(el, callPostApi) {
    clear();
    if (!el || typeof callPostApi !== 'function') return;
    panel = el;
    if (!document.getElementById('monthly-requests-style')) {
      const style = node('style', stylesheet);
      style.id = 'monthly-requests-style';
      document.head.append(style);
    }
    const shell = node('details'), heading = node('summary','次月調課申請');
    const wrap = node('div', null, 'mr-body'), status = node('div', null, 'mr-status');
    const refresh = button('更新', () => load()), bar = node('div', null, 'mr-bar');
    const title = node('strong'), body = node('div');
    heading.append(node('small', '每月 1～5 日申請 · 查進度'));
    status.setAttribute('role','status');
    bar.append(title, refresh);
    wrap.append(bar, status, body);
    shell.append(heading, wrap);
    el.append(shell);
    let busy = false, loaded = false;
    const active = () => panel === el && shell.isConnected && el.contains(shell);
    function notice(msg, failed = false) {
      status.textContent = msg;
      status.classList.toggle('mr-error', failed);
    }
    function pending(value) {
      busy = value;
      refresh.disabled = value;
      wrap.setAttribute('aria-busy', String(value));
      if (value) body.querySelectorAll('button,select,input,textarea').forEach(x => { x.disabled = true; });
    }
    async function load(message = '') {
      if (busy || !active()) return;
      pending(true);
      notice('讀取申請紀錄中…');
      try {
        const data = await callPostApi('getOwnAdjustments');
        if (!active()) return;
        if (!data || !/^\d{4}-\d{2}$/.test(data.month) || !data.teacher || !Array.isArray(data.items)
            || !Array.isArray(data.courses) || !Array.isArray(data.options)) throw Error('無法讀取調課資料。');
        loaded = true;
        title.textContent = data.teacher + ' · ' + data.month.replace('-', ' 年 ') + ' 月';
        body.replaceChildren(node('div', data.open === true
          ? '本月 5 日 23:59 前可申請。請假請在下方另外登記。'
          : '目前未開放。每月 1 日至 5 日 23:59 可申請調整下個月的課。','mr-muted'));
        if (data.open === true) editor(data);
        history(data);
        notice(message);
      } catch (error) {
        if (!active()) return;
        loaded = false;
        title.textContent = '次月調課';
        body.replaceChildren();
        notice([message, error.message, '請按「更新」再查一次。'].filter(Boolean).join('\n'), true);
      } finally { if (active()) pending(false); }
    }
    async function save(action, params, expected, success) {
      if (busy || !active()) return;
      pending(true);
      notice('送出中…');
      let result;
      try {
        result = await callPostApi(action, params);
        if (!active()) return;
        if (!result || result.ok !== true || !Array.isArray(result.items)
            || result.items.length !== expected) throw Error('未取得完整結果。');
      } catch (error) {
        if (!active()) return;
        // Do not allow an uncertain request to be repeated without re-reading.
        notice((error.message || '結果未確認。') + '\n請按「更新」核對申請紀錄，請勿重複送出。', true);
        pending(false);
        status.scrollIntoView({block:'center'});
        return;
      }
      pending(false);
      await load(success);
      if (active()) status.scrollIntoView({block:'center'});
    }
    function history(data) {
      const area = node('div',null,'mr-history');
      area.append(node('strong','我的申請（' + data.items.length + '）'));
      data.items.forEach(item => {
        const article = node('article'), line = node('div', null, 'mr-bar');
        const date = labelDate(item.date) + ' · ' + roomLabel(item.room);
        const change = item.time + ' ' + item.originalCourse + '\n→ ' + (item.targetTime || item.time) + ' ' + item.course;
        line.append(node('strong', date), node('span',item.status,'mr-state'));
        article.append(line, node('div',change));
        if (item.note) article.append(node('small','我的備註　' + item.note,'mr-muted'));
        if (item.reply) article.append(node('small','教室回覆　' + item.reply,'mr-muted'));
        if (item.status === '已同意') article.append(node('small','教室已同意，尚待核對 OB 課表。','mr-muted'));
        if (data.open === true && item.status === '待審核') article.append(button('撤回申請', () => {
          if (active() && !busy && root.confirm(date + '\n' + change + '\n\n確定撤回這一堂的調課申請？')) {
            save('withdrawOwnAdjustment',{id:item.id,version:item.version},1,'已撤回這一堂。');
          }
        }));
        area.append(article);
      });
      body.append(area);
    }
    function editor(data) {
      const area = node('div',null,'mr-editor'), origin = node('select'), fields = node('div');
      const groups = new Map(), activeIds = new Set(data.items.filter(i=>['待審核','已同意','已核對'].includes(i.status)).map(i=>String(i.calendarId)));
      const blocked = c => c.reason || (activeIds.has(String(c.calendarId)) ? '已有調課申請' : '');
      data.courses.forEach(c => {
        const key = c.group || String(c.calendarId);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(c);
      });
      const list = Array.from(groups.values());
      if (!list.length) { body.append(node('p','目前沒有次月原課。')); return; }
      origin.append(option('','請選擇原課'));
      list.forEach((courses,i) => {
        const c = courses[0];
        origin.append(option(String(i),[c.time,roomLabel(c.room),c.course,'共 '+courses.length+' 堂'].join(' · ')));
      });
      area.append(field('1　我的原課', origin), fields);
      body.append(area);
      origin.addEventListener('change', () => {
        fields.replaceChildren();
        if (origin.value === '') return;
        const courses = list[Number(origin.value)], course = courses[0];
        const available = courses.filter(c=>!blocked(c)), checks = [];
        const top = node('div',null,'mr-bar'), dates = node('div',null,'mr-dates');
        const all = button('全選日期', () => {
          const value = checks.some(pair => !pair.input.checked);
          checks.forEach(pair => { pair.input.checked = value; });
          update();
        });
        top.append(node('strong','2　要調整的日期'));
        if (available.length > 1) top.append(all);
        fields.append(top, dates);
        courses.forEach(c=>{
          const reason = blocked(c);
          if (reason) {
            fields.append(node('div',labelDate(c.date) + '　' + reason, 'mr-warning'));
            return;
          }
          const input = node('input'), label = node('label',null,'mr-date');
          input.type = 'checkbox';
          input.checked = courses.length === 1;
          input.addEventListener('change',update);
          checks.push({input, course:c});
          label.append(input, node('span',labelDate(c.date)));
          dates.append(label);
        });
        if (!checks.length) return;
        const target = node('select'), time = node('input'), note = node('textarea');
        target.append(option('', '沿用 ' + course.course));
        data.options.filter(o => o.room === course.room && o.promotionType === course.promotionType
          && o.classId && String(o.classId) !== String(course.classId)).forEach(o => target.append(option(o.classId, o.course)));
        time.type = 'time';
        time.value = course.time;
        note.maxLength = 300;
        note.rows = 2;
        note.placeholder = '例如只調整這兩週';
        const preview = node('div',null,'mr-preview');
        preview.setAttribute('aria-live','polite');
        const selected = () => checks.filter(p => p.input.checked).map(p => p.course);
        const send = button('送出申請', submit, 'primary-button');
        fields.append(field('3　調整後的課程與難度',target),
          field('開始時間',time),field('備註（選填）',note),preview,send);
        target.addEventListener('change',update);
        time.addEventListener('input',update);
        time.addEventListener('change',update);
        function update() {
          const rows = selected();
          all.textContent = rows.length === checks.length ? '清除日期' : '全選日期';
          const problem = !rows.length ? '請勾選要調整的日期。'
            : rows.length > 31 ? '一次最多選 31 堂。'
            : !/^([01]\d|2[0-3]):[0-5]\d$/.test(time.value) ? '請填寫完整的開始時間。'
            : !target.value && time.value === course.time ? '請調整課程、難度或開始時間。' : '';
          const description = rows.map(c=>labelDate(c.date)).join('、') + '\n' + roomLabel(course.room) +
            '　' + course.time + ' ' + course.course + '\n→ ' + time.value + ' ' +
            (target.value ? target.selectedOptions[0].textContent : course.course);
          preview.textContent = problem || description;
          send.disabled = !!problem;
          send.textContent = rows.length ? '送出 ' + rows.length + ' 堂調課申請' : '送出調課申請';
          return !problem && description;
        }
        function submit() {
          if (!active() || busy || !fields.contains(send)) return;
          const description = update();
          if (!description || !root.confirm(description + '\n\n送交教室審核？課表要等 OB 核對完成才會更新。')) return;
          const rows = selected();
          save('submitOwnAdjustments', {
            items:JSON.stringify(rows.map(c=>({calendarId:c.calendarId,version:c.version}))),
            targetTime:time.value === course.time ? '' : time.value, classId:target.value, note:note.value.trim()
          }, rows.length, '已送出 ' + rows.length + ' 堂，等待教室審核。');
        }
        update();
      });
    }
    shell.addEventListener('toggle',()=>{if(shell.open && !loaded)load();});
  }
  root.MonthlyRequests = {mount,clear};
})(typeof window === 'undefined' ? globalThis : window);

(function(root) {
  'use strict';
  const channels = [['line','官方 LINE'],['sherry','現場 · 雪莉老師'],['tako','現場 · Tako 店長'],['other','現場 · 其他老師']];
  function node(tag, text, cls) {
    const el = document.createElement(tag);
    if (text != null) el.textContent = text;
    if (cls) el.className = cls;
    return el;
  }
  function input(placeholder, max) {
    const el = node('input');
    el.placeholder = placeholder;
    el.setAttribute('aria-label', placeholder);
    el.maxLength = max;
    el.autocomplete = 'off';
    return el;
  }
  function options(label, rows) {
    const select = node('select');
    select.setAttribute('aria-label',label);
    for (const [key,name] of rows) {
      const opt=node('option',name);opt.value=key;select.append(opt);
    }
    return select;
  }
  function row(...children) {
    const el = node('div',null,'vvb-row');
    el.append(...children);
    return el;
  }
  function cash(value) {
    return 'NT$ ' + value.toLocaleString('zh-TW',{maximumFractionDigits:2});
  }
  root.vvipOtherBenefits = function(container,member,month,entries,run,pending,focusRef) {
    const zone = node('div',null,'vvb-panel');
    const style = node('style',`
      .vvb-panel{font-size:14px;line-height:1.6;min-width:0;overflow-wrap:anywhere}
      .vvb-panel details{padding:10px 0;border-top:1px solid var(--line,#c9bfc6)}
      .vvb-panel summary{font-weight:700;cursor:pointer}
      .vvb-panel small{display:block;color:var(--muted,inherit);font-size:13px;margin:6px 0}
      .vvb-panel .vvb-row{display:flex;flex-wrap:wrap;align-items:center;gap:7px;margin-top:8px;min-width:0}
      .vvb-panel :is(input,select){flex:1 1 135px;max-width:100%;min-width:0;padding:8px;border:1px solid var(--line,#c9bfc6);background:var(--surface,#fff);border-radius:8px;font:inherit;font-size:16px;color:inherit;box-sizing:border-box}
      .vvb-panel .compact-button{white-space:normal;min-height:40px;margin:0;text-align:start;font-size:14px}
      .vvb-panel .vvb-ok{padding:6px 9px;font-weight:650}
      .vvb-panel [role=status]:not(:empty){margin:8px 0;padding:8px 10px;border-inline-start:3px solid var(--sea-600,currentColor);background:var(--aqua-100,transparent)}
    `);
    container.append(zone);
    zone.append(style);
    let busy = false;
    function section(title, open=false) {
      const el = node('details'), status = node('div');
      status.setAttribute('role','status');el.open=open;
      const body = node('div');
      el.append(node('summary',title),body,status);zone.append(el);
      function button(label, fn) {
        const btn = node('button',label,'compact-button');
        btn.type='button';
        btn.addEventListener('click',async()=>{
          if (busy || !zone.isConnected) return;
          busy=true;
          const locked = [...zone.querySelectorAll('button,input,select')].filter(n=>!n.disabled);
          locked.forEach(n=>{n.disabled=true;});
          status.textContent='';
          try {
            await fn(async payload=>{
              status.textContent='核對中…';
              const result=await run(payload);
              if (!result) throw Error('未收到結果，請重新整理確認。');
              status.textContent=result.message || '';
              return result;
            });
          } catch (err) {
            status.textContent=err.message || '未完成，請重新整理後核對。';
          } finally {
            locked.forEach(n=>{n.disabled=false;});
            busy=false;
          }
        });
        return btn;
      }
      return {body,button};
    }
    const outcomes=[
      ['medical','病假 · 已核對就醫證明'],
      ['replacement','已由其他同學接替'],
      ['switch','已換課'],
      ['denied','未核准'],
      ['closed','已核實整堂關課及通知']
    ];
    const leaveRows=entries.filter(e=>e.memberId===member.memberId && e.month===month &&
      (!focusRef || e.ref===focusRef) && /^leave(Request|Close)$/.test(e.kind));
    const closed=new Map(leaveRows.filter(e=>e.kind==='leaveClose').map(e=>[e.ref,e.detail.outcome]));
    for(const request of leaveRows.filter(e=>e.kind==='leaveRequest')){
      const {ref,detail}=request;
      const leave=section((closed.has(ref)?'一般請假 · 已結案':'一般請假待審核')+' · '+detail.label,!closed.has(ref));
      leave.body.append(node('small','本筆不占 VVIP 免費取消額度。'));
      if(closed.has(ref)){
        leave.body.append(node('strong',outcomes.find(o=>o[0]===closed.get(ref))?.[1] || '已登記處理結果'));
        continue;
      }
      const cutoff=detail.deadlineMs ?? detail.time-(detail.belowMinimum?7200000:3600000);
      const expired=()=>!Number.isFinite(cutoff) || Date.now()>cutoff || (pending?.ref===ref && pending.expired);
      const count=Number.isInteger(detail.after) && Number.isInteger(detail.minimum)?
        '申請時試算退選後剩 '+detail.after+' 人，最低開課 '+detail.minimum+' 人。':'';
      leave.body.append(node('strong',(detail.belowMinimum?'人數不足 · ':'')+'辦理期限 '+detail.deadline),
        node('small',count+'請再核對 OB 的預約、人數與處理紀錄，避免重複退點。'));
      if(expired())leave.body.append(node('strong','已逾時，僅能補登已核實的處理結果，請勿再退選。'));
      leave.body.append(
        node('small','退選後人數不足須在開課至少 2 小時前完成請假，逾時無法退點或補課。若要關課，請在 OB 處理並通知授課老師和其他同學。'),
        node('small','開課前 24 小時內，病假請在官 LINE 核對就醫證明，或確認社群有同學接替。其餘請協助核對可換的課程。'));
      const choice=options('一般請假處理結果',[['','選擇已核實的處理結果'],...outcomes]);
      leave.body.append(row(choice,leave.button('登記處理結果',async send=>{
        const result=outcomes.find(o=>o[0]===choice.value);
        if(!result)throw Error('請先選擇已核實的處理結果。');
        const timing=expired()?'已逾時，僅補登已核實的處理結果。':'';
        if(root.confirm(member.name+'　'+detail.label+'\n'+timing+'確認已完成核對並登記「'+result[1]+'」？\n只在教室結案，不會操作 OB、通知師生或扣用 VVIP 額度。'))
          await send({action:'leaveClose',ref,outcome:result[0]});
      })),node('small','登記只會在教室結案，不會代操作 OB 或發送關課通知。'));
    }
    if(focusRef && pending?.generalLeave)return;
    const logs=entries.filter(e=>e.month===month && /^cancel(Hold|Release|Confirm)$/.test(e.kind));
    const last=logs[logs.length-1], used=logs.find(e=>e.kind==='cancelConfirm');
    const hold=last && last.kind==='cancelHold' ? last : null;
    const cancel=section('免費取消 · '+(used?'本月已用':hold?'待核銷':'本月可用 1 次'),!!hold && !used);
    cancel.body.append(node('small','依課程月份計算。開課前至少 1 小時完成取消，扣除保留後仍須達最低開課人數。'));
    if (used || hold) {
      const event = used || hold;
      cancel.body.append(node('strong',event.detail.label));
      if (hold && !used) {
        const detail=hold.detail;
        const expired=(pending?.expired && pending.time===detail.time) || Date.now()>detail.time-3600000;
        const source=detail.source==='member'?'學員申請，收到 OB 異動後會自動核對。':'管理端保留，請手動核對。';
        const timing=!Number.isFinite(detail.time)?'無法確認期限，請只核對紀錄。':
          expired?'已逾時，請勿再退選。僅核對先前是否已辦理退點，未辦理請解除保留。':
          '請先查看 OB 是否已辦理。若仍在期限內且退選後達開課門檻，店長才能在 OB 辦理退選退點。';
        cancel.body.append(node('small',source+'目前僅保留額度，尚未核銷。'),
          node('strong','辦理期限 '+detail.deadline),node('small',timing));
        const result=node('div');
        let revision=0,lowSeats=false;
        const reset=()=>{revision++;result.replaceChildren();};
        const lowMessage=()=>Date.now()>detail.time-7200000?
          '已不足 2 小時，依規定無法退點或補課，確認 OB 未退選後請解除保留。':
          '請勿直接退選，請轉一般請假。人數不足須在開課至少 2 小時前完成請假。';
        if (!expired && Number.isFinite(detail.time)) {
          const inspect=cancel.button('退選前即時核對',async send=>{
            reset();
            const started=Date.now();
            let check;
            try {check=await send({action:'cancelInspect',ref:hold.ref});}
            catch(err){
              if(!/低於最低/.test(err.message))throw err;
              lowSeats=true;
              throw Error(err.message+lowMessage());
            }
            lowSeats=check.belowMinimum===true || check.after<check.minimum;
            if(lowSeats)throw Error(lowMessage());
            const ttl=Math.min(60000,check.deadlineMs-check.checkedAt+1)-(Date.now()-started);
            if (!Number.isFinite(ttl) || ttl<=0) throw Error('核對結果已過期，請重新確認。');
            const current=revision;
            const expires=Date.now()+ttl;
            const copied=node('small');
            const copy=cancel.button('複製學員 Email',async()=>{
              if (current!==revision || Date.now()>=expires) {reset();throw Error('請重新核對。');}
              try {
                await root.navigator.clipboard.writeText(member.email);
                copied.textContent='已複製，可貼到 OB 搜尋。';
              } catch (_) {copied.textContent='無法自動複製，請選取上方 Email。';}
            });
            result.append(node('strong','扣除本次與其他保留後剩 '+check.after+' 人，最低 '+check.minimum+' 人。'),
              node('small',check.label+' · 場次 '+check.calendarId+' · 預約 '+check.reservationId),
              node('small','最晚 '+check.deadline+' 完成。請在 OB 再確認人數，只辦理這筆本人預約的免罰退點，請勿取消整堂課。'),
              row(copy,copied));
            root.setTimeout?.(()=>{
              if (current===revision && result.isConnected)
                result.replaceChildren(node('small','核對結果已過期，請重新確認。'));
            },ttl);
          });
          result.setAttribute('role','status');
          const transfer=cancel.button('轉一般請假',async send=>{
            reset();
            if(lowSeats && Date.now()>detail.time-7200000)throw Error(lowMessage());
            if(Date.now()>detail.time-3600000)throw Error('已逾時，僅可核對先前辦理的紀錄。');
            if(root.confirm(member.name+'　'+detail.label+'\n確認 OB 還沒退選，改由 Tako 審核一般請假？會解除本次 VVIP 額度保留並通知 Tako，不會變更 OB。'))
              await send({action:'leaveTransfer',ref:hold.ref});
          });
          cancel.body.append(row(inspect),result,
            node('small','病假或退選後人數不足，請在 OB 退選前轉一般請假，避免扣用額度。若人數不足，須提前至少 2 小時完成請假。'),
            row(transfer));
        }
        cancel.body.append(row(cancel.button('核對 OB 退點並核銷',async send=>{
            reset();
            if (lowSeats)throw Error(lowMessage());
            if (root.confirm(member.name+'　'+hold.detail.label+'\n確認已在 OB 辦理？核對成功後會使用本月額度。'))
              await send({action:'cancelConfirm',ref:hold.ref});
          }),cancel.button('解除保留',async send=>{
            reset();
            if (root.confirm('確定放棄這次保留？不會更動 OB。')) await send({action:'cancelRelease',ref:hold.ref});
          })));
      }
    } else {
      const calendar=input('OB 場次編號',18), finder=node('div'), commit=node('div');
      calendar.inputMode='numeric';
      calendar.addEventListener('input',()=>{commit.replaceChildren();finder.replaceChildren();});
      const load = cancel.button('找本月預約',async send=>{
        finder.replaceChildren();commit.replaceChildren();calendar.value='';
        const result=await send({action:'cancelList'});
        if (!result.items.length) return;
        const select=options('本人預約',[['','選擇本人預約'],...result.items.map(item=>[item.calendarId,item.label])]);
        select.addEventListener('change',()=>{calendar.value=select.value;commit.replaceChildren();});
        finder.append(row(select));
      });
      const preview = cancel.button('核對取消資格',async send=>{
        commit.replaceChildren();
        const result=await send({action:'cancelPreview',calendarId:calendar.value});
        if (!result.version || !result.info) return;
        commit.append(row(cancel.button('保留本次額度',async save=>{
          if (root.confirm(member.name+'\n'+result.message+'\n只保留額度，不會直接取消 OB 預約。'))
            await save({action:'cancelHold',calendarId:result.info.calendarId,version:result.version});
        })));
      });
      cancel.body.append(row(load),finder,row(calendar,preview),commit);
    }

    if(focusRef)return;
    const shopRows = entries.filter(e=>e.kind==='shopRecord' && e.month===month);
    const shop = section('周邊商品 · 95 折試算'+(shopRows.length?' · 已登記 '+shopRows.length+' 筆':''));
    const source=options('購買管道',[['','選擇購買管道'],...channels]), price=input('商品原價（元）',7);
    price.inputMode='numeric';
    const total=node('output'), order=input('購買單號',40);
    function update() {
      const v=price.value.trim(), valid=/^[1-9]\d{0,6}$/.test(v);
      total.textContent=!source.value || !v ? '' : !valid ? '請填原價整數。' : source.value==='other' ?
        '原價 '+cash(+v) : '95 折 '+cash(+v*95/100)+'　省 '+cash(+v*5/100);
    }
    source.addEventListener('change',update);price.addEventListener('input',update);
    shop.body.append(node('small','官方 LINE、現場向雪莉或 Tako 購買享 95 折。其他老師現場販售照原價。'),
      row(source,price),row(total),row(order,shop.button('登記購買',async send=>{
        if (!source.value || !/^[1-9]\d{0,6}$/.test(price.value.trim()) || !order.value.trim()) throw Error('請填寫購買管道、原價與單號。');
        if (root.confirm(member.name+' · '+month+'\n'+total.textContent+'\n只登記福利，不會收款或開發票。'))
          await send({action:'shopRecord',original:price.value.trim(),channel:source.value,ref:order.value.trim()});
      })));
    for (const item of shopRows) {
      const channel=channels.find(c=>c[0]===item.detail.channel);
      shop.body.append(node('small',[item.ref,channel && channel[1],cash(item.detail.amount)].join(' · ')));
    }
    const milestones=[['community','加入社群'],['card','領會員卡'],['welcome','領入會禮']];
    const done = kind=>entries.some(e=>e.kind===kind);
    const gifts=section('入會進度 · '+milestones.filter(([kind])=>done(kind)).length+' / 3');
    const checklist = row();
    for (const [kind,label] of milestones) {
      checklist.append(done(kind)?node('span','✓ 已'+label,'vvb-ok'):gifts.button(label,async send=>{
        if (root.confirm('確認 '+member.name+' 已'+label+'？')) await send({action:'milestone',kind});
      }));
    }
    const name=input('回饋小禮的活動名稱',32);
    gifts.body.append(checklist,row(name,gifts.button('登記回饋小禮',async send=>{
      if (!name.value.trim()) throw Error('請填活動名稱。');
      if (root.confirm('確認 '+member.name+' 已領取「'+name.value.trim()+'」小禮？'))
        await send({action:'milestone',kind:'gift',ref:name.value.trim()});
    })));
    for (const gift of entries.filter(e=>e.kind==='gift')) gifts.body.append(node('small','✓ '+gift.month+'　'+gift.ref));
  };
})(typeof window === 'undefined' ? globalThis : window);
