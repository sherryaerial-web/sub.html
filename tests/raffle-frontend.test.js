const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
function load() {
  const context = { window: {} };
  vm.runInNewContext(fs.readFileSync(require('node:path').join(__dirname, '../raffle.js'), 'utf8'), context);
  return context.window.SherryRaffle;
}
test('OB preview rejects malformed payloads and only offers gated no-mail confirmation',()=>{
 const api=load(),p={campaignId:'future',dryRun:true,readOnly:false,dateFrom:'2027-01-01',dateTo:'2027-01-31',passIds:['60'],fetched:3,newCount:2,raffleCount:1,giftCount:1,gifts:[{purchaseId:'1',studentName:'學生',prizeName:'<提袋>',venue:'晴光'}],excludedZeroPrice:1,needsReview:1,reviewPurchases:[{purchaseId:'2',reason:'金額缺漏'}],existing:1,skipped:0,batchCount:2,previewToken:'abc'};
 assert.match(api.renderObSyncPreview(p),/data-ob-confirm/);assert.match(api.renderObSyncPreview(p),/不寄信/);
 assert.ok(!api.renderObSyncPreview({...p,readOnly:true}).includes('data-ob-confirm'));
 assert.match(api.renderObSyncPreview(p),/固定贈品 1/);assert.match(api.renderObSyncPreview(p),/0 元/);assert.match(api.renderObSyncPreview(p),/金額缺漏/);assert.match(api.renderObSyncPreview(p),/&lt;提袋&gt;/);
 for(const bad of [{},{...p,batchCount:26},{...p,newCount:undefined},{...p,previewToken:''},{...p,giftCount:undefined},{...p,giftCount:2}])assert.throws(()=>api.renderObSyncPreview(bad));
});
test('restore UI only offers supported single unclaimed awards and labels legacy multi quantity for manual review',()=>{
 const api=load(),c={id:'a',campaignId:'c',studentKey:'s',quantity:1,claimedQuantity:0,status:'cancelled',venue:'晴光'};
 const html=api.renderClaims([c,{...c,id:'b',quantity:3,claimedQuantity:1}],[],{readOnly:false,canCorrect:true});
 assert.equal((html.match(/data-raffle-action="restore"/g)||[]).length,1);assert.match(html,/多件.*人工核對/);
 assert.ok(!api.renderClaims([c],[],{readOnly:false,canCorrect:false}).includes('data-raffle-action="restore"'));
});
test('overview renderer distinguishes records/units, warnings and rejects incomplete backend response',()=>{
 const api=load(),mail={total:3,queued:1,sending:1,uncertain:0,sent:1,closed:0,review:1};
 const data={readOnly:true,sourceChecked:false,campaignId:'c',campaignName:'<活動>',asOf:'2027-01-01T00:00:00Z',claims:{total:3,waiting:1,ready:1,partial:0,claimed:1,digital:0,cancelled:0,deliveredUnits:1,pendingUnits:2,blockedRecords:2,blockedUnits:2},mail:{invitation:mail,ready:{...mail}}};
 const html=api.renderOverview(data);assert.match(html,/&lt;活動&gt;/);assert.match(html,/2 筆.*2 件/);assert.match(html,/不代表.*收到/);assert.match(html,/未核對來源/);assert.match(html,/寄送中.*待確認/);
 assert.ok(!html.includes('<button'));assert.throws(()=>api.renderOverview({}));assert.throws(()=>api.renderOverview({...data,mail:{}}));assert.throws(()=>api.renderOverview({...data,claims:{...data.claims,total:NaN}}));
});
test('source conflict preview shows before after and only permits safe explicit acceptance',()=>{
 const api=load(),data={readOnly:false,previewToken:'token',conflicts:[{id:'x',row:2,resolvable:true,before:{studentName:'甲',prizeName:'提袋',venue:'晴光',status:'ready'},after:{studentName:'甲',prizeName:'<獎品>',venue:'劍潭',status:'waiting'}},{id:'y',row:3,resolvable:false,message:'已領取不能覆蓋'}]};
 const html=api.renderPreview(data);assert.match(html,/原紀錄/);assert.match(html,/來源現況/);assert.match(html,/&lt;獎品&gt;/);
 assert.equal((html.match(/data-raffle-resolve=/g)||[]).length,1);assert.match(html,/已領取不能覆蓋/);
 assert.ok(!api.renderPreview({...data,readOnly:true}).includes('data-raffle-resolve='));
});
test('expiry is per claim and admin revoke only appears for remaining physical awards',()=>{
 const api=load(),claim={id:'a',campaignId:'c',studentKey:'x',quantity:1,claimedQuantity:0,status:'ready',pickupBlocked:true,pickupDeadline:'2000-01-01'};
 const html=api.renderClaims([claim,{...claim,id:'b',pickupBlocked:false}],[],{readOnly:false,canCorrect:true});
 assert.match(html,/已過領取期限/);assert.equal((html.match(/data-raffle-action="collect"/g)||[]).length,1);
 assert.equal((html.match(/data-raffle-action="revoke"/g)||[]).length,2);
 assert.ok(!api.renderClaims([claim],[],{readOnly:false}).includes('data-raffle-action="revoke"'));
 for(const status of ['claimed','digital','cancelled'])assert.ok(!api.renderClaims([{...claim,status}],[],{readOnly:false,canCorrect:true}).includes('data-raffle-action="revoke"'));
});
test('queued closure controls exclude started mail and clearly label never-sent closure',()=>{
 const api=load(),data={total:3,canCloseQueued:true,records:[{id:'a',status:'queued'},{id:'b',status:'sending'},{id:'c',status:'closed',closedBeforeSend:true}]};const html=api.renderMailRecords(data);assert.equal((html.match(/data-raffle-close-queued=/g)||[]).length,1);assert.match(html,/未寄出，不重排/);assert.ok(!api.renderMailRecords({...data,canCloseQueued:false}).includes('data-raffle-close-queued='));
});
test('ready notification previews distinguish pickup from invitations and retain gates',()=>{
 const api=load(),data={kind:'ready',dryRun:true,deliveryChecked:true,sendEnabled:false,readOnly:false,previewToken:'token',batchCount:1,candidateCount:1,skipped:2,previews:[{email:'a@example.com',subject:'獎品領獎通知',body:'<提袋>｜晴光'}]};
 const html=api.renderMailPreview(data);assert.match(html,/領獎通知預覽/);assert.match(html,/未備妥/);assert.ok(!html.includes('多個驗證碼'));assert.match(html,/&lt;提袋&gt;/);assert.match(html,/data-raffle-confirm-mail/);
 assert.ok(!api.renderMailPreview({...data,readOnly:true}).includes('data-raffle-confirm-mail'));
 const send=api.renderMailSendPreview({...data,quota:3,sendEnabled:true});assert.match(send,/領獎通知.*寄送前確認/);
 const records=api.renderMailRecords({total:2,records:[{id:'a',kind:'ready',status:'sent',qualificationCount:2},{id:'b',kind:'invitation',status:'queued',qualificationCount:1}]});assert.match(records,/領獎通知/);assert.match(records,/2 筆獎品/);assert.match(records,/抽獎邀請/);
});
test('campaign settings expose blank drafts, escape names and keep active settings read only',()=>{
 const api=load(),data={readOnly:false,operationalEnabled:false,campaigns:[{campaign:{id:'old',name:'<舊>',sourceSpreadsheetId:'source'},status:'active',version:0}]};
 const html=api.renderCampaignSettings(data);assert.match(html,/&lt;舊&gt;/);assert.match(html,/新增活動草稿/);assert.match(html,/尚未開放/);assert.ok(!html.includes('data-settings-edit="old"'));assert.ok(!api.renderCampaignSettings({...data,readOnly:true}).includes('data-settings-new'));
 assert.throws(()=>api.renderCampaignSettings({}),/完整/);
});
test('actual send preview requires full payload, explicit gate and enough quota',()=>{
 const api=load(),p={dryRun:true,sendEnabled:true,channels:['email','ob'],obPush:true,quota:2,batchCount:2,previewToken:'token',previews:[{email:'a@example.com',subject:'test',body:'<unsafe>'},{email:'b@example.com',subject:'test',body:'two'}]};
 assert.match(api.renderMailSendPreview(p),/data-raffle-confirm-send/);assert.match(api.renderMailSendPreview(p),/&lt;unsafe&gt;/);
 for(const bad of [{...p,sendEnabled:false},{...p,quota:1},{...p,quota:null},{...p,channels:undefined},{...p,obPush:false}]) assert.ok(!api.renderMailSendPreview(bad).includes('data-raffle-confirm-send'));
 assert.throws(()=>api.renderMailSendPreview({}),/完整/);
});
test('mail record statuses distinguish acceptance from delivery and offer review only for uncertain attempts',()=>{
 const api=load(),data={canReconcile:true,total:5,records:['queued','sending','sent','uncertain','closed'].map((status,i)=>({id:'job'+i,email:'a@example.com',status,qualificationCount:1,actor:'店長',createdAt:'today',reason:'<核對理由>'}))};
 const html=api.renderMailRecords(data);assert.match(html,/不代表收件人已收到/);assert.match(html,/寄送結果待確認/);assert.match(html,/結案（不重寄）/);assert.match(html,/&lt;核對理由&gt;/);assert.equal((html.match(/data-raffle-reconcile=/g)||[]).length,2);
 assert.ok(!api.renderMailRecords({...data,canReconcile:false}).includes('data-raffle-reconcile='));
});
test('mail records can navigate beyond fifty jobs',()=>{
 const api=load();assert.match(api.renderMailRecords({total:60,reviewCount:5,offset:0,hasMore:true,records:[]}),/data-raffle-mail-page="50"/);
 assert.match(api.renderMailRecords({total:60,reviewCount:5,offset:50,hasMore:false,records:[]}),/data-raffle-mail-page="0"/);
});
test('dual records show individual outcomes without claiming push was requested for unattempted OB',()=>{
 const api=load(),record={id:'job',kind:'ready',email:'a@example.com',status:'sending',channels:{email:{status:'sent'},ob:{status:'not_sent'}}};
 const html=api.renderMailRecords({total:1,records:[record]});assert.match(html,/Email：服務已接受/);assert.match(html,/OB：尚未發送/);assert.ok(!html.includes('手機推播已要求'));
 const accepted=api.renderMailRecords({total:1,records:[{...record,channels:{email:{status:'sent'},ob:{status:'sent'}}}]});assert.match(accepted,/手機推播已要求/);
});
test('fulfillment summary shows unit totals, excludes digital and escapes names with reachable pages',()=>{
 const api=load(),data={totals:{waiting:3,ready:4,claimed:1},excluded:{digital:2,cancelled:1},groups:[{id:'group',prizeName:'<img>',venue:'晴光',claimCount:4,waiting:3,ready:4,claimed:1}],claims:[],offset:0,totalGroups:51,hasMore:true};
 const html=api.renderFulfillment(data,[]);assert.match(html,/待備貨 3 件/);assert.match(html,/已備妥未領 4 件/);assert.match(html,/電子獎 2 筆/);assert.match(html,/&lt;img&gt;/);assert.match(html,/data-raffle-fulfillment-group="group"/);assert.match(html,/data-raffle-fulfillment-page="50"/);assert.ok(!html.includes('data-raffle-action="prepare"'));
 assert.throws(()=>api.renderFulfillment({},[]),/完整/);
});
test('fulfillment detail blocks expired preparation and collection controls',()=>{
 const api=load(),data={totals:{waiting:1,ready:1,claimed:0},excluded:{digital:0,cancelled:0},groups:[],group:{id:'g',prizeName:'提袋',venue:'晴光'},claims:[{id:'a',studentKey:'a',studentName:'甲',status:'waiting',quantity:1,claimedQuantity:0},{id:'b',studentKey:'b',studentName:'乙',status:'ready',quantity:1,claimedQuantity:0}],offset:0,totalClaims:2,hasMore:false,readOnly:false,canPrepare:true,pickupBlocked:true};
 const html=api.renderFulfillment(data,[]);assert.match(html,/截止|期限/);assert.ok(!html.includes('data-raffle-action="prepare"'));assert.ok(!html.includes('data-raffle-action="collect"'));assert.match(html,/返回備貨總覽/);
});
test('mail preview warns delivery history is unchecked and escapes body without send controls',()=>{
  const html=load().renderMailPreview({dryRun:true,deliveryChecked:false,candidateCount:21,skipped:2,previews:[{email:'<unsafe>',subject:'邀請',body:'<script>bad()</script>\ncode'}]});
 assert.match(html,/尚未核對寄信紀錄/);assert.match(html,/21/);assert.match(html,/&lt;script&gt;/);
  assert.ok(!html.includes('<script>'));assert.ok(!html.includes('<button'));
  assert.throws(()=>load().renderMailPreview({}),/完整/);
});
test('queue action requires checked history and enabled gate; records never imply queued means sent',()=>{
 const api=load(),data={dryRun:true,deliveryChecked:true,sendEnabled:false,readOnly:false,previewToken:'token',batchCount:2,candidateCount:2,skipped:0,previews:[]};
 assert.match(api.renderMailPreview(data),/data-raffle-confirm-mail/);
 assert.ok(!api.renderMailPreview({...data,readOnly:true}).includes('data-raffle-confirm-mail'));
 assert.ok(!api.renderMailPreview({...data,deliveryChecked:false}).includes('data-raffle-confirm-mail'));
 const html=api.renderMailRecords({total:1,records:[{email:'<script>',status:'queued',qualificationCount:2,actor:'店長',createdAt:'2026-10-03'}]});
 assert.match(html,/待寄（尚未寄出）/);assert.match(html,/&lt;script&gt;/);assert.ok(!html.includes('<script>'));
});
test('teacher cards group by student identity, never by display name', () => {
  const html = load().renderClaims([
    { studentKey: 'a', studentName: '同名', maskedEmail: 'a•••@example.com', prizeName: '提袋', status: 'ready', quantity: 1, claimedQuantity: 0 },
    { studentKey: 'b', studentName: '同名', maskedEmail: 'b•••@example.com', prizeName: '護腕', status: 'waiting', quantity: 1, claimedQuantity: 0 }
  ], []);
  assert.equal((html.match(/data-raffle-student=/g) || []).length, 2);
  assert.match(html, /可領取/); assert.match(html, /待備貨/);
});
test('untrusted names and statuses never become markup or active buttons', () => {
  const html = load().renderClaims([{ studentKey: '" onclick="bad', studentName: '<img src=x onerror=bad()>', prizeName: '<script>bad()</script>', status: '" onclick="bad', quantity: 1 }], []);
  assert.ok(!html.includes('<img')); assert.ok(!html.includes('<script>')); assert.ok(!html.includes('<button'));
  assert.match(html, /狀態待核對/);
});
test('preview makes no claim that data was written and displays error totals', () => {
  const html = load().renderPreview({ additionCount: 0, duplicates: 2, conflictCount: 1, errorCount: 1, pendingSelection: 3, additions: [], conflicts: [{row:2,message:'來源異動'}], errors: [{row:3,message:'<invalid>'}] });
  assert.match(html, /尚未同步/); assert.match(html, /來源異動/); assert.match(html, /&lt;invalid&gt;/);
  assert.ok(!html.includes('<button'));
});
test('write controls are per claim and constrained by readiness and capabilities', () => {
 const rows=[{id:'one',studentKey:'a',studentName:'甲',status:'ready',quantity:2,claimedQuantity:1},{id:'two',studentKey:'a',studentName:'甲',status:'waiting',quantity:1,claimedQuantity:0},{id:'three',studentKey:'a',studentName:'甲',status:'digital',quantity:1,claimedQuantity:0}];
 const api=load(), teacher=api.renderClaims(rows,[],{readOnly:false});
 assert.equal((teacher.match(/data-raffle-action="collect"/g)||[]).length,1);assert.ok(!teacher.includes('data-raffle-action="prepare"'));
 const admin=api.renderClaims(rows,[],{readOnly:false,canPrepare:true,canCorrect:true});
 assert.equal((admin.match(/data-raffle-action="prepare"/g)||[]).length,1);assert.equal((admin.match(/data-raffle-action="correct"/g)||[]).length,1);
 assert.ok(!api.renderClaims(rows,[],{readOnly:true,canPrepare:true}).includes('data-raffle-action="collect"'));
});
test('import confirmation is absent when disabled or preview has unresolved conflicts',()=>{
 const api=load(), data={readOnly:false,additionCount:2,batchCount:2,previewToken:'token',errorCount:0,conflictCount:0};
 assert.match(api.renderPreview(data),/data-raffle-confirm-import/);
 assert.ok(!api.renderPreview({...data,readOnly:true}).includes('data-raffle-confirm-import'));
 assert.ok(!api.renderPreview({...data,conflictCount:1}).includes('data-raffle-confirm-import'));
});

test('pickup hold affects both labels and actions at the claim and campaign level', () => {
  const api=load(), base={id:'one',campaignId:'c',studentKey:'s',prizeName:'毛巾',quantity:2,claimedQuantity:0};
  const permissions={readOnly:false,canPrepare:true,canCorrect:true,readyPreviewCampaign:'c',readyDeliveryCampaign:'c'};
  for (const status of ['waiting','ready','partial']) {
    for (const globalHold of [true,false]) {
      const html=api.renderClaims([{...base,status,pickupBlocked:!globalHold}],[],{...permissions,pickupBlocked:globalHold});
      assert.match(html,/暫停領取/);
      assert.doesNotMatch(html,/尚可領取|class="status-pill">可領取|data-ready-delivery=|data-raffle-ready-preview=|data-raffle-action="(?:collect|prepare)"/);
      assert.match(html,/data-raffle-action="audit"/);
    }
  }
  const active=api.renderClaims([{...base,status:'ready'}],[],permissions);
  assert.match(active,/尚可領取 2 件/);
  assert.match(active,/data-raffle-action="collect"/);
  for (const status of ['claimed','digital','cancelled']) {
    assert.doesNotMatch(api.renderClaims([{...base,status}],[],{...permissions,pickupBlocked:true}), /暫停領取|尚可領取/);
  }
});

test('same-student balls are shown together with totals, with operations gated separately',()=>{
 const api=load(),base={studentName:'同名',studentKey:'a',campaignId:'christmas-2026',directBall:true,prizeId:'GIFT-BALL-2026',prizeName:'購卡贈送球',venue:'教室現貨',status:'ready',quantity:2,claimedQuantity:0};
 const rows=[{...base,id:'a1'},{...base,id:'a2',status:'partial',claimedQuantity:1},{...base,id:'a3',status:'cancelled',claimedQuantity:1},{...base,id:'b1',studentKey:'b'},{...base,id:'c1',campaignId:'other'},{...base,id:'fake',directBall:false}];
 const html=api.renderClaims(rows,[],{readOnly:false,canCorrect:true});
 assert.equal((html.match(/data-raffle-action="collect-balls"/g)||[]).length,1);
 assert.match(html,/尚可領取 3 顆<\/strong> · 已領取 2 顆/);
 assert.match(html,/查看 3 筆購卡紀錄/);
 assert.doesNotMatch(api.renderClaims(rows,[],{readOnly:false,pickupBlocked:true}),/data-raffle-action="collect-balls"/);
});

test('floor prize shows issue confirmation for managers with no physical preparation or venue',()=>{
 const api=load(),floor={id:'x',studentKey:'s',floorCourse:true,studentName:'學生',prizeName:'免費地板課任選一堂',status:'waiting',venue:'',quantity:1,claimedQuantity:0};
 const html=api.renderClaims([floor],[],{readOnly:false,canPrepare:true,canCorrect:true});
 assert.match(html,/確認已發課卡/);assert.match(html,/無須選館/);
 assert.doesNotMatch(html,/data-raffle-action="(?:prepare|collect)"|尚未備妥/);
 for(const permissions of [{readOnly:false,canPrepare:true},{readOnly:true,canCorrect:true},{readOnly:false,canCorrect:true,pickupBlocked:true}])
  assert.doesNotMatch(api.renderClaims([floor],[],permissions),/data-raffle-action="redeem-floor"/);
 assert.match(api.renderClaims([{...floor,status:'claimed',claimedQuantity:1}],[],{readOnly:false,canCorrect:true}),/更正發卡紀錄/);
});

test('all production single-class cards bypass physical arrival on older claim payloads',()=>{
 const api=load();
 for(const prizeId of ['S賞-002','C賞-027','D賞-028']){
  const row={id:'legacy',studentKey:'s',campaignId:'christmas-2026',prizeId,status:'waiting',venue:'',quantity:1,claimedQuantity:0};
  const html=api.renderClaims([row],[],{readOnly:false,canCorrect:true,canPrepare:true});
  assert.match(html,/確認已發課卡/);
  assert.doesNotMatch(html,/data-raffle-action="prepare"/);
 }
});
