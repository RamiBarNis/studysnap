const {test}=require('node:test');const assert=require('node:assert/strict');const {parse,merge}=require('../js/task-backup.js');
test('rejects malformed backups without a partial import',()=>{assert.throws(()=>parse({tasks:[{id:'x',title:'ok'},null]}));});
test('normalizes untrusted fields and retains completion',()=>{const [t]=parse({tasks:[{id:'a',title:'A',completed:true,due:'tomorrow',priority:'bad',estMinutes:999,subtasks:[null]}]});assert.equal(t.completed,true);assert.equal(t.due,'No deadline');assert.equal(t.priority,'medium');assert.equal(t.estMinutes,300);assert.equal(t.subtasks[0].done,false);});
test('merges repeated backups without overwriting local progress',()=>{const old={id:'a',title:'A',subject:'Math',due:'2026-11-18',completed:true};const fresh={...old,completed:false};const other={...old,id:'b',title:'B'};const result=merge([old],[fresh,other,other]);assert.equal(result.added,1);assert.equal(result.tasks[0].completed,true);assert.equal(merge(result.tasks,[fresh,other]).added,0);});

test('rejects impossible calendar dates while retaining valid leap days',()=>{const tasks=parse({tasks:[{id:'a',title:'A',due:'2026-02-31'},{id:'b',title:'B',due:'2028-02-29'}]});assert.equal(tasks[0].due,'No deadline');assert.equal(tasks[1].due,'2028-02-29');});
test('preserves valid task status and ignores invalid status values',()=>{const tasks=parse({tasks:[{id:'a',title:'A',status:'in_progress'},{id:'b',title:'B',status:'bad'}]});assert.equal(tasks[0].status,'in_progress');assert.equal(tasks[1].status,undefined);});
test('checklist items get repeatable unique IDs and shared fields are validated',()=>{
 const raw={tasks:[{id:'a',title:'A',sharedId:'lamda:assign:1',url:'https://lemida.biu.ac.il/mod/assign/view.php?id=1',subtasks:[{label:'1'},{id:'q',label:'2'},{id:'q',label:'3'}]},{id:'b',title:'B',url:'javascript:alert(1)'}]};
 const once=parse(raw);assert.deepEqual(once[0].subtasks.map(s=>s.id),['i0','q','q~1']);assert.deepEqual(parse({tasks:once}),once);
 assert.equal(once[0].sharedId,'lamda:assign:1');assert.ok(once[0].url);assert.equal(once[1].url,undefined);
});
