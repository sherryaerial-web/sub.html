(function(root) {
  'use strict';
  function element(tag, value, cls) {
    const node=document.createElement(tag);
    if (value!=null) node.textContent=value;
    if (cls) node.className=cls;
    return node;
  }
  const titles={checklist:'我的報到清單',roster:'新老師報到進度',report:'回報這個畫面',reports:'老師畫面回報',calendar:'訂閱我的課表',wallpaper:'週課表鎖屏桌布',recap:'2026 年度回顧卡',draw:'抽獎逐筆對帳',bell:'鈴鐺公告',drift:'發布後來源異動',comparison:'跨月薪資差額',deadline:'36 小時核薪進度'};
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
  function install(options) {
    const dialog=document.getElementById('classroom-tool-dialog'), body=dialog.querySelector('[data-tool-body]'), status=dialog.querySelector('[role=status]');
    let epoch=0,cleanup=null;
    function clear(){epoch++;if(cleanup)cleanup();cleanup=null;body.replaceChildren();status.textContent='';}
    function close(){if(dialog.open)dialog.close();clear();}
    dialog.querySelector('[data-tool-close]').addEventListener('click',close);
    // A queued close from the last tool must not dispose a newly opened report or download.
    dialog.addEventListener('close',()=>{if(!dialog.open)clear();});
    async function open(tool){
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
    document.addEventListener('click',event=>{const entry=event.target.closest('[data-classroom-open]');if(entry){event.preventDefault();open(entry.dataset.classroomOpen);}});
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
