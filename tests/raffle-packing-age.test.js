const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
function setup(){
 const c=vm.createContext({});
 for(const file of ['Code.gs','ActivityTools.gs']) vm.runInContext(fs.readFileSync(path.join(__dirname,'..',file),'utf8'),c);
 const now=Date.parse('2026-11-29T13:00:00+08:00'),day=86400000;
 vm.runInContext('Date.now=()=>'+now,c);
 const claim=(id,status,venue='晴光')=>({id,campaignId:'future',email:id+'@example.test',studentName:id,prizeId:venue,prizeName:venue,venue,quantity:1,claimedQuantity:0,status,version:1});
 const old=claim('old','waiting','劍潭'),other=claim('other','waiting','劍潭'),recent=claim('recent','waiting'),seed=claim('seed','waiting'),ready=claim('ready','ready');
 const event=(before,rows)=>({createdAt:new Date(now-before).toISOString(),event:{changes:rows.map(c=>({claim:c}))}});
 const state={claims:[recent,seed,ready,old,other],events:[event(9*day,[recent]),event(5*day,[old]),event(4*day,[other]),event(3*day,[{...recent,status:'cancelled'}]),event(day,[recent]),event(10,[old])]};
 c.readRaffleState_=()=>state;c.assertRafflePreparer_=()=>{};c.activityToolCampaign_=()=>{};c.getSessionManagementCapabilities_=()=>[];
 c.getRaffleConfiguration_=()=>({enabled:true,campaigns:[{id:'future'}]});c.PropertiesService={getScriptProperties:()=>({getProperty:()=>null})};c.raffleHash_=x=>x;
 return c;
}
test('packing and fulfillment sort real waiting periods before unknown dates and ready goods',()=>{
 const c=setup(),opts={campaignId:'future'};
 const pack=c.getActivityPacking_({},opts);
 assert.deepEqual(Array.from(pack.rows,x=>x.id),['old','other','recent','seed','ready']);
 assert.deepEqual(Array.from(pack.rows,x=>x.waitDays),[5,4,1,null,null]);
 const summary=c.getRaffleFulfillment_({},opts);
 assert.deepEqual(Array.from(summary.groups,x=>[x.venue,x.waitDays]),[['劍潭',5],['晴光',1]]);
 const detail=c.getRaffleFulfillment_({},{...opts,groupId:summary.groups[0].id});
 assert.deepEqual(Array.from(detail.claims,x=>[x.id,x.waitDays]),[['old',5],['other',4]]);
});
