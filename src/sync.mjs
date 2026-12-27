import { createClient } from '@supabase/supabase-js';
import { mergeWorkspace, same, PAYLOAD_VERSION } from './sync-merge.mjs';
import { createCatalog } from './catalog.mjs';
import { measureClockOffset } from './clock-offset.mjs';
const URL = 'https://wdhunahyjtlkizhnkqpv.supabase.co';
const KEY = 'sb_publishable_eZx9c9SkaCwqWcbPBUsQNg_5tcPsxWg';
const MAX_KEEPALIVE_BYTES = 50000;
const utf8Encoder = new TextEncoder();
function fitsKeepalive(body) {
  return typeof body === 'string' && utf8Encoder.encode(body).length <= MAX_KEEPALIVE_BYTES;
}
function workspaceFetch(input, init) {
  const url = typeof input === 'string' ? input : input?.url || '';
  const method = (init?.method || 'GET').toUpperCase();
  if (url.includes('/rest/v1/studybrain_workspace') && (method === 'PATCH' || method === 'POST') && fitsKeepalive(init?.body)) {
    return fetch(input, { ...init, keepalive: true });
  }
  return fetch(input, init);
}
const client = createClient(URL, KEY, { global: { fetch: workspaceFetch } });
const $ = id => document.getElementById(id);
const storage = window.StudyBrainStorage;
let user = null, accessToken = '', lastRevision = '', lastCommitted = null, lastClockSyncAt = 0;
let channel, running = false, applying = false, queued = false, urgentQueued = false, scheduled, switching = false;
let syncConfirmed = false;
let lastWritten = '';
let clockConfirmed = false;
let authBusy = false;
const primaryStatus = $('auth-sync-status');
const detailStatus = $('sync-status');
function status(message) {
  if (primaryStatus.textContent === message) return;
  primaryStatus.textContent = message;
  detailStatus.textContent = message;
  $('login-status').textContent = message;
}
const check = result => { if(result.error) throw result.error; return result.data; };
const read = (key, fallback) => JSON.parse(storage.getItem(key) || JSON.stringify(fallback));
const baselineKey = 'studybrain-sync-base:'+storage.owner;
const digestCache = new Map();
async function digest(file) {
  const key = JSON.stringify([file.id, file.created, file.blob.size]);
  if (!digestCache.has(key)) {
    const hash = await crypto.subtle.digest('SHA-256', await file.blob.arrayBuffer());
    digestCache.set(key, Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2,'0')).join(''));
  }
  return digestCache.get(key);
}
async function syncClockOffset(force = false) {
  if (!navigator.onLine) return;
  if (!force && lastClockSyncAt && Date.now() - lastClockSyncAt < 5 * 60 * 1000) return;
  lastClockSyncAt = Date.now();
  try {
    const start = Date.now();
    const res = await fetch(location.pathname || '/', { method: 'HEAD', cache: 'no-store' });
    const offset = measureClockOffset(res.headers, start, Date.now());
    if (offset !== null) {
      window.StudyBrainTimer?.setClockOffset?.(offset);
      clockConfirmed = true;
    } else lastClockSyncAt = 0;
  } catch (_) { lastClockSyncAt = 0; /* Offline or server clock unavailable; try again at the next chance. */ }
}
const serverNow = () => window.StudyBrainTimer?.now?.() ?? Date.now();
function readLocalNonFileState() {
  const rawFocus = read('studybrain-focus-v1', {});
  const saved = rawFocus && typeof rawFocus === 'object' && !Array.isArray(rawFocus) ? rawFocus : {};
  const {__sessions: rawSessions = [], ...focus} = saved;
  const sessions = Array.isArray(rawSessions) ? rawSessions : [];
  const tasks = window.StudyBrainBackup.parse(read('studysnap-tasks', {tasks:[]}));
  const exams = read('studybrain-exams', []);
  const courses = read('studybrain-courses', []);
  return {
    tasks, focus, sessions,
    prefs: window.StudyBrainBackup.parsePrefs(read('studybrain-shared-prefs', {})),
    exams: Array.isArray(exams) ? exams : [],
    courses: Array.isArray(courses) ? courses : []
  };
}
async function capture() {
  // Finalize any locally expired running timers before reading persisted state.
  if (!applying) {
    applying = true;
    try { window.StudyBrainTimer?.flush?.(); } finally { applying = false; }
  }
  // Snapshot from persisted state, so writes from other tabs are included too.
  const blobs = await window.StudyBrainFiles.list();
  const files = [];
  for (const file of blobs) files.push({id:file.id, name:file.name, taskId:file.taskId || null,
    course:file.course || '', created:file.created, type:file.blob.type || 'application/octet-stream',
    bucket:'studybrain-files', path:user.id+'/'+await digest(file)});
  const local = readLocalNonFileState();
  return {data:{version:PAYLOAD_VERSION, ...local, files}, blobs};
}
function normalize(payload) {
  if(!payload) return {version:PAYLOAD_VERSION,prefs:{},tasks:[],files:[],focus:{},sessions:[],exams:[],courses:[]};
  if(payload.version && ![2,3,PAYLOAD_VERSION].includes(payload.version)) throw Error('גרסת הנתונים בענן אינה נתמכת. רענן את האתר.');
  const rawFocus = payload.focus && typeof payload.focus === 'object' && !Array.isArray(payload.focus) ? payload.focus : {};
  const {__sessions: focusSessions, ...focus} = rawFocus;
  const sessions = [
    ...(Array.isArray(payload.sessions) ? payload.sessions : []),
    ...(Array.isArray(focusSessions) ? focusSessions : [])
  ];
  return {...normalize(null), ...payload, version:PAYLOAD_VERSION, prefs:window.StudyBrainBackup.parsePrefs(payload.prefs), focus, sessions,
    exams:Array.isArray(payload.exams) ? payload.exams : [],
    courses:Array.isArray(payload.courses) ? payload.courses : [],
    tasks:window.StudyBrainBackup.parse(payload),
    files:(payload.files || []).map(file => ({id:file.id || JSON.stringify(['task-pdf',file.taskId,file.name]),
      name:file.name,taskId:file.taskId || null,course:file.course || '',created:file.created ?? 0,
      type:file.type || 'application/pdf',path:file.path,bucket:file.bucket || 'studybrain-pdfs'}))};
}
function assertCurrent(account) {
  if(!user || user.id!==account || storage.owner!==account || switching) throw Error('החשבון השתנה. הסנכרון נעצר.');
}
async function upload(merged, snapshot, account) {
  for(const file of merged.files) {
    const original = snapshot.data.files.find(f => f.id===file.id && f.path===file.path);
    if(!original) continue;
    const blob = snapshot.blobs.find(b => b.id===file.id)?.blob;
    if(!blob) continue;
    assertCurrent(account);
    // Content addressed immutable uploads; retries do not upload a second copy.
    // Send bytes directly: Safari's persisted Blobs can produce an empty
    // multipart upload, which prevents the entire workspace from syncing.
    const body = await blob.arrayBuffer();
    assertCurrent(account);
    const result = await client.storage.from(file.bucket).upload(file.path,body,{contentType:file.type,upsert:false});
    if(result.error && String(result.error.statusCode)!=='409' && result.error.error!=='Duplicate') throw result.error;
  }
}
async function download(merged, snapshot, account) {
  const downloaded = new Map();
  for(const file of merged.files) {
    if(!['studybrain-files','studybrain-pdfs'].includes(file.bucket) || !file.path?.startsWith(account+'/') || typeof file.name!=='string') throw Error('פרטי קובץ בענן אינם תקינים.');
    if(snapshot.data.files.some(f => f.id===file.id && f.path===file.path)) continue;
    const blob = check(await client.storage.from(file.bucket).download(file.path));
    assertCurrent(account);
    downloaded.set(file.id,{...file,blob});
  }
  return downloaded;
}
async function apply(merged, previous, downloaded, account) {
  assertCurrent(account);
  applying = true;
  const wasInert = document.body.inert;
  const filesChanged = !same(merged.files,previous.data.files);
  const focused = document.activeElement;
  let timerMutated = false;
  if (filesChanged) document.body.inert = true;
  try {
    // Keep a recoverable copy, including overwritten files, before applying cloud changes.
    localStorage.setItem('studybrain-sync-recovery:'+account, JSON.stringify(previous.data));
    const writes=[], deletes=[];
    for(const file of previous.data.files) {
      const next = merged.files.find(f => f.id===file.id);
      if(!next || next.path!==file.path) {
        const original = previous.blobs.find(b => b.id===file.id);
        await archiveFile(original, account);
        if(!next) deletes.push(file.id);
      }
    }
    for(const file of merged.files) {
      const previousFile=previous.data.files.find(f=>f.id===file.id);
      if(same(previousFile,file)) continue;
      const ready = previousFile?.path===file.path ? {...file,blob:previous.blobs.find(f=>f.id===file.id).blob} : downloaded.get(file.id);
      if(!ready || ready.path!==file.path) throw Error('קובץ עדיין בהורדה. הסנכרון ינסה שוב.');
      writes.push({id:file.id,name:file.name,taskId:file.taskId || undefined,
        course:file.course || '',created:file.created ?? 0,blob:ready.blob.slice(0,ready.blob.size,file.type)});
    }
    if(writes.length || deletes.length) await window.StudyBrainFiles.applyCloud(previous.blobs,writes,deletes);
    if(!same(merged.tasks,previous.data.tasks)) window.StudyBrainTasks.replaceFromCloud(merged.tasks);
    if(!same(merged.focus,previous.data.focus) || !same(merged.sessions,previous.data.sessions)) {
      storage.setItem('studybrain-focus-v1',JSON.stringify({...merged.focus,__sessions:merged.sessions}));
      timerMutated = Boolean(window.StudyBrainTimer.reload());
    }
    if(!same(merged.exams,previous.data.exams)) window.StudyBrainWorkspace.replaceFromCloud(merged.exams);
    if(!same(merged.courses,previous.data.courses)) storage.setItem('studybrain-courses',JSON.stringify(merged.courses));
    if(!same(merged.prefs,previous.data.prefs)) storage.setItem('studybrain-shared-prefs',JSON.stringify(merged.prefs));
    if(filesChanged || !same(merged.courses,previous.data.courses)) await window.StudyBrainFiles.render();
    if(filesChanged) window.dispatchEvent(new Event('studybrain-files-synced'));
    return timerMutated;
  } finally {
    applying = false;
    if (filesChanged && !switching) {
      document.body.inert = wasInert;
      if (!wasInert && focused?.isConnected && document.activeElement === document.body) {
        focused.focus({preventScroll: true});
      }
    }
  }
}
function databasePut(name, file) {
  return new Promise((resolve,reject) => {
    const request=indexedDB.open(name,1);
    request.onupgradeneeded=()=>request.result.createObjectStore('files',{keyPath:'id'});
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>{
      const db=request.result,tx=db.transaction('files','readwrite');
      tx.objectStore('files').put(file);
      tx.oncomplete=()=>{db.close();resolve();};
      tx.onabort=()=>{db.close();reject(tx.error);};
    };
  });
}
async function archiveFile(file,account) {
  if(file) await databasePut('studybrain-recovery-'+account,{...file,id:JSON.stringify([file.id,file.created])});
}
async function cycle() {
  const account=user.id;
  for(let attempt=0;attempt<5;attempt++) {
    assertCurrent(account);
    const savedBase=JSON.parse(localStorage.getItem(baselineKey) || 'null');
    const base=savedBase && normalize(savedBase);
    const snapshot=await capture();
    // Most checks find nothing new, so download the workspace only when it changed.
    const latest=check(await client.from('studybrain_workspace').select('revision').eq('user_id',account).maybeSingle());
    const known=latest && lastCommitted && latest.revision===lastRevision;
    const record=known ? {revision:lastRevision,payload:lastCommitted} : latest &&
      check(await client.from('studybrain_workspace').select('revision,payload').eq('user_id',account).maybeSingle());
    assertCurrent(account);
    const remote=normalize(record?.payload);
    // Rewrite older data once, so tabs still running the previous version stop saving over it.
    const outdated=record && record.payload.version!==PAYLOAD_VERSION;
    const merged=mergeWorkspace(base,snapshot.data,remote,serverNow(),clockConfirmed);
    if(base && !same(base,remote) && !same(base,snapshot.data)) {
      localStorage.setItem('studybrain-sync-conflict:'+account,JSON.stringify({at:Date.now(),base,local:snapshot.data,cloud:remote}));
    }
    // Upload only files absent from the current cloud manifest.
    const missing={...snapshot,data:{...snapshot.data,files:snapshot.data.files.filter(f=>!remote.files.some(r=>r.path===f.path && r.bucket===f.bucket))}};
    await upload(merged,missing,account);
    const downloaded=await download(merged,snapshot,account);
    let committed=remote;
    let committedRevision=record?.revision || '';
    if(!same(merged,remote) || !record || outdated) {
      const revision=lastWritten=crypto.randomUUID();
      const query=client.from('studybrain_workspace');
      const result=record ? await query.update({revision,payload:merged}).eq('user_id',account).eq('revision',record.revision).select('revision') :
        await query.insert({user_id:account,revision,payload:merged}).select('revision');
      if(result.error?.code==='23505' || (!result.error && !result.data.length)) continue;
      check(result); committed=merged; committedRevision=revision;
    }
    assertCurrent(account);
    lastRevision = committedRevision;
    lastCommitted = committed;
    // Preserve edits made while a file/network request was in flight.
    const current=await capture();
    assertCurrent(account);
    const next=mergeWorkspace(snapshot.data,current.data,committed,serverNow(),clockConfirmed);
    const localChanged = !same(next,current.data);
    const timerMutated = localChanged ? await apply(next,current,downloaded,account) : false;
    localStorage.setItem(baselineKey,JSON.stringify(committed));
    if(!same(next,committed) || timerMutated) {
      queued=true;
      if (timerMutated) urgentQueued=true;
    }
    return localChanged || committed !== remote || timerMutated;
  }
  throw Error('בוצעו שינויים במכשיר אחר. ניסיון נוסף יתבצע אוטומטית.');
}
async function sync(quiet = false) {
  if(!user || switching || storage.owner!==user.id) return;
  if(running){queued=true;if(!quiet)urgentQueued=true;return;}
  if(!navigator.onLine){syncConfirmed=false;status('ממתין לחיבור · השינויים שמורים במכשיר');return;}
  running=true;queued=false;urgentQueued=false;
  if (!quiet) status('מסנכרן…');
  try {
    // Serialize this account's tabs, including writes during cloud application.
    const changed = navigator.locks ? await navigator.locks.request('studybrain-sync:'+user.id,cycle) : await cycle();
    if (!quiet || changed || !syncConfirmed) {
      status(queued?'מסנכרן…':'מסונכרן · '+new Date().toLocaleTimeString('he-IL',{hour:'2-digit',minute:'2-digit'}));
    }
    syncConfirmed = true;
    // Only after the cloud copy arrived, so existing tasks are linked rather than duplicated.
    catalog.refresh();
  } catch(error) {
    syncConfirmed = false;
    status('השינויים שמורים במכשיר · הסנכרון ינסה שוב. '+(error.message || 'בדוק חיבור לאינטרנט.'));
  } finally {
    running=false;
    if(queued) {
      const delay = urgentQueued ? 0 : 700;
      urgentQueued = false;
      schedule(delay);
    }
  }
}
function schedule(delay = 700) {
  if(applying || switching) return;
  clearTimeout(scheduled);
  scheduled = null;
  if (running) {
    queued = true;
    if (delay <= 0) urgentQueued = true;
    return;
  }
  if (delay <= 0) { sync(); return; }
  if(user) status(navigator.onLine?'ממתין לסנכרון…':'ממתין לחיבור · השינויים שמורים במכשיר');
  scheduled=setTimeout(()=>{ scheduled=null; sync(); }, delay);
}
function flushOnHide() {
  if (!user || switching || storage.owner !== user.id || !navigator.onLine) return;
  if (scheduled) { clearTimeout(scheduled); scheduled = null; }
  if (accessToken && lastRevision && lastCommitted) {
    try {
      const localQuick = { version: PAYLOAD_VERSION, ...readLocalNonFileState(), files: lastCommitted.files };
      const merged = mergeWorkspace(lastCommitted, localQuick, lastCommitted, serverNow(), clockConfirmed);
      if (!same(merged, lastCommitted)) {
        const body = JSON.stringify({ revision: crypto.randomUUID(), payload: merged });
        if (fitsKeepalive(body)) {
          fetch(URL + '/rest/v1/studybrain_workspace?user_id=eq.' + encodeURIComponent(user.id) + '&revision=eq.' + encodeURIComponent(lastRevision), {
            method: 'PATCH',
            keepalive: true,
            headers: {
              apikey: KEY,
              Authorization: 'Bearer ' + accessToken,
              'Content-Type': 'application/json',
              Prefer: 'return=minimal'
            },
            body
          }).catch(() => {});
          return;
        }
      }
    } catch (_) { /* Fall back to normal sync attempt below. */ }
  }
  if (!running) sync();
}
async function selectAccount(next) {
  if(next===storage.owner) return;
  switching=true;
  document.body.inert=true;
  try {
    if(next && !storage.owner && !localStorage.getItem('studybrain-guest-claimed')) {
      // Only the first account may claim legacy guest data. Other accounts get
      // their own empty cache. Copy before removing anything from the guest.
      for(const key of storage.keys) {
        const value=storage.getItem(key);
        if(value!==null) localStorage.setItem('studybrain-account:'+next+':'+key,value);
      }
      for(const file of await window.StudyBrainFiles.list()) await databasePut('studysnap-library-'+next,file);
      localStorage.setItem('studybrain-guest-claimed',next);
      for(const key of storage.keys) localStorage.removeItem(key);
      for(const file of await window.StudyBrainFiles.list()) await window.StudyBrainFiles.remove(file.id);
    }
    localStorage.setItem('studybrain-active-account',next);
    location.reload();
  } catch(error) {switching=false;document.body.inert=false;status('לא ניתן להעביר את הנתונים לחשבון: '+error.message);}
}
function showLogin(visible) {
  document.documentElement.classList.toggle('signed-out', visible);
}
const authForm = $('sync-auth');
const authEmail = $('sync-email');
const authPassword = $('sync-password');
authForm.addEventListener('submit',async event=>{
  event.preventDefault();
  if (authBusy) return;
  const credentials={email:authEmail.value.trim(),password:authPassword.value};
  authBusy = true;
  authForm.setAttribute('aria-busy', 'true');
  authEmail.readOnly = authPassword.readOnly = true;
  status('מתחבר…');
  try {
    check(await client.auth.signInWithPassword(credentials));
    authPassword.value='';
  } catch(error) {
    const messages = {
      invalid_credentials: 'הדוא״ל או הסיסמה שגויים.',
      email_not_confirmed: 'יש לאמת את כתובת הדוא״ל לפני ההתחברות.'
    };
    status(!navigator.onLine ? 'אין חיבור לאינטרנט. התחבר לרשת ונסה שוב.' :
      messages[error.code] || 'לא ניתן להתחבר כרגע. נסה שוב.');
  } finally {
    authBusy = false;
    authForm.removeAttribute('aria-busy');
    authEmail.readOnly = authPassword.readOnly = false;
  }
});
for (const button of document.querySelectorAll('[data-google-login]')) button.onclick=async()=>{
  if (authBusy) return;
  status('עוברים ל־Google…');
  try{check(await client.auth.signInWithOAuth({provider:'google',options:{redirectTo:location.origin+location.pathname}}));}
  catch(_){status(navigator.onLine?'לא ניתן לפתוח את הכניסה עם Google. נסה שוב.':'אין חיבור לאינטרנט. התחבר לרשת ונסה שוב.');}
};
async function logout() {
  try {check(await client.auth.signOut({scope:'local'}));}
  catch(error){status(error.message);}
}
$('auth-logout').onclick=logout;
// Offline, an expired session cannot be renewed yet. It is still saved, so keep this
// person's cached workspace open instead of switching to an empty signed-out one.
const sessionKey='sb-'+new window.URL(URL).hostname.split('.')[0]+'-auth-token';
const catalog=createCatalog({client,storage,currentUser:()=>switching?'':user?.id || ''});
client.auth.onAuthStateChange((event,session)=>{
  // Do not await Supabase operations inside its auth callback.
  setTimeout(async()=>{
    const next=session?.user || null;
    if(event==='INITIAL_SESSION' && !next && storage.owner && localStorage.getItem(sessionKey)) {
      status('ממתין לחיבור · השינויים שמורים במכשיר');
      return;
    }
    accessToken=session?.access_token || '';
    if((next?.id || '')!==storage.owner){user=null;lastRevision='';lastCommitted=null;await selectAccount(next?.id || '');return;}
    if(user?.id!==next?.id) catalog.reset();
    user=next;
    showLogin(!user);
    $('sync-actions').hidden=!user;
    $('auth-name').hidden=!user;$('account-footer').hidden=!user;
    $('sync-user').textContent=$('auth-name').textContent=user?.email || '';
    if(!user){lastRevision='';lastCommitted=null;status(/[?#&]error=/.test(location.href)?'הכניסה עם Google לא הושלמה. נסה שוב.':'');return;}
    syncClockOffset();
    if(!channel) channel=client.channel('workspace:'+user.id).on('postgres_changes',{
      event:'*',schema:'public',table:'studybrain_workspace',filter:'user_id=eq.'+user.id
    },change=>{
      // Our own save is announced back to us; only other devices' saves need a sync.
      if(!change.new?.revision || change.new.revision!==lastWritten) schedule(0);
    }).subscribe(state=>{if(state==='SUBSCRIBED') schedule(0);});
    schedule(0);
  },0);
});
window.addEventListener('studybrain-local-change',()=>schedule());
window.addEventListener('studybrain-sync-urgent',()=>schedule(0));
window.addEventListener('online',()=>{syncClockOffset(true);schedule(0);});
window.addEventListener('offline',()=>{
  syncConfirmed = false;
  status('ממתין לחיבור · השינויים שמורים במכשיר');
});
window.addEventListener('studybrain-account-storage',()=>{
  // Rehydrate other-tab changes before a user can save over stale in-memory data.
  applying=true;
  try {
    window.StudyBrainTasks.replaceFromCloud(window.StudyBrainBackup.parse(read('studysnap-tasks',{tasks:[]})));
    window.StudyBrainTimer.reload();
    window.StudyBrainWorkspace.replaceFromCloud(read('studybrain-exams',[]));
  } finally {applying=false;}
  schedule();
});
document.addEventListener('visibilitychange',()=>{
  if (document.hidden) {
    flushOnHide();
  } else {
    syncClockOffset();
    window.StudyBrainTimer?.flush?.();
    schedule(0);
  }
});
window.addEventListener('pagehide',flushOnHide);
window.addEventListener('pageshow',event=>{
  if (event.persisted) {
    syncClockOffset();
    window.StudyBrainTimer?.reload?.();
    schedule(0);
  }
});
window.addEventListener('focus',()=>{
  if (!document.hidden && !running) sync(true);
});
syncClockOffset();
setInterval(()=>{if(!document.hidden && !running)sync(true);},60000);
fetch(URL+'/auth/v1/settings',{headers:{apikey:KEY}}).then(r=>r.json()).then(settings=>{
  for (const button of document.querySelectorAll('[data-google-login]')) button.hidden=settings.external?.google===false;
}).catch(()=>{});
