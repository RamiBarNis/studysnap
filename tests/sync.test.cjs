const {test}=require('node:test');
const assert=require('node:assert/strict');
const mod=import('../src/sync-merge.mjs');
const empty=()=>({version:2,tasks:[],files:[],exams:[],courses:[],focus:{},sessions:[]});
test('concurrent offline edits to different tasks and fields survive',async()=>{
 const {mergeWorkspace}=await mod;
 const base={...empty(),tasks:[{id:'a',title:'A',completed:false},{id:'b',title:'B'}]};
 const local=structuredClone(base), remote=structuredClone(base);
 local.tasks[0].completed=true;remote.tasks[0].title='Renamed';remote.tasks[1].title='Changed B';
 assert.deepEqual(mergeWorkspace(base,local,remote).tasks,[{id:'a',title:'Renamed',completed:true},{id:'b',title:'Changed B'}]);
});
test('deletions propagate and stale devices do not resurrect deleted files/tasks',async()=>{
 const {mergeWorkspace}=await mod;
 const base={...empty(),tasks:[{id:'a',title:'A'}],files:[{id:'pdf',path:'owner/hash'}]};
 assert.deepEqual(mergeWorkspace(base,structuredClone(base),empty()).tasks,[]);
 assert.deepEqual(mergeWorkspace(base,empty(),structuredClone(base)).files,[]);
});
test('first login imports guest data and preserves distinct cloud tasks',async()=>{
 const {mergeWorkspace}=await mod;
 const local={...empty(),tasks:[{id:'a',title:'A'}]},remote={...empty(),tasks:[{id:'b',title:'B'}]};
 assert.equal(mergeWorkspace(null,local,remote).tasks.length,2);
});
test('same session completing on two devices counts only once',async()=>{
 const {mergeWorkspace}=await mod;
 const session={id:'task:123',duration:60000,completedAt:123};
 const local={...empty(),sessions:[session]},remote={...empty(),sessions:[session,{...session,id:'second'}]};
 assert.equal(mergeWorkspace(empty(),local,remote).sessions.length,2);
});

test('subject attribution survives workspace synchronization and completion deduplication',async()=>{
 const {mergeWorkspace}=await mod;
 const session={id:'task:subject-session',duration:3000000,completedAt:123,subject:'אלגברה'};
 const focus={__control:300,a:{endAt:400,remaining:100,duration:3000000,subject:'אלגברה'}};
 const local={...empty(),focus,sessions:[session]};
 const remote={...empty(),focus,sessions:[session]};
 const merged=mergeWorkspace(empty(),local,remote);
 assert.equal(merged.focus.a.subject,'אלגברה');
 assert.deepEqual(merged.sessions,[session]);
});
test('old timer expiry cannot overwrite a newer start on another device',async()=>{
 const {mergeWorkspace}=await mod;
 const base={...empty(),focus:{__control:100,a:{endAt:200,remaining:100}}};
 const local={...base,focus:{__control:100,a:{endAt:null,remaining:0}}};
 const remote={...base,focus:{__control:300,a:{endAt:400,remaining:100}}};
 assert.deepEqual(mergeWorkspace(base,local,remote).focus,remote.focus);
});
test('edits made while a request is in flight survive application of its response',async()=>{
 const {mergeWorkspace}=await mod;
 const sent={...empty(),tasks:[{id:'a',title:'Old',completed:false}]};
 const current={...sent,tasks:[{id:'a',title:'New',completed:false}]};
 const committed={...sent,tasks:[{id:'a',title:'Old',completed:true}]};
 assert.deepEqual(mergeWorkspace(sent,current,committed).tasks,[{id:'a',title:'New',completed:true}]);
});
test('merging converges after successful acknowledgement and preserves adversarial IDs',async()=>{
 const {mergeWorkspace}=await mod;
 const local={...empty(),tasks:[{id:'__proto__',title:'Safe'}]};
 const merged=mergeWorkspace(null,local,empty());
 assert.equal(merged.tasks[0].id,'__proto__');
 assert.deepEqual(mergeWorkspace(merged,merged,merged),merged);
 assert.equal({}.title,undefined);
});

test('JSONB key reordering is not treated as a local edit',async()=>{
 const {same,mergeWorkspace}=await mod;
 assert.equal(same({id:'a',title:'A'},{title:'A',id:'a'}),true);
 const base={...empty(),tasks:[{title:'A',id:'a'}]};
 const local={...empty(),tasks:[{id:'a',title:'A'}]};
 assert.deepEqual(mergeWorkspace(base,local,empty()).tasks,[]);
});

test('sessions from iPad and computer union in stable order and keep non-empty subjects',async()=>{
 const {mergeWorkspace}=await mod;
 const ipadSession={id:'studybrain:standalone-pomodoro:200',completedAt:200,duration:3000000,subject:'קומבינטוריקה'};
 const macSession={id:'studybrain:standalone-pomodoro:100',completedAt:100,duration:1500000,subject:'מבוא להנדסת תוכנה'};
 const untagged={id:'studybrain:standalone-pomodoro:200',completedAt:200,duration:3000000,subject:''};
 const merged=mergeWorkspace(empty(),{...empty(),sessions:[untagged,macSession]},{...empty(),sessions:[ipadSession]});
 assert.deepEqual(merged.sessions,[macSession,ipadSession]);
 assert.deepEqual(mergeWorkspace(merged,merged,{...empty(),sessions:[ipadSession,macSession]}).sessions,[macSession,ipadSession]);
});

test('untouched default local focus does not clobber remote timer and null fields do not crash',async()=>{
 const {mergeWorkspace}=await mod;
 const remoteFocus={a:{endAt:500,remaining:100,duration:60000,subject:'קומבינטוריקה'}};
 const merged=mergeWorkspace(null,{...empty(),focus:{__control:0},sessions:null},{...empty(),focus:remoteFocus,sessions:null});
 assert.deepEqual(merged.focus,remoteFocus);
 assert.deepEqual(merged.sessions,[]);
});

test('completed session in merged sessions clears matching running focus timer',async()=>{
 const {mergeWorkspace}=await mod;
 const running={__control:100,a:{endAt:500,remaining:60000,duration:60000,subject:'קומבינטוריקה'}};
 const doneSession={id:'a:500',completedAt:500,duration:60000,subject:'קומבינטוריקה'};
 const merged=mergeWorkspace(null,{...empty(),focus:running,sessions:[]},{...empty(),focus:{__control:100,a:{endAt:null,remaining:0,duration:60000,subject:'קומבינטוריקה'}},sessions:[doneSession]});
 assert.deepEqual(merged.focus.a,{endAt:null,remaining:0,duration:60000,subject:'קומבינטוריקה'});
 assert.deepEqual(merged.sessions,[doneSession]);
});
test('different exercises marked on two devices both survive, in order',async()=>{
 const {mergeWorkspace}=await mod;
 const make=marks=>({...empty(),tasks:[{id:'t',title:'T',subtasks:marks.map((done,i)=>({id:'i'+i,label:''+i,done}))}]});
 const merged=mergeWorkspace(make([false,false,false]),make([true,false,false]),make([false,false,true])).tasks[0].subtasks;
 assert.deepEqual(merged.map(s=>s.done),[true,false,true]);
 const local=make([false,true]);local.tasks[0].subtasks.shift();
 const remote=make([false,true]);remote.tasks[0].subtasks.push({id:'new',label:'n',done:true});
 assert.deepEqual(mergeWorkspace(make([false,true]),local,remote).tasks[0].subtasks.map(s=>s.id),['i1','new']);
});
test('course choices merge and the earliest join date wins',async()=>{
 const {mergeWorkspace}=await mod;
 const p=(prefs)=>({...empty(),prefs});
 const m=mergeWorkspace(p({joined:'2026-12-24',hidden:{a:true}}),p({joined:'2026-12-24',hidden:{a:true,b:true}}),p({joined:'2026-12-23',hidden:{a:false}}));
 assert.deepEqual(m.prefs,{joined:'2026-12-23',hidden:{a:false,b:true}});assert.equal(m.version,4);
});
