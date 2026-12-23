const {test}=require('node:test');const assert=require('node:assert/strict');
const {canonicalId,fromScan,apply,exercisesFrom}=require('../js/shared-homework.js');
const {parse}=require('../js/task-backup.js');
const url='https://lemida.biu.ac.il/mod/assign/view.php?id=10';
const row=(over={})=>({id:'lamda:assign:10',course:'חדו״א 1',title:'תרגיל 9 – טיילור',due_date:'2026-12-31',due_text:'31.12.2026',url,instructions:'שאלות 1–2',exercises:exercisesFrom(['תרגיל 1','תרגיל 2']),withdrawn:false,...over});
const task=(over={})=>parse({tasks:[{id:'mine',title:'משהו',subject:'חדו״א 1',due:'2026-12-31',...over}]})[0];
const prefs={joined:'2026-12-23',chosen:true};const today='2026-12-23';
const run=(tasks,rows,p=prefs,keep)=>apply(tasks,rows,p,today,keep);
test('only Lamda assignment links get an ID',()=>{
 assert.equal(canonicalId(url),'lamda:assign:10');assert.equal(canonicalId('https://lemida.biu.ac.il/mod/vpl/view.php?a=1&id=7&x=2'),'lamda:vpl:7');
 for(const bad of ['https://evil.com/?u='+url,'http://lemida.biu.ac.il/mod/assign/view.php?id=1','https://lemida.biu.ac.il.evil.com/mod/assign/view.php?id=1','https://lemida.biu.ac.il/mod/quiz/view.php?id=1',null])assert.equal(canonicalId(bad),'');
});
test('scan publishes verified items only, and never status or attachments',()=>{
 const base={course:'חדו״א 1',title:'ת',url,dueAt:'2026-12-27T23:59:00+02:00',instructions:'שאלה 7'};
 const pdf={instructorPdf:'visible',attachments:[{name:'secret.pdf',url:'x'}]};
 let r=fromScan({assignments:[{...base,...pdf,status:'not-submitted'},{...base,url:url+'1',status:'not-submitted'},{...base,url:url+'2',status:'submitted',instructions:'הוגש למתן ציון'}]},[]);
 assert.deepEqual([r.items.length,r.skipped.length,r.submitted.length],[1,1,1]);
 assert.equal(r.items[0].row.due_date,'2026-12-27');assert.equal(r.items[0].row.due_text,'27.12.2026, 23:59');
 assert.doesNotMatch(JSON.stringify(r.items),/submitted|secret/);
 r=fromScan({assignments:[{...base,...pdf,status:'submitted',instructions:'הוגש למתן ציון'}]},[]);assert.equal(r.items[0].row.instructions,'');
 assert.equal(fromScan({assignments:[{...base,...pdf,dueAt:'2026-12-27T22:30:00Z'}]},[]).items[0].row.due_date,'2026-12-28');
});
test('later scans detect deadline changes without erasing known data',()=>{
 const old=row();const scan=dueAt=>fromScan({assignments:[{course:old.course,title:old.title,url,dueAt}]},[old]).items[0];
 assert.equal(scan('2026-12-31').change,'same');assert.equal(scan(null).change,'same');
 const c=scan('2027-01-03');assert.deepEqual(c.fields,['due_date','due_text']);assert.deepEqual(c.row.exercises,old.exercises);
});
test('a student gets current homework, not items due before joining',()=>{
 const r=run([],[row(),row({id:'lamda:assign:11',due_date:'2026-12-01'}),row({id:'lamda:assign:12',due_date:null})]);
 assert.deepEqual(r.tasks.map(t=>t.id),['lamda:assign:10','lamda:assign:12']);
 assert.deepEqual(parse({tasks:r.tasks}),r.tasks.map(t=>parse({tasks:[t]})[0]));assert.equal(parse({tasks:r.tasks})[0].url,url);
});
test('catalogue updates keep personal progress and are stable when repeated',()=>{
 let [t]=run([],[row()]).tasks;t.subtasks[0].done=true;t.subtasks.push({id:'p',label:'שלי',done:false});t.status='in_progress';
 const changed=row({due_date:'2027-01-05',exercises:exercisesFrom(['תרגיל 2','תרגיל 3'])});
 const once=run([t],[changed]).tasks;assert.equal(once[0].due,'2027-01-05');
 assert.deepEqual(once[0].subtasks.map(s=>[s.label,s.done,!!s.shared]),[['תרגיל 2',false,true],['תרגיל 3',false,true],['תרגיל 1',true,false],['שלי',false,false]]);
 assert.deepEqual(run(once,[changed]).tasks,once);
});
test('existing tasks link by URL, keep their ID, marks and completion',()=>{
 const t=task({source:url,subtasks:[{label:'תרגיל 1',done:true},{label:'תרגיל 2'}]});
 const r=run([t],[row()]);assert.equal(r.tasks.length,1);assert.equal(r.tasks[0].id,'mine');
 assert.deepEqual(r.tasks[0].subtasks.map(s=>s.done),[true,false]);
 const done=run([task({source:url,completed:true})],[row()]).tasks[0];assert.ok(done.completed&&done.subtasks.every(s=>s.done));
});
test('exact manual copy links; an unclear one waits for a decision',()=>{
 assert.equal(run([task({title:'תרגיל 9 - טיילור',subject:'חדו"א 1'})],[row()]).tasks[0].sharedId,'lamda:assign:10');
 assert.equal(run([task({title:'תרגיל 9 – טיילור'})],[row({title:'תרגיל 9 – טיילור. להגשה עד 31.12.2026'})]).tasks[0].sharedId,'lamda:assign:10');
 const unclear=run([task()],[row()]);assert.equal(unclear.pending.length,1);assert.equal(unclear.tasks.length,1);assert.equal(unclear.tasks[0].sharedId,undefined);
 assert.equal(run([task()],[row()],{...prefs,separate:{'lamda:assign:10':true}}).tasks.length,2);
 assert.equal(run([task({source:url+'99'})],[row()]).pending.length,0);
});
test('withdrawn or deselected homework disappears only when untouched',()=>{
 const fresh=run([],[row()]).tasks, started=structuredClone(fresh);started[0].status='in_progress';
 for(const [r,p] of [[row({withdrawn:true}),prefs],[row(),{...prefs,hidden:{'חדו״א 1':true}}]]){
  assert.equal(run(fresh,[r],p).tasks.length,0);assert.equal(run(started,[r],p).tasks.length,1);
  assert.equal(run(fresh,[r],p,new Set([fresh[0].id])).tasks.length,1);
 }
 assert.equal(run([task({source:url})],[row()],{...prefs,hidden:{'חדו״א 1':true}}).tasks.length,1);
 assert.equal(run(started,[],prefs).tasks.length,1);
});
