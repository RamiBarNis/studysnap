const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createClock,duration,maxClockSkew,remoteSyncedGrace,collectSubjectChoices}=require('../js/pomodoro.js');
function setup(initial='{}') {let raw=initial;let time=1000000;const storage={getItem:()=>raw,setItem:(_,v)=>raw=v};return {clock:createClock(storage,()=>time),storage,advance(ms){time+=ms},reload(){return createClock(storage,()=>time)}};}
test('a new task starts at exactly 50 minutes; elapsed wall time survives reload',()=>{const s=setup();assert.equal(duration,3000000);assert.equal(s.clock.get('a').remaining,duration);s.clock.start('a');s.advance(61000);assert.equal(s.reload().get('a').remaining,2939000);});
test('pause preserves remaining time; reset is task scoped',()=>{const s=setup();s.clock.start('a');s.advance(20000);s.clock.pause('a');s.advance(90000);assert.equal(s.reload().get('a').remaining,2980000);s.clock.start('b');s.clock.reset('a');assert.equal(s.clock.get('a').remaining,duration);assert.equal(s.clock.get('b').running,true);});
test('starting a second task pauses the first without losing progress',()=>{const s=setup();s.clock.start('a');s.advance(10000);s.clock.start('b');assert.deepEqual(s.clock.get('a'),{remaining:2990000,running:false});assert.equal(s.clock.runningId(),'b');});
test('background expiry stops at zero and restart gets a fresh 50 minutes',()=>{const s=setup();s.clock.start('a');s.advance(duration+1);assert.deepEqual(s.clock.get('a'),{remaining:0,running:false});assert.equal(s.clock.runningId(),undefined);s.clock.start('a');assert.equal(s.clock.get('a').remaining,duration);});
test('corrupt data cannot create unbounded timers; unavailable storage is reported',()=>{const s=setup('{"a":{"remaining":99999999,"endAt":null}}');assert.equal(s.clock.get('a').remaining,duration);const c=createClock({getItem(){throw Error()},setItem(){throw Error()}});assert.equal(c.start('a'),false);assert.equal(c.get('a').running,true);});

test('custom duration survives pause, reload and reset; invalid changes are rejected',()=>{
  const s=setup();assert.equal(s.clock.setDuration('a',25),true);s.clock.start('a');s.advance(60000);
  assert.equal(s.clock.setDuration('a',10),false);s.clock.pause('a');
  const reloaded=s.reload();assert.equal(reloaded.get('a').remaining,24*60000);assert.equal(reloaded.duration('a'),25*60000);
  reloaded.reset('a');assert.equal(reloaded.get('a').remaining,25*60000);
  for(const invalid of [0,181,1.5,NaN])assert.equal(reloaded.setDuration('a',invalid),false);
});
test('only completed sessions count, once, at their actual completion time, across reloads',()=>{
  const s=setup();s.clock.setDuration('a',1);s.clock.start('a');s.advance(10000);s.clock.pause('a');
  assert.equal(s.clock.sessions().length,0);s.clock.reset('a');assert.equal(s.clock.sessions().length,0);
  s.clock.start('a');s.advance(120000);const c=s.reload();
  assert.equal(c.sessions().length,1);assert.equal(c.sessions()[0].completedAt,1070000);
  c.get('a');assert.equal(s.reload().sessions().length,1);
  c.start('a');s.advance(60000);assert.equal(c.sessions().length,2);
});

test('subject survives pause, reload and completion without changing mid-session',()=>{
  const s=setup();
  s.clock.setDuration('a',1);
  s.clock.start('a',' אלגברה ');
  s.advance(10000);
  s.clock.pause('a');
  const resumed=s.reload();
  resumed.start('a','פיזיקה');
  assert.equal(resumed.subject('a'),'אלגברה');
  s.advance(50000);
  const finished=s.reload();
  assert.equal(finished.sessions()[0].subject,'אלגברה');
  finished.start('a','פיזיקה');
  s.advance(60000);
  assert.deepEqual(finished.sessions().map(session=>session.subject),['אלגברה','פיזיקה']);
});

test('legacy timers finish with no invented subject, and reset allows a new subject',()=>{
  const s=setup();
  s.clock.setDuration('a',1);
  s.clock.start('a');
  s.advance(60000);
  assert.equal(s.reload().sessions()[0].subject,'');
  const clock=s.reload();
  clock.start('b','אלגברה');
  s.advance(10000);
  clock.pause('b');
  clock.reset('b');
  clock.start('b','פיזיקה');
  assert.equal(clock.subject('b'),'פיזיקה');
});

test('cross-device clock skew keeps running timers clamped to duration while rejecting unbounded endAt',()=>{
  const now=1000000;
  const skewed=JSON.stringify({
    __control:now,
    __sessions:[],
    ipad:{remaining:duration,endAt:now+duration+120000,duration,subject:'קומבינטוריקה'},
    corrupt:{remaining:duration,endAt:now+duration+maxClockSkew+60000,duration,subject:'פסול'}
  });
  const clock=createClock({getItem:()=>skewed,setItem:()=>{}},()=>now);
  assert.deepEqual(clock.get('ipad'),{remaining:duration,running:true});
  assert.equal(clock.subject('ipad'),'קומבינטוריקה');
  assert.deepEqual(clock.get('corrupt'),{remaining:duration,running:false});
});

test('flush finalizes expired synced timers once and preserves subject',()=>{
  let raw=JSON.stringify({
    __control:1000,
    __sessions:[],
    ipad:{remaining:60000,endAt:2000,duration:60000,subject:'מבוא להנדסת תוכנה'}
  });
  const storage={getItem:()=>raw,setItem:(_,v)=>{raw=v;}};
  const clock=createClock(storage,()=>5000);
  assert.equal(clock.flush(),true);
  assert.equal(clock.flush(),false);
  assert.deepEqual(clock.sessions(),[{id:'ipad:2000',completedAt:2000,duration:60000,subject:'מבוא להנדסת תוכנה'}]);
  assert.deepEqual(clock.get('ipad'),{remaining:0,running:false});
});

test('receiving device ahead by 2 minutes does not prematurely complete another device’s 1-minute session',()=>{
  let ipadTime=1000000;
  let shared='{}';
  const storage={getItem:()=>shared,setItem:(_,v)=>{shared=v;}};
  const ipad=createClock(storage,()=>ipadTime,{deviceId:'ipad'});
  ipad.setDuration('s',1);
  ipad.start('s','קומבינטוריקה');

  // Mac clock is 2 minutes ahead of iPad (un-synced clocks): must NOT finalize immediately
  let macTime=ipadTime+120000;
  const mac=createClock(storage,()=>macTime,{deviceId:'mac'});
  assert.equal(mac.flush(),false);
  assert.equal(mac.sessions().length,0);
  assert.equal(mac.get('s').running,true);

  // Once MAX_CLOCK_SKEW passes past endAt (e.g. iPad locked and never woke up), Mac safely finalizes it
  macTime=ipadTime+60000+maxClockSkew;
  assert.equal(mac.flush(),true);
  assert.equal(mac.sessions().length,1);
  assert.equal(mac.sessions()[0].subject,'קומבינטוריקה');
});

test('server-synced clocks let another device finalize a locked timer shortly after completion',()=>{
  let shared='{}';
  const storage={getItem:()=>shared,setItem:(_,v)=>{shared=v;}};
  let serverTime=2000000;
  const ipad=createClock(storage,()=>serverTime,{deviceId:'ipad',clockSynced:()=>true});
  ipad.setDuration('s',1);
  ipad.start('s','מבוא להנדסת תוכנה');

  // At 1s past endAt, wait for short synced grace; at remoteSyncedGrace, finalize
  serverTime=2061000;
  const macEarly=createClock(storage,()=>serverTime,{deviceId:'mac',clockSynced:()=>true});
  assert.equal(macEarly.flush(),false);

  serverTime=2060000+remoteSyncedGrace;
  assert.equal(macEarly.flush(),true);
  assert.equal(macEarly.sessions().length,1);
  assert.equal(macEarly.sessions()[0].subject,'מבוא להנדסת תוכנה');
});

test('subject choices come only from the student\'s own courses',()=>{
  assert.deepEqual(collectSubjectChoices([]),[]);
  assert.deepEqual(collectSubjectChoices([' פיזיקה 1 ','אלגברה','אלגברה','']),['אלגברה','פיזיקה 1']);
});
test('finishing early records the minutes studied once; under a minute records nothing',()=>{
  const s=setup();s.clock.start('a','אלגברה');s.advance(59000);assert.equal(s.clock.finish('a'),false);assert.equal(s.clock.get('a').running,true);
  s.advance(26*60000+1000);assert.equal(s.clock.finish('a'),true);
  assert.deepEqual(s.clock.sessions().map(x=>[x.duration,x.subject]),[[27*60000,'אלגברה']]);
  assert.deepEqual(s.clock.get('a'),{remaining:duration,running:false});assert.equal(s.clock.finish('a'),false);
  s.clock.start('a','אלגברה');s.advance(120000);s.clock.pause('a');s.advance(500000);assert.equal(s.clock.finish('a'),true);
  assert.deepEqual(s.reload().sessions().map(x=>x.duration),[27*60000,120000]);
});
test('a session finished early is not counted again by a device that let it run out',()=>{
  const a=setup();a.clock.start('t');const b=setup(a.storage.getItem());a.advance(600000);a.clock.finish('t');
  b.advance(duration+1);assert.equal(b.clock.sessions()[0].id,a.clock.sessions()[0].id);
});
