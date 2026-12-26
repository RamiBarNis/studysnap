/* Browser check of shared homework against a simulated Supabase. It never contacts the
   real project. Run after `npm run build`: node tests/shared-browser.cjs */
const {chromium}=require('playwright');const assert=require('node:assert/strict');
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const DIST=path.resolve(__dirname,'../dist');
const types={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.webmanifest':'application/manifest+json'};
const server=http.createServer((q,r)=>{const f=path.join(DIST,decodeURIComponent(new URL(q.url,'http://x').pathname).replace(/\/$/,'/index.html'));
  if(!f.startsWith(DIST)||!fs.existsSync(f)){r.writeHead(404).end();return;}r.writeHead(200,{'content-type':types[path.extname(f)]||'application/octet-stream'});fs.createReadStream(f).pipe(r);});
const uid=n=>'00000000-0000-4000-8000-00000000000'+n;
const LAMDA='https://lemida.biu.ac.il/mod/assign/view.php?id=';
const day=n=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Jerusalem'}).format(new Date(Date.now()+n*864e5));
function backend(){return {workspaces:{},rows:new Map(),admins:new Set([uid(1)]),downloads:0,down:false};}
async function attach(context,db){
  await context.routeWebSocket(/supabase\.co/,ws=>ws.close());
  await context.route(/googleapis|gstatic/,r=>r.abort());
  await context.route(/supabase\.co/,async route=>{
    const q=route.request(),u=new URL(q.url()),m=q.method();
    const cors={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'*'};
    const send=(body,status=200)=>route.fulfill({status,headers:cors,contentType:'application/json',body:JSON.stringify(body)});
    if(m==='OPTIONS')return route.fulfill({status:204,headers:cors});
    if(u.pathname.endsWith('/settings'))return send({external:{google:true}});
    if(u.pathname.endsWith('/logout'))return route.fulfill({status:204,headers:cors});
    if(u.pathname.endsWith('/token')){const n=Number(q.postDataJSON().email[1]);const user={id:uid(n),email:q.postDataJSON().email,aud:'authenticated',app_metadata:{},user_metadata:{}};
      const b=o=>Buffer.from(JSON.stringify(o)).toString('base64url');const exp=Math.floor(Date.now()/1000)+3600;
      return send({access_token:b({alg:'HS256',typ:'JWT'})+'.'+b({sub:user.id,exp})+'.x',token_type:'bearer',expires_in:3600,expires_at:exp,refresh_token:'r'+n,user});}
    const token=(await q.headerValue('authorization')||'').split('.')[1];const me=token&&JSON.parse(Buffer.from(token,'base64url')).sub;
    if(!me)return send({message:'no session'},401);
    const eq=k=>u.searchParams.get(k)?.replace(/^eq\./,'');
    if(u.pathname.endsWith('/studybrain_admins'))return send(db.admins.has(me)?[{user_id:me}]:[]);
    if(u.pathname.endsWith('/studybrain_assignments')){
      if(db.down)return send({message:'down'},500);
      if(m==='GET')return send([...db.rows.values()]);
      if(!db.admins.has(me))return send({code:'42501',message:'rls'},403);
      if(m==='POST'){const list=[].concat(q.postDataJSON());list.forEach(r=>db.rows.set(r.id,r));return send(list.map(r=>({id:r.id})),201);}
      const row=db.rows.get(eq('id'));Object.assign(row,q.postDataJSON());return send([{id:row.id}]);
    }
    if(u.pathname.endsWith('/studybrain_workspace')){
      const w=db.workspaces[me];
      if(m==='GET'){if(!w)return send([]);if(u.searchParams.get('select').includes('payload')){db.downloads++;return send([w]);}return send([{revision:w.revision}]);}
      const body=q.postDataJSON();
      if(m==='POST'){if(w)return send({code:'23505',message:'dup'},409);db.workspaces[me]={revision:body.revision,payload:body.payload};return send([{revision:body.revision}],201);}
      if(!w||w.revision!==eq('revision'))return send([]);
      Object.assign(w,body);return send([{revision:w.revision}]);
    }
    return send({message:'unexpected '+m+' '+u.pathname},404);
  });
}
const errors=[];
async function open(browser,db,url,viewport){const c=await browser.newContext(viewport?{viewport}:{});c.setDefaultTimeout(12000);await attach(c,db);const p=await c.newPage();p.on('pageerror',e=>errors.push(e.message));await p.goto(url);return p;}
async function login(p,n){await p.locator('#login-gate').waitFor();await p.locator('#login-gate summary').click();await p.fill('#sync-email','u'+n+'@test.invalid');await p.fill('#sync-password','x');await p.click('#sync-auth button');
  await p.waitForFunction(()=>window.StudyBrainStorage?.owner&&document.querySelector('#sync-status').textContent.startsWith('מסונכרן'));}
// The sign-in page shows before the app scripts load, so wait for them after a reload.
const tasks=async p=>(await p.waitForFunction(()=>window.StudyBrainTasks?.snapshot())).jsonValue();
const until=async(p,fn,arg)=>p.waitForFunction(fn,arg,{timeout:12000});
const settle=(p,db,n,test)=>(async()=>{for(let i=0;i<100;i++){if(db.workspaces[uid(n)]&&test(db.workspaces[uid(n)].payload))return;await p.waitForTimeout(100);}throw Error('not saved for user '+n);})();
const row=(n,over={})=>({id:'lamda:assign:'+n,course:'אלגברה',title:'תרגיל '+n,due_date:day(5),due_text:'מועד '+n,url:LAMDA+n,instructions:'הנחיות',exercises:[1,2,3].map(i=>({id:'x:תרגיל '+i,label:'תרגיל '+i})),withdrawn:false,...over});

async function publishing(browser,url){
  const db=backend();
  db.workspaces[uid(1)]={revision:'r0',payload:{version:2,tasks:[
    {id:'moodle-1',title:'שם ישן',subject:'אלגברה',due:day(2),source:LAMDA+1,subtasks:[{label:'תרגיל 1',done:true},{label:'תרגיל 2',done:false}]},
    {id:'moodle-2',title:'הוגשה',subject:'אלגברה',due:day(-3),source:LAMDA+2,subtasks:[]}],
    focus:{__control:5,'moodle-1':{remaining:600000,endAt:null,duration:3000000}},sessions:[{id:'moodle-1:9',completedAt:Date.now(),duration:1500000,subject:'אלגברה'}]}};
  const a=await open(browser,db,url);await login(a,1);
  await settle(a,db,1,p=>p.version===3);
  await a.click('#tab-files');await a.locator('#publish-panel').waitFor();
  const scan={assignments:[
    {course:'אלגברה',title:'תרגיל בית 1',url:LAMDA+1,dueAt:day(3)+'T23:59:00+02:00',status:'not-submitted',instructions:'<img src=x onerror=alert(1)>',instructorPdf:'visible',attachments:[{name:'private.pdf',url:'x'}]},
    {course:'אלגברה',title:'הוגשה',url:LAMDA+2,dueAt:day(-3),status:'submitted',instructions:'הוגש למתן ציון',attachments:[]},
    {course:'אלגברה',title:'בלי קובץ',url:LAMDA+3,status:'not-submitted',attachments:[]}]};
  await a.setInputFiles('#publish-file',{name:'scan.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(scan))});
  await a.locator('#publish-preview').waitFor();assert.equal(db.rows.size,0);
  assert.equal(await a.locator('.publish-item textarea').nth(1).inputValue(),'תרגיל 1\nתרגיל 2');
  fs.mkdirSync('output/shared',{recursive:true});await a.locator('#publish-panel').screenshot({path:'output/shared/publish.png'});
  await a.click('#publish-confirm');
  await until(a,()=>window.StudyBrainTasks.snapshot().some(t=>t.sharedId));
  assert.equal(db.rows.size,1);assert.doesNotMatch(JSON.stringify([...db.rows.values()]),/private\.pdf|submitted|הוגש/);
  await until(a,()=>window.StudyBrainTasks.snapshot().some(t=>t.sharedId));
  const mine=await tasks(a);assert.equal(mine.length,2);
  assert.deepEqual([mine[0].id,mine[0].title,mine[0].due,mine[0].subtasks.map(s=>s.done)],['moodle-1','תרגיל בית 1',day(3),[true,false]]);
  assert.equal(mine[1].completed,true);
  await settle(a,db,1,p=>p.tasks.some(t=>t.sharedId)&&p.tasks[1].completed);
  const saved=db.workspaces[uid(1)].payload;assert.equal(saved.focus['moodle-1'].remaining,600000);assert.equal(saved.sessions.length,1);
  console.log('PASS publishing: verified items only, existing task linked with marks, timer and session');
  const s=await open(browser,db,url);await login(s,2);await until(s,()=>window.StudyBrainTasks.snapshot().length===1);
  assert.equal((await tasks(s))[0].completed,false);assert.equal(await s.locator('#publish-panel').isVisible(),false);
  await s.click('#tab-tasks');await s.click('#task-list .task-title-btn');
  await s.waitForTimeout(600);await s.screenshot({path:'output/shared/task.png'});const box=await s.locator('#modal-root .modal').boundingBox();assert.ok(box.y>=0&&box.y+box.height<=721,JSON.stringify(box));assert.equal(await s.getAttribute('#modal-lamda','href'),LAMDA+1);assert.equal(await s.locator('#modal-edit,#modal-delete,.modal-exercise-remove,.modal-desc img').count(),0);
  console.log('PASS student sees the link; shared fields are read-only and escaped');
}
async function students(browser,url){
  const db=backend();[1,2].forEach(n=>db.rows.set('lamda:assign:'+n,row(n)));
  db.rows.set('old',row(8,{due_date:day(-1)}));db.rows.set('phys',row(9,{course:'פיזיקה'}));
  const [b,c]=await Promise.all([open(browser,db,url,{width:390,height:844}),open(browser,db,url)]);
  await b.locator('#login-gate').waitFor();assert.ok(await b.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  fs.mkdirSync('output/shared',{recursive:true});
  const visitor=await open(browser,db,url,{width:1280,height:800});await visitor.locator('#login-gate').waitFor();
  assert.equal(await visitor.locator('#view-app').isVisible(),false);
  for(const [p,name] of [[b,'mobile'],[visitor,'desktop']]){
    await p.evaluate(async()=>{for(const i of document.querySelectorAll('.landing img')){i.loading='eager';await i.decode();}});
    await p.screenshot({path:'output/shared/landing-'+name+'.png',fullPage:true});}
  let destination='';await visitor.route(/\/auth\/v1\/authorize/,r=>{destination=r.request().url();return r.fulfill({body:'google'});});
  await visitor.click('#sync-google');await visitor.waitForURL(/authorize/);assert.match(destination,/provider=google/);await visitor.context().close();

  assert.match(await b.textContent('#login-title'),/שלום, אורח/);assert.ok(await b.locator('#sync-google').evaluate(e=>e.getBoundingClientRect().bottom<innerHeight));
  await login(b,2);await until(b,()=>window.StudyBrainTasks.snapshot().length===3);assert.equal(await b.locator('dialog[open]').count(),0);
  assert.equal(await b.evaluate(()=>JSON.parse(window.StudyBrainStorage.getItem('studybrain-courses')).length),5);
  await b.click('#tab-files');await b.locator('#install-title').waitFor();await b.waitForTimeout(500);assert.ok(await b.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await b.screenshot({path:'output/shared/files-mobile.png',fullPage:true});
  await b.click('#tab-home');await b.click('#choose-courses');await b.locator('#course-picker-dialog').waitFor();await b.screenshot({path:'output/shared/picker-mobile.png'});
  await b.locator('#course-picker-dialog input[value="פיזיקה"]').uncheck();await b.click('#course-picker-dialog button');await login(c,3);
  await until(b,()=>window.StudyBrainTasks.snapshot().length===2);await until(c,()=>window.StudyBrainTasks.snapshot().length===3);
  await b.click('#tab-tasks');await b.locator('[data-exercise-task="lamda:assign:1"]').nth(0).click();
  await c.click('#tab-tasks');await c.locator('[data-exercise-task="lamda:assign:1"]').nth(2).click();
  for(const [p,m] of [[b,25],[c,40]])await p.evaluate(m=>{const s=window.StudyBrainStorage,k='studybrain-focus-v1';s.setItem(k,JSON.stringify({...JSON.parse(s.getItem(k)||'{}'),__sessions:[{id:'s'+m,completedAt:Date.now(),duration:m*60000,subject:'אלגברה'}]}));window.StudyBrainTimer.reload();},m);
  await settle(b,db,2,p=>p.sessions.length===1&&p.tasks[0].subtasks[0].done);await settle(c,db,3,p=>p.sessions.length===1&&p.tasks[0].subtasks[2].done);
  assert.deepEqual([2,3].map(n=>db.workspaces[uid(n)].payload.sessions[0].duration/60000),[25,40]);
  assert.deepEqual([2,3].map(n=>db.workspaces[uid(n)].payload.tasks[0].subtasks.map(s=>+s.done).join('')),['100','001']);
  assert.match(await c.textContent('#home-study-hours'),/40/);
  console.log('PASS two students: separate courses, marks and session totals');
  db.rows.get('lamda:assign:1').due_date=day(9);await b.reload();
  await until(b,d=>window.StudyBrainTasks.snapshot().some(t=>t.due===d),day(9));assert.deepEqual((await tasks(b))[0].subtasks.map(s=>s.done),[true,false,false]);
  db.down=true;await b.reload();await until(b,()=>document.querySelector('#sync-status').textContent.startsWith('מסונכרן'));assert.equal((await tasks(b)).length,2);db.down=false;
  console.log('PASS deadline change keeps marks; catalogue outage keeps tasks');
  // Second device for student 2, marking a different exercise while the first is offline.
  const b2=await open(browser,db,url);await login(b2,2);await until(b2,()=>window.StudyBrainTasks.snapshot().length===2);
  await b.context().setOffline(true);await b.click('#tab-tasks');await b.locator('[data-exercise-task="lamda:assign:1"]').nth(1).click();
  await b2.click('#tab-tasks');await b2.locator('[data-exercise-task="lamda:assign:1"]').nth(2).click();
  await settle(b2,db,2,p=>p.tasks[0].subtasks[2].done);await b.context().setOffline(false);
  await settle(b,db,2,p=>p.tasks[0].subtasks.every(s=>s.done));
  console.log('PASS marks from two devices merge');
  await b.waitForTimeout(1500);const before=db.downloads;for(let i=0;i<3;i++){await b.evaluate(()=>window.dispatchEvent(new Event('focus')));await b.waitForTimeout(250);}assert.equal(db.downloads,before);
  console.log('PASS idle checks do not download the workspace');
  await c.click('#auth-logout');await c.locator('#login-gate').waitFor();assert.equal((await tasks(c)).length,0);await login(c,4);assert.equal((await tasks(c)).some(t=>t.subtasks.some(s=>s.done)),false);
  console.log('PASS another account on the same browser starts clean');
}
async function fixes(browser,url){
  const db=backend();db.workspaces[uid(2)]={revision:'r0',payload:{version:2,tasks:[
    {id:'a',title:'A',subject:'X',due:day(5),subtasks:[{label:'1'},{label:'2'}]},{id:'b',title:'B',subject:'X',due:day(-3),subtasks:[]},
    {id:'c',title:'C',subject:'X',due:day(5),subtasks:[{label:'1',done:true},{label:'2',done:true},{label:'3'}]},{id:'d',title:'D',subject:'X',due:day(5),description:'תרגילים 1-3',subtasks:[]},
    {id:'e',title:'E',subject:'X',due:day(-3),completed:true,subtasks:[]}]}};
  const p=await open(browser,db,url);await login(p,2);await until(p,()=>window.StudyBrainTasks.snapshot().find(t=>t.id==='d')?.subtasks.length===3);
  await p.click('#tab-tasks');const get=async id=>(await tasks(p)).find(t=>t.id===id);
  assert.equal(await p.locator('#task-list [data-id=b]').count(),1);assert.equal(await p.locator('#task-list [data-id=e]').count(),0);assert.match(await p.textContent('#heart-left'),/^4 /);
  await p.click('#task-list [data-cycle-status=c]');await p.locator('#task-completion-dialog').waitFor();await p.click('#task-completion-dialog [value=cancel]');
  assert.deepEqual((await get('c')).subtasks.map(s=>s.done),[true,true,false]);
  await p.click('#task-list [data-cycle-status=a]');
  for(let i=0;i<3;i++){await p.click('#task-list [data-open=d]');await p.click('[data-remove-subtask="0"]');await p.click('#modal-close');}
  await settle(p,db,2,w=>w.tasks.find(t=>t.id==='d').noAutoScan);
  await p.reload();await until(p,()=>document.querySelector('#sync-status').textContent.startsWith('מסונכרן'));await p.waitForTimeout(2500);
  assert.equal((await get('a')).status,'in_progress');assert.equal((await get('d')).subtasks.length,0);
  await p.evaluate(()=>{const s=window.StudyBrainStorage,k='studybrain-focus-v1';s.setItem(k,JSON.stringify({a:{remaining:300000,endAt:null,duration:3000000,subject:'X'}}));window.StudyBrainTimer.reload();});
  await p.click('#tab-tasks');await p.click('#task-list .task-title-btn[data-open=a]');await p.click('#task-focus .task-timer-finish');
  await settle(p,db,2,w=>w.sessions.length===1&&w.sessions[0].duration===2700000);
  console.log('PASS overdue, bulb confirmation, in-progress, deleted checklist and partial session');
}
(async()=>{
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port+'/';
  const browser=await chromium.launch({channel:'chrome',headless:true});
  const results=await Promise.allSettled([publishing,students,fixes].map(f=>f(browser,url)));
  await browser.close();server.close();
  for(const r of results)if(r.status==='rejected')console.error('FAIL',r.reason);
  if(errors.length)console.error('PAGE ERRORS',errors);
  process.exit(errors.length||results.some(r=>r.status==='rejected')?1:0);
})();
