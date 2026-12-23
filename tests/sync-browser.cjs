const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const appURL=process.env.SYNC_TEST_URL || 'http://127.0.0.1:8014';
const emailA=process.env.SYNC_TEST_EMAIL_A, emailB=process.env.SYNC_TEST_EMAIL_B, password=process.env.SYNC_TEST_PASSWORD;
if(!emailA || !emailB || !password) throw Error('Provide two disposable confirmed accounts via SYNC_TEST_EMAIL_A, SYNC_TEST_EMAIL_B, and SYNC_TEST_PASSWORD. Never use personal accounts.');
(async()=>{
 require('node:fs').mkdirSync('output/sync',{recursive:true});
 const browser=await chromium.launch({headless:true,channel:'chrome'});
 const errors=[];
 const contexts=await Promise.all([browser.newContext(),browser.newContext(),browser.newContext()]);
 const pages=await Promise.all(contexts.map(c=>c.newPage()));
 for(const [i,p] of pages.entries()){p.on('pageerror',e=>{errors.push(e.message);console.log('PAGE ERROR',e.message)});await p.goto(appURL);}
 const [a,b,c]=pages;
 async function login(p,email){
  await p.locator('#login-gate').waitFor();if(!await p.locator('#sync-email').isVisible())await p.locator('#login-gate summary').click();await p.locator('#sync-email').fill(email);
  await p.locator('#sync-password').fill(password);
  await p.locator('#sync-auth button[value="login"]').click();
  await p.waitForFunction(()=>document.querySelector('#sync-status').textContent.startsWith('מסונכרן'),{},{timeout:45000});
 }
 async function synced(p){await p.waitForFunction(()=>document.querySelector('#sync-status').textContent.startsWith('מסונכרן'),{},{timeout:45000});}
 const task={id:'sync-fixture-a',title:'Synchronization check',subject:'Testing',due:'2026-12-01',priority:'medium',completed:false};
 await a.evaluate(task=>window.StudyBrainTasks.replaceFromCloud(window.StudyBrainBackup.parse({tasks:[task]})),task);
 await login(a,emailA);
 await login(b,emailA);
 await b.waitForFunction(()=>window.StudyBrainTasks.snapshot().some(t=>t.id==='sync-fixture-a'));
 console.log('PASS first login imports guest task, second device receives it');
 await a.evaluate(async()=>{await window.StudyBrainAttachments.add('sync-fixture-a',new File(['%PDF-1.4\nSync test\n%%EOF'],'sync-test.pdf',{type:'application/pdf'}));});
 for(let i=0;i<180;i++){if(await b.evaluate(async()=> (await window.StudyBrainAttachments.list('sync-fixture-a')).length===1))break;await new Promise(r=>setTimeout(r,250));}
 assert.equal(await b.evaluate(async()=>await (await window.StudyBrainAttachments.list('sync-fixture-a'))[0].blob.text()),'%PDF-1.4\nSync test\n%%EOF');
 console.log('PASS PDF bytes arrive automatically');
 await a.evaluate(()=>window.StudyBrainTimer.pause(window.StudyBrainTimer.standaloneId));
 await a.locator('#open-pomodoro').click();
 await a.locator('#standalone-focus .task-timer-toggle').click();
 await b.waitForFunction(()=>!!window.StudyBrainTimer.runningId(),{},{timeout:45000});
 const remaining=await Promise.all([a,b].map(p=>p.evaluate(()=>window.StudyBrainTimer.remainingLabel())));
 const seconds=value=>value.split(':').reduce((minutes,part)=>minutes*60+Number(part),0);
 assert.ok(Math.abs(seconds(remaining[0])-seconds(remaining[1]))<=1);
 console.log('PASS active timer appears on second device with matching remaining time');
 await synced(a);await synced(b);
 await contexts[1].setOffline(true);
 await b.evaluate(()=>{const tasks=window.StudyBrainTasks.snapshot();tasks[0].completed=true;window.StudyBrainTasks.replaceFromCloud(tasks);});
 await a.evaluate(()=>{const tasks=window.StudyBrainTasks.snapshot();tasks[0].title='Renamed on computer';window.StudyBrainTasks.replaceFromCloud(tasks);});
 await synced(a);
 await contexts[1].setOffline(false);
 await a.waitForFunction(()=>window.StudyBrainTasks.snapshot()[0].completed,{},{timeout:45000});
 await b.waitForFunction(()=>window.StudyBrainTasks.snapshot()[0].title==='Renamed on computer',{},{timeout:45000});
 console.log('PASS offline edits merge across separate fields without losing either');
 const sessionId=await a.evaluate(()=>{
   const end=Date.now()+5000;
   window.StudyBrainStorage.setItem('studybrain-focus-v1',JSON.stringify({__control:Date.now(),__sessions:JSON.parse(window.StudyBrainStorage.getItem('studybrain-focus-v1')||'{}').__sessions || [],fixture:{remaining:5000,endAt:end,duration:60000}}));
   window.StudyBrainTimer.reload();
   window.StudyBrainWorkspace.replaceFromCloud([{id:'exam-fixture',title:'Test exam',course:'Testing',date:'2026-12-01',time:'10:00',location:'Room'}]);
   window.StudyBrainStorage.setItem('studybrain-courses',JSON.stringify(['Testing','Extra course']));
   return 'fixture:'+end;
 });
 await b.waitForFunction(id=>JSON.parse(window.StudyBrainStorage.getItem('studybrain-focus-v1')||'{}').__sessions?.some(s=>s.id===id),sessionId,{timeout:30000});
 await a.waitForFunction(id=>JSON.parse(window.StudyBrainStorage.getItem('studybrain-focus-v1')||'{}').__sessions?.some(s=>s.id===id),sessionId,{timeout:30000});
 await synced(a);await synced(b);await b.reload();await synced(b);
 assert.equal(await b.evaluate(id=>JSON.parse(window.StudyBrainStorage.getItem('studybrain-focus-v1')).__sessions.filter(s=>s.id===id).length,sessionId),1);
 assert.equal(await b.evaluate(()=>JSON.parse(window.StudyBrainStorage.getItem('studybrain-exams'))[0].id),'exam-fixture');
 assert.ok(await b.evaluate(()=>JSON.parse(window.StudyBrainStorage.getItem('studybrain-courses')).includes('Extra course')));
 console.log('PASS completed session counted once across devices/reload; exams and courses sync');
 await a.evaluate(async()=>{await window.StudyBrainFiles.remove((await window.StudyBrainAttachments.list('sync-fixture-a'))[0].id);});
 for(let i=0;i<180;i++){if(await b.evaluate(async()=> (await window.StudyBrainAttachments.list('sync-fixture-a')).length===0))break;await new Promise(r=>setTimeout(r,250));}
 assert.equal(await b.evaluate(async()=> (await window.StudyBrainAttachments.list('sync-fixture-a')).length),0);
 console.log('PASS attachment deletion propagates');
 await login(c,emailB);
 assert.equal(await c.evaluate(()=>window.StudyBrainTasks.snapshot().length),0);
 assert.equal(await c.evaluate(async()=>(await window.StudyBrainFiles.list()).length),0);
 console.log('PASS different account receives no tasks or files');
 await a.locator('#auth-logout').click();
 await a.waitForFunction(()=>!window.StudyBrainStorage.owner);
 assert.equal(await a.evaluate(()=>window.StudyBrainTasks.snapshot().length),0);
 await login(a,emailB);
 assert.equal(await a.evaluate(()=>window.StudyBrainTasks.snapshot().length),0);
 console.log('PASS switching accounts on same device isolates cached data');
 console.log('Page errors:',JSON.stringify(errors));assert.deepEqual(errors,[]);
 await b.setViewportSize({width:390,height:844});await b.locator('#tab-files').click();
 await new Promise(r=>setTimeout(r,500));await b.screenshot({path:'output/sync/mobile.png',fullPage:true});
 const widths=await b.evaluate(()=>[document.documentElement.scrollWidth,innerWidth]);assert.equal(widths[0],widths[1]);console.log('PASS mobile layout fits viewport');
 await browser.close();
})().catch(e=>{console.error(e);process.exit(1)});
