(function(root) {
  'use strict';
  const palettes = Object.freeze([
    {id:'spring',label:'新春棗紅',primary:'#873f3b',secondary:'#f0dfcc',surface:'#fffcf6',page:'#f7f1e8',nav:'#f2e6d6',ink:'#482e2d',muted:'#705851',line:'#e1ceba',edge:'#c8a474',strong:'#6c2b26'},
    {id:'blue',label:'霧藍 × 珍珠灰',primary:'#707c83',secondary:'#dfe5e8',surface:'#fafbfc',page:'#eef1f2',nav:'#e3e8eb',ink:'#3d4246',muted:'#6a7379',line:'#cdd5d9',edge:'#9aaeb7',strong:'#53656f'},
    {id:'original',label:'原本配色',primary:'#786c64',secondary:'#eee0dc',surface:'#fffdf9',page:'#f3f0eb',nav:'#ebe5dd',ink:'#403936',muted:'#776f68',line:'#d8d0c7',edge:'#ad8175',strong:'#665851'},
    {id:'rose',label:'藕粉 × 暖灰',primary:'#857377',secondary:'#e9dcdf',surface:'#fdfaf9',page:'#f3efee',nav:'#eae3e2',ink:'#443d3f',muted:'#756b6d',line:'#d9ced0',edge:'#b59b9f',strong:'#6e5b61'},
    {id:'sage',label:'鼠尾草 × 米白',primary:'#717a70',secondary:'#dfe5dd',surface:'#fcfcf8',page:'#f0f1eb',nav:'#e5e8df',ink:'#3c433c',muted:'#6b7369',line:'#cfd5cb',edge:'#a1ad9c',strong:'#596753'},
    {id:'christmas',label:'冬日松綠',primary:'#567365',secondary:'#e5cfcb',surface:'#fdfbf6',page:'#f4f2ea',nav:'#e3ebe2',ink:'#344137',muted:'#5b6d61',line:'#d0d9cc',edge:'#ac797c',strong:'#3d5d4d'},
    {id:'lilac',label:'灰紫 × 淡藕',primary:'#7b7482',secondary:'#e5dfe9',surface:'#fcfafc',page:'#f1eef3',nav:'#e8e2ea',ink:'#423e46',muted:'#726b77',line:'#d5ceda',edge:'#ac9eb6',strong:'#65586e'},
    {id:'stone',label:'石灰 × 霧白',primary:'#737675',secondary:'#e2e5e3',surface:'#fbfbf9',page:'#f0f1ee',nav:'#e6e7e3',ink:'#3e4140',muted:'#6e736f',line:'#d1d5d1',edge:'#a3aca6',strong:'#59635c'}
  ].map(Object.freeze));
  const defaultPalette = palettes[0];
  const fields = ['schemaVersion','mode','presetId','primary','secondary','revision','updatedAt'];
  const roomDefaults = Object.freeze({A:'circle', B:'diamond', C:'triangle', D:'star'});
  const roomSymbolOptions = Object.freeze([
    {id:'none',label:'無符號',symbol:''}, {id:'circle',label:'圓形',symbol:'○'},
    {id:'diamond',label:'菱形',symbol:'◇'}, {id:'triangle',label:'三角形',symbol:'△'},
    {id:'star',label:'星形',symbol:'☆'}, {id:'square',label:'方形',symbol:'□'}, {id:'heart',label:'愛心',symbol:'♡'}
  ].map(Object.freeze));
  const roomIds = Object.keys(roomDefaults);
  const deviceChoices = {readingSize:['standard','large'], colorScheme:['light','dark','system'], stamp:['none','hoop','hammock','silks']};
  const validSymbol = id => roomSymbolOptions.some(option => option.id === id);
  function roomSymbol(room, appearance) {
    const match = typeof room === 'string' && /^([A-D])(?:\s*教室)?$/i.exec(room.trim());
    if (!match || !appearance) return '';
    const device = appearance.device || appearance;
    const id = device.roomSymbols && device.roomSymbols[match[1].toUpperCase()];
    return roomSymbolOptions.find(option => option.id === id)?.symbol || '';
  }
  function devicePreferences(raw = {}, legacySize = 'standard') {
    const result = {readingSize:legacySize === 'large' ? 'large' : 'standard', colorScheme:'light', stamp:'none', roomSymbols:{...roomDefaults}};
    for (const [key, options] of Object.entries(deviceChoices)) {
      if (options.includes(raw?.[key])) result[key] = raw[key];
    }
    for (const room of roomIds) {
      const id = raw?.roomSymbols?.[room];
      if (validSymbol(id)) result.roomSymbols[room] = id;
    }
    return result;
  }
  const sameSymbols = (a,b) => roomIds.every(room => a.roomSymbols[room] === b.roomSymbols[room]);
  function deviceChangeLabel(a,b) {
    if (a.colorScheme !== b.colorScheme || a.stamp !== b.stamp || !sameSymbols(a,b)) return '裝置外觀設定';
    return a.readingSize !== b.readingSize ? '閱讀字級' : '';
  }
  const hex = value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
  const clone = value => value ? {...value} : null;
  function defaultPreference() {
    return {schemaVersion:1,mode:'preset',presetId:defaultPalette.id,primary:defaultPalette.primary,secondary:defaultPalette.secondary,revision:0,updatedAt:''};
  }
  function validate(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        Object.keys(value).length !== fields.length || Object.keys(value).some(k => !fields.includes(k)) ||
        value.schemaVersion !== 1 || !['preset','custom'].includes(value.mode) ||
        !Number.isSafeInteger(value.revision) || value.revision < 0 ||
        !hex(value.primary) || !hex(value.secondary) || typeof value.updatedAt !== 'string') return null;
    const palette = palettes.find(p => p.id === value.presetId);
    if (!palette || (value.mode === 'preset' &&
        (value.primary.toLowerCase() !== palette.primary || value.secondary.toLowerCase() !== palette.secondary))) return null;
    if (value.revision === 0 ? value.updatedAt !== '' :
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value.updatedAt) || !Number.isFinite(Date.parse(value.updatedAt))) return null;
    return {...value,primary:value.primary.toLowerCase(),secondary:value.secondary.toLowerCase()};
  }
  function storedPreference(value) {
    const pref=validate(value);
    // Map previous defaults only on read. Users can still save each as an explicit preset.
    if (pref && pref.revision===0 && pref.mode==='preset' && ['original','christmas','blue'].includes(pref.presetId)) return defaultPreference();
    return pref;
  }
  const sameContent = (a,b) => !!a && !!b && ['mode','presetId','primary','secondary'].every(k => a[k] === b[k]);
  function reconcileSavedPreference(serialized, result, finished) {
    let draft;
    try { draft = validate(JSON.parse(serialized)); } catch (_) { return null; }
    const current = result?.available === true && storedPreference(result.preference);
    if (!draft || !current || current.revision < draft.revision) return null;
    if (sameContent(current, draft)) {
      if (current.revision > draft.revision || finished) return {saved:true, preference:current};
    } else if (finished) {
      return {saved:false, reason:'readback_mismatch', current};
    }
    return null;
  }
  const rgb = color => color.slice(1).match(/../g).map(v => parseInt(v,16));
  function mix(a,b,amount) {
    const other=rgb(b);
    return '#' + rgb(a).map((v,i) => Math.round(v*(1-amount)+other[i]*amount).toString(16).padStart(2,'0')).join('');
  }
  function luminance(color) {
    return rgb(color).map(v => v/255).map(v => v <= .04045 ? v/12.92 : Math.pow((v+.055)/1.055,2.4))
      .reduce((sum,v,i) => sum + v*[.2126,.7152,.0722][i],0);
  }
  const contrast = (a,b) => (Math.max(luminance(a),luminance(b))+.05)/(Math.min(luminance(a),luminance(b))+.05);
  const foreground = (color,preferred) => contrast(preferred,color)>=4.5 ? preferred :
    contrast('#000000',color) >= contrast('#ffffff',color) ? '#000000' : '#ffffff';
  function readable(color,backgrounds,toward='#000000') {
    let value=color;
    for (let i=0;i<100 && backgrounds.some(bg => contrast(value,bg)<4.5);i++) value=mix(value,toward,.08);
    return value;
  }
  function themeTokens(value,scheme='light') {
    const p=validate(value) || defaultPreference(), base=palettes.find(b => b.id===p.presetId), original=base.id==='original';
    const spring = base.id==='spring' && p.mode==='preset' && scheme!=='dark';
    const accents={
      '--appearance-primary':p.primary,'--appearance-on-primary':foreground(p.primary,spring?base.surface:'#fffdf9'),
      '--appearance-secondary':p.secondary,'--appearance-on-secondary':foreground(p.secondary,spring?'#682e2c':base.strong)
    };
    if (scheme === 'dark') {
      const page=mix('#141416',base.primary,.07), surface=mix('#1f2022',base.primary,.10);
      const nav=mix('#191a1c',base.primary,.12), soft=mix('#29292b',base.primary,.12);
      const aqua100=mix('#242527',p.secondary,.13), aqua50=mix('#211f22',p.secondary,.07);
      const backgrounds=[surface,page,nav,soft,aqua100,aqua50];
      const textOnDark = color => readable(color,backgrounds,'#ffffff');
      return {
        '--ink':mix('#f7f5f2',base.secondary,.12),'--muted':textOnDark(mix('#c4bfc0',base.secondary,.14)),
        '--subtle':textOnDark(mix('#aaa6a6',base.primary,.10)),'--line':mix('#47464a',base.primary,.16),
        '--line-strong':mix('#777277',base.primary,.20),'--surface':surface,'--page':page,'--soft':soft,
        '--sea-800':textOnDark(mix(p.primary,'#ffffff',.76)),'--sea-700':textOnDark(mix(p.primary,'#ffffff',.58)),
        '--sea-600':textOnDark(mix(p.primary,'#ffffff',.48)),'--aqua-100':aqua100,'--aqua-50':aqua50,
        ...accents,
        '--appearance-nav':nav,'--appearance-edge':mix(p.primary,'#ffffff',.31)
      };
    }
    const {surface,page,nav}=base;
    const soft=spring?'#fbf5ec':original?'#f7f3ee':mix(base.secondary,'#ffffff',.82);
    const aqua100=p.mode==='preset'?p.secondary:mix(p.secondary,'#ffffff',.88);
    const aqua50=spring?'#f9eee1':original && p.mode==='preset'?'#f6efeb':mix(p.secondary,'#ffffff',.95);
    const backgrounds=[surface,page,nav,soft,aqua100,aqua50];
    return {
      '--ink':base.ink,
      '--muted':readable(base.muted,backgrounds),
      '--subtle':readable(spring?'#786056':original?'#938781':mix(base.muted,'#ffffff',.15),backgrounds),
      '--line':base.line,
      '--line-strong':spring?'#c6a687':original?'#bfb4aa':mix(base.primary,'#ffffff',.45),
      '--surface':surface,'--page':page,'--soft':soft,
      '--sea-800':base.strong,
      '--sea-700':readable(p.primary,backgrounds),
      '--sea-600':readable(original?'#8f7d74':p.primary,backgrounds),
      '--aqua-100':aqua100,'--aqua-50':aqua50,
      ...accents,
      '--appearance-nav':nav,'--appearance-edge':base.edge
    };
  }
  function createController(options) {
    options=options || {};
    let storage;
    try { storage=options.storage === undefined ? root.localStorage : options.storage; } catch (_) { /* Cache is optional. */ }
    const request=options.request, onChange=options.onChange || function() {};
    let session={owner:'',token:'',verified:false,acting:false}, generation=0, readId=0;
    let preference=defaultPreference(), draft=null, isOpen=false, loading=false, saving=null;
    let knownRevision=false, edited=false, status='idle', message='', uncertain=null, reloadRequired=false;
    let device=devicePreferences(), deviceDraft=device, deviceResult=null;
    const eligible = () => session.verified && !!session.owner && !!session.token;
    const editable = () => eligible() && !session.acting && isOpen && !saving && !uncertain;
    const cacheKey = () => 'sherry-personal-appearance-v1:' + encodeURIComponent(session.owner);
    const deviceKey = () => 'sherry-personal-device-appearance-v1:' + encodeURIComponent(session.owner);
    const legacyReadingKey = () => 'sherry-personal-reading-size-v1:' + encodeURIComponent(session.owner);
    function readDevice() {
      const raw = storage?.getItem(deviceKey());
      let parsed;
      try { parsed = JSON.parse(raw || 'null'); } catch (_) { /* Invalid settings use the defaults. */ }
      const size=parsed?.readingSize;
      const legacySize=deviceChoices.readingSize.includes(size) ? size : storage?.getItem(legacyReadingKey());
      return devicePreferences(parsed,legacySize);
    }
    function resetDeviceDraft() {
      deviceDraft=device;
      deviceResult=null;
    }
    function readCache() {
      try { return storedPreference(JSON.parse(storage && storage.getItem(cacheKey()) || 'null')); } catch (_) { return null; }
    }
    function writeCache() {
      if (!storage || preference.revision===0) return;
      try {
        const key=cacheKey(), raw=storage.getItem(key);
        if (raw!=null) {
          const cached=validate(JSON.parse(raw));
          if (!cached || cached.revision>=preference.revision) return;
        }
        storage.setItem(key,JSON.stringify(preference));
      } catch (_) { /* The confirmed cloud preference remains available for this session. */ }
    }
    function snapshot() {
      const deviceChanges=isOpen ? deviceChangeLabel(deviceDraft,device) : '';
      const cloudSave=knownRevision && !loading && status!=='conflict' && (uncertain || edited);
      const localSave=deviceChanges && !edited && !uncertain;
      const feedback=deviceResult?.error ? '這台裝置無法儲存'+deviceResult.label+'，請檢查瀏覽器的儲存權限後再試。'
        : deviceResult ? deviceResult.label+'已儲存在這台裝置。' : deviceChanges ? deviceChanges+'尚未儲存。' : '';
      let displayStatus=status;
      if (['idle','ready','dirty','saved'].includes(status)) {
        if (deviceResult?.error) displayStatus='device-error';
        else if (deviceChanges) displayStatus='dirty';
        else if (deviceResult && !edited) displayStatus='saved';
      }
      const shown = isOpen ? deviceDraft : device;
      return {preference:clone(preference),draft:clone(draft),isOpen,busy:loading || !!saving,needsReconciliation:!!uncertain,
        device:{...shown,roomSymbols:{...shown.roomSymbols}},readingSize:shown.readingSize,
        canSave:!!(eligible() && !session.acting && isOpen && !saving && (cloudSave || localSave)),
        status:displayStatus,message:[message,feedback].filter(Boolean).join(' ')};
    }
    function emit() { const state=snapshot();onChange(state);return snapshot(); }
    function setSession(value) {
      value=value || {};
      const next={owner:typeof value.owner==='string'?value.owner:'',token:typeof value.token==='string'?value.token:'',verified:value.verified===true,acting:value.acting || false};
      const changed=next.owner!==session.owner || next.token!==session.token || next.verified!==session.verified;
      const actingChanged=next.acting!==session.acting;
      session=next;
      if (changed) {
        generation++;readId++;loading=false;saving=null;uncertain=null;reloadRequired=false;knownRevision=false;isOpen=false;draft=null;edited=false;
        preference=eligible() ? readCache() || defaultPreference() : defaultPreference();status='idle';message='';
        device=devicePreferences();
        try { if (eligible()) device=readDevice(); } catch (_) { /* Browser storage is optional. */ }
      } else if (actingChanged) {
        isOpen=false;draft=null;edited=false;
        status=saving?'saving':uncertain?'uncertain':knownRevision?'ready':'idle';
        message=saving || uncertain?'先前儲存結果仍待確認。':'';
      }
      if (changed || actingChanged) resetDeviceDraft();
      return emit();
    }
    async function load(discardColorDraft=false) {
      if (!eligible() || saving || uncertain) return snapshot();
      if (discardColorDraft && isOpen) {draft=clone(preference);edited=false;}
      const epoch=generation, id=++readId, token=session.token, reload=status==='conflict' || reloadRequired, draftAtStart=draft;
      loading=true;knownRevision=false;status='loading';message='讀取配色中。';emit();
      try {
        const result=await request('getPersonalAppearance',{sessionToken:token});
        if (epoch!==generation || id!==readId) return snapshot();
        const next=result && result.available===true && storedPreference(result.preference);
        if (!next) throw Error('配色目前無法同步，請重新讀取或聯繫管理員。');
        preference=next;knownRevision=true;reloadRequired=false;writeCache();
        if (isOpen && (!edited || (reload && draft===draftAtStart))) {draft=clone(preference);edited=false;}
        status=edited?'dirty':'ready';message=edited?'尚未儲存。':'';
      } catch (error) {
        if (epoch!==generation || id!==readId) return snapshot();
        status='error';message='配色暫時無法同步。' + (error && error.message || '');
      }
      loading=false;return emit();
    }
    function open() {
      if (!eligible() || session.acting) return Promise.resolve(snapshot());
      if (!isOpen) {
        isOpen=true;draft=clone(uncertain ? uncertain.draft : preference);edited=!!uncertain;
        try { device=readDevice(); } catch (_) { /* Keep the last confirmed device setting. */ }
        resetDeviceDraft();emit();
      }
      return load();
    }
    function changed() {
      edited=!sameContent(draft,preference);
      if (!loading && status!=='conflict') {status=knownRevision?(edited?'dirty':'ready'):'error';message=knownRevision?(edited?'尚未儲存。':''):'配色暫時無法同步。';}
      return emit();
    }
    function setPreset(id) {
      const palette=palettes.find(p=>p.id===id);
      if (!editable() || !palette) return snapshot();
      draft={...draft,mode:'preset',presetId:id,primary:palette.primary,secondary:palette.secondary};return changed();
    }
    function setColor(name,color) {
      if (!editable() || !['primary','secondary'].includes(name) || !hex(color)) return snapshot();
      draft={...draft,mode:'custom',[name]:color.toLowerCase()};return changed();
    }
    function setDeviceChoice(key,value) {
      if (!editable() || !deviceChoices[key].includes(value)) return snapshot();
      deviceDraft={...deviceDraft,[key]:value};
      deviceResult=null;
      return emit();
    }
    function setRoomSymbol(room,id) {
      if (!editable() || !roomIds.includes(room) || !validSymbol(id)) return snapshot();
      deviceDraft={...deviceDraft,roomSymbols:{...deviceDraft.roomSymbols,[room]:id}};
      deviceResult=null;
      return emit();
    }
    function cancel() {
      isOpen=false;draft=null;edited=false;
      resetDeviceDraft();
      if (saving || uncertain) {status=saving?'saving':'uncertain';message='已結束預覽，先前儲存結果仍待確認。';}
      else if (!loading) {status=knownRevision?'ready':'idle';message='';}
      return emit();
    }
    function save() {
      if (saving) return saving.promise;
      if (!snapshot().canSave) return Promise.resolve(snapshot());
      const deviceLabel=deviceChangeLabel(deviceDraft,device);
      if (deviceLabel) {
        try {
          // A second tab may have saved a different field since this dialog opened.
          const next=readDevice();
          for (const key of Object.keys(deviceChoices)) {
            if (deviceDraft[key]!==device[key]) next[key]=deviceDraft[key];
          }
          for (const room of roomIds) {
            if (deviceDraft.roomSymbols[room]!==device.roomSymbols[room]) next.roomSymbols[room]=deviceDraft.roomSymbols[room];
          }
          storage.setItem(deviceKey(),JSON.stringify(next));
          device=deviceDraft=next;
          deviceResult={label:deviceLabel,error:false};
        } catch (_) { deviceResult={label:deviceLabel,error:true}; }
      }
      if (!edited && !uncertain) return Promise.resolve(emit());
      const epoch=generation, submitted=uncertain || {draft:clone(draft),params:{sessionToken:session.token,preference:JSON.stringify(draft),expectedRevision:draft.revision}};
      const slot={promise:null};saving=slot;readId++;loading=false;status='saving';message='儲存中。';emit();
      slot.promise=(async function() {
        try {
          const result=await request('savePersonalAppearance',{...submitted.params});
          if (epoch!==generation) return snapshot();
          if (result && result.saved===false) {
            uncertain=null;
            if (result.reason==='conflict' || result.reason==='readback_mismatch') {
              const current=storedPreference(result.current);if (current) preference=current;
              knownRevision=false;reloadRequired=true;status='conflict';
              message=result.reason==='conflict'?'其他裝置已更新配色，請重新讀取後再修改。':'上次操作已結束，帳號目前是另一個配色。請重新讀取後再選擇。';
            } else {status='error';message='配色未儲存，請重新讀取後再試。';}
          } else {
            const confirmed=result && result.saved===true && validate(result.preference);
            if (!confirmed || !sameContent(confirmed,submitted.draft) || confirmed.revision<submitted.draft.revision) throw Error('儲存結果未確認，請核對原操作。');
            preference=confirmed;knownRevision=true;uncertain=null;edited=false;
            if (isOpen) draft=clone(preference);
            writeCache();status='saved';message='配色已儲存。';
          }
        } catch (error) {
          if (epoch!==generation) return snapshot();
          const detail=error && error.message || String(error);
          if (/^已解除舊操作的確認紀錄，本次未送出/.test(detail)) {
            uncertain=null;knownRevision=false;reloadRequired=true;status='error';message='原操作已核對，請重新讀取配色後再修改。';
          } else {
            // Receipt storage can fail before sending OR after a successful server write.
            const storageFailure=/無法保存操作確認編號|紀錄無法讀取|storage|quota|security|denied/i.test(detail);
            uncertain=submitted;status=storageFailure?'error':'uncertain';
            message=storageFailure?'操作確認紀錄無法存取，儲存結果尚未確認；請恢復儲存權限後核對原操作。':'儲存結果待確認，請勿變更內容重送。'+detail;
          }
        }
        if (epoch===generation && saving===slot) {saving=null;return emit();}
        return snapshot();
      })();
      return slot.promise;
    }
    return {setSession,load,open,setPreset,setColor,setReadingSize:value=>setDeviceChoice('readingSize',value),
      setColorScheme:value=>setDeviceChoice('colorScheme',value),setStamp:value=>setDeviceChoice('stamp',value),setRoomSymbol,
      reset:()=>setPreset(defaultPalette.id),cancel,save,snapshot};
  }
  const api={palettes,defaultPreference,themeTokens,createController,roomSymbolOptions,roomSymbol,reconcileSavedPreference};
  if (typeof module!=='undefined' && module.exports) module.exports=api;
  else root.SherryPersonalAppearance=api;
})(typeof window!=='undefined'?window:globalThis);
