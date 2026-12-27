const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createClock,duration}=require('../js/pomodoro.js');
const MIN=60000, HOUR=60*MIN;
const T=Date.parse('Sat, 26 Dec 2026 16:56:49 GMT');
const headers=values=>({get:name=>values[name.toLowerCase()] ?? null});

test('a cached page (fresh Date, large Age) does not move the clock',async()=>{
  const {measureClockOffset}=await import('../src/clock-offset.mjs');
  // Real production response: Date is the current time although Age is 56.5 hours.
  const offset=measureClockOffset(headers({date:'Sat, 26 Dec 2026 16:56:49 GMT',age:'203434'}),T,T+100);
  assert.ok(Math.abs(offset)<=1000,'offset was '+offset);
});
test('a small real clock error is measured; unusable answers are ignored',async()=>{
  const {measureClockOffset}=await import('../src/clock-offset.mjs');
  const date='Sat, 26 Dec 2026 16:56:49 GMT';
  assert.equal(measureClockOffset(headers({date}),T-3*MIN,T-3*MIN),3*MIN);
  assert.equal(measureClockOffset(headers({date}),T+56*HOUR,T+56*HOUR),null);
  assert.equal(measureClockOffset(headers({}),T,T),null);
  assert.equal(measureClockOffset(headers({date:'junk'}),T,T),null);
  assert.equal(measureClockOffset(headers({date}),T,T+6000),null);
});
function device() {
  let raw='{}', time=T, offset=0, synced=false;
  const storage={getItem:()=>raw,setItem:(_,v)=>{raw=v;}};
  const options={deviceId:'mac',clockSynced:()=>synced};
  const make=()=>createClock(storage,()=>time+offset,options);
  return {make,advance:ms=>{time+=ms;},setOffset:ms=>{offset=ms;synced=true;}};
}
test('correcting the clock mid-session keeps the time left and the studied time',()=>{
  const d=device(), clock=d.make();
  clock.start('t','אלגברה לינארית');d.advance(10*MIN);
  d.setOffset(5*MIN);assert.equal(clock.rebase(5*MIN),true);
  assert.deepEqual(clock.get('t'),{remaining:40*MIN,running:true});
  assert.equal(d.make().get('t').remaining,40*MIN);
  // Already on server time: a later correction must not shift it again.
  assert.equal(clock.rebase(MIN),false);
  d.advance(40*MIN);
  assert.deepEqual(clock.sessions().map(s=>[s.subject,s.duration]),[['אלגברה לינארית',duration]]);
});
test('rebase leaves paused timers and other devices alone',()=>{
  const d=device(), clock=d.make();
  clock.start('t','פיזיקה 1');d.advance(MIN);clock.pause('t');
  assert.equal(clock.rebase(5*MIN),false);
  assert.equal(clock.get('t').remaining,49*MIN);
  const raw=JSON.stringify({p:{remaining:duration,endAt:T+duration,duration,subject:'x',owner:'ipad'}});
  const other=createClock({getItem:()=>raw,setItem(){}},()=>T,{deviceId:'mac'});
  assert.equal(other.rebase(5*MIN),false);
  assert.equal(other.get('p').remaining,duration);
});
test('a control stamp left in the future by the old bug is healed on the next action',()=>{
  let raw=JSON.stringify({__control:T+56*HOUR,__sessions:[]});
  const clock=createClock({getItem:()=>raw,setItem:(_,v)=>{raw=v;}},()=>T,{deviceId:'mac'});
  clock.start('t','אלגברה לינארית');
  assert.equal(JSON.parse(raw).__control,T);
});
test('a new session beats an old timer stamped in the future, in both directions',async()=>{
  const {mergeWorkspace}=await import('../src/sync-merge.mjs');
  const rec=(subject,endAt)=>({remaining:duration,endAt,duration,subject});
  const empty={tasks:[],files:[],exams:[],courses:[],sessions:[]};
  const old={__control:T-HOUR,t:rec('ישן',null)};
  const stale={__control:T+56*HOUR,t:rec('מבוא להנדסת תוכנה ומחשבים',null)};
  const fresh={__control:T,t:rec('אלגברה לינארית',T+duration)};
  const merge=(b,l,r)=>mergeWorkspace({...empty,focus:b},{...empty,focus:l},{...empty,focus:r},T).focus;
  assert.deepEqual(merge(old,fresh,stale),fresh);
  assert.deepEqual(merge(old,stale,fresh),fresh);
  assert.deepEqual(merge(stale,fresh,stale),fresh);
  assert.deepEqual(merge(stale,stale,fresh),fresh);
  // A side that did not change never wins only because its stamp looks valid.
  assert.deepEqual(merge(old,old,stale),stale);
  assert.deepEqual(merge(old,stale,old),stale);
  assert.deepEqual(merge({},{__control:0},stale),stale);
});
test('a corrected session date is never undone by a copy holding the later, wrong date',async()=>{
  const {mergeWorkspace}=await import('../src/sync-merge.mjs');
  const w=(...sessions)=>({tasks:[],files:[],exams:[],courses:[],focus:{},sessions});
  const wrong={id:'t:1',completedAt:T+40*HOUR,duration,subject:'אלגברה לינארית'}, right={...wrong,completedAt:T};
  const merge=(b,l,r)=>mergeWorkspace(b,l,r,T).sessions;
  // Whatever the baseline knows, including a session uploaded while the page was closing.
  for(const base of [null,w(),w(wrong),w(right)]) {
    assert.deepEqual(merge(base,w(wrong),w(right)),[right]);
    assert.deepEqual(merge(base,w(right),w(wrong)),[right]);
  }
  assert.deepEqual(merge(null,w(wrong),w({...right,subject:''})),[right]);
  assert.deepEqual(merge(null,w({...right,subject:''}),w(wrong)),[right]);
});
test('a session finished early beats the same session run to its end elsewhere',async()=>{
  const {mergeWorkspace}=await import('../src/sync-merge.mjs');
  const w=s=>({tasks:[],files:[],exams:[],courses:[],focus:{},sessions:[s]});
  const early={id:'t:1',completedAt:T-40*MIN,duration:10*MIN,subject:'x'}, full={id:'t:1',completedAt:T,duration,subject:'x'};
  assert.deepEqual(mergeWorkspace(null,w(early),w(full),T).sessions,[early]);
  assert.deepEqual(mergeWorkspace(null,w(full),w(early),T).sessions,[early]);
});
for(const [name,error] of [['behind',-5*MIN],['ahead',5*MIN]]) test('a timer started on a clock that is '+name+' gets a server-time stamp once synced',()=>{
  let raw=JSON.stringify({__control:T-2*MIN,__sessions:[]}), offset=0, synced=false;
  const storage={getItem:()=>raw,setItem:(_,v)=>{raw=v;}}, control=()=>JSON.parse(raw).__control;
  const clock=createClock(storage,()=>T+error+offset,{deviceId:'mac',clockSynced:()=>synced});
  clock.setDuration('t',25);clock.start('t','אלגברה לינארית');
  const before=offset;offset=-error;synced=true;
  assert.equal(clock.rebase(offset-before),true);
  assert.equal(control(),T);
  assert.deepEqual(clock.get('t'),{remaining:25*MIN,running:true});
});
test('syncing the clock never lowers the stamp below one already seen from another device',()=>{
  let raw=JSON.stringify({__control:T+2*MIN,__sessions:[]}), offset=0, synced=false;
  const clock=createClock({getItem:()=>raw,setItem:(_,v)=>{raw=v;}},()=>T+5*MIN+offset,{deviceId:'mac',clockSynced:()=>synced});
  clock.start('t','x');offset=-5*MIN;synced=true;clock.rebase(offset);
  assert.equal(JSON.parse(raw).__control,T+2*MIN+1);
});

test('a finished session dated in the future is pulled back to now, only with a confirmed clock', async () => {
  const { mergeWorkspace } = await import('../src/sync-merge.mjs');
  const now = Date.UTC(2026, 11, 27, 10, 30), hour = 3600000;
  const wrong = { id: 'a:1', completedAt: now + 16 * hour, duration: 3000000, subject: 'קומבינטוריקה' };
  const recent = { id: 'a:2', completedAt: now + 60000, duration: 3000000, subject: 'x' };
  const past = { id: 'a:3', completedAt: now - hour, duration: 3000000, subject: 'x' };
  const side = sessions => ({ tasks: [], files: [], exams: [], courses: [], focus: {}, sessions });
  const dates = (confirmed, at = now, local = [wrong, recent, past]) => Object.fromEntries(
    mergeWorkspace(null, side(local), side([wrong]), at, confirmed).sessions.map(s => [s.id, s.completedAt]));
  assert.deepEqual(dates(true), { 'a:1': now, 'a:2': recent.completedAt, 'a:3': past.completedAt });
  assert.equal(dates(false)['a:1'], wrong.completedAt);
  // Once corrected, a later sync with the wrong copy does not move it again.
  assert.equal(dates(true, now + hour, [{ ...wrong, completedAt: now }])['a:1'], now);
});
