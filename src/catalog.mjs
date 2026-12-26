// Shared homework in the browser: loads the catalogue, applies it to the signed-in
// student's tasks, and gives the publisher a preview before anything becomes public.
const PREFS_KEY = 'studybrain-shared-prefs';
const REFRESH_MS = 5 * 60 * 1000;
// New students start with these, so every subject is ready before its first assignment.
const DEFAULT_COURSES = ['אלגברה לינארית', 'חדו״א 1', 'קומבינטוריקה', 'פיזיקה 1', 'מבוא להנדסת תוכנה ומחשבים'];
const COLUMNS = 'id,course,title,due_date,due_text,url,instructions,exercises,withdrawn';
const $ = id => document.getElementById(id);
const today = () => new Intl.DateTimeFormat('sv-SE', {timeZone: 'Asia/Jerusalem'}).format(new Date());

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}
function button(text, action, className = 'btn btn-ghost btn-sm') {
  const element = node('button', text, className);
  element.type = 'button';
  element.addEventListener('click', action);
  return element;
}
function field(label, input) {
  const wrap = node('label', label, 'form-label');
  input.classList.add('form-input');
  wrap.append(input);
  return wrap;
}

export function createCatalog({client, storage, currentUser}) {
  const shared = window.StudyBrainShared, backup = window.StudyBrainBackup;
  let rows = null, loadedAt = 0, admin = null, busy = false, again = false, draft = null;

  const prefs = () => backup.parsePrefs(JSON.parse(storage.getItem(PREFS_KEY) || '{}'));
  const savePrefs = next => storage.setItem(PREFS_KEY, JSON.stringify(next));
  const courses = () => [...new Set((rows || []).filter(row => !row.withdrawn).map(row => row.course))]
    .sort((a, b) => a.localeCompare(b, 'he'));
  const check = result => { if (result.error) throw result.error; return result.data; };

  async function load(account) {
    if (admin === null) {
      const mine = check(await client.from('studybrain_admins').select('user_id').eq('user_id', account));
      admin = mine.length > 0;
    }
    rows = check(await client.from('studybrain_assignments').select(COLUMNS).order('id'));
    loadedAt = Date.now();
  }

  async function refresh(force = false) {
    const account = currentUser();
    if (!account || storage.owner !== account) return;
    if (busy) { again = again || force; return; }
    busy = true;
    try {
      if (force || !rows || Date.now() - loadedAt > REFRESH_MS) await load(account);
      if (currentUser() !== account) return;
      $('publish-panel').hidden = !admin;
      $('choose-courses').hidden = !courses().length;
      if (admin) renderPublished();
      const choice = prefs();
      if (!choice.joined) {
        const own = JSON.parse(storage.getItem('studybrain-courses') || '[]');
        storage.setItem('studybrain-courses', JSON.stringify([...new Set([...own, ...DEFAULT_COURSES])]));
        savePrefs({...choice, joined: today()});
        await window.StudyBrainFiles.render();
      }
      await applyRows(account);
    } catch (_) {
      // Tasks already on this device stay usable. The next refresh tries again.
    } finally {
      busy = false;
      if (again) { again = false; refresh(true); }
    }
  }

  async function applyRows(account) {
    const files = await window.StudyBrainFiles.list();
    if (currentUser() !== account) return;
    const tasks = window.StudyBrainTasks.snapshot();
    const keep = new Set([...files.map(file => file.taskId).filter(Boolean),
      ...window.StudyBrainTimer.usedIds(tasks.map(task => task.id))]);
    const result = shared.apply(tasks, rows, prefs(), today(), keep);
    const next = backup.parse(result);
    if (JSON.stringify(next) !== JSON.stringify(backup.parse({tasks}))) window.StudyBrainTasks.replaceFromCloud(next);
    renderPending(result.pending);
  }

  function renderPending(pending) {
    const area = $('shared-pending');
    area.hidden = !pending.length;
    area.replaceChildren();
    if (!pending.length) return;
    area.append(node('h2', 'מטלות דומות שכבר יש לך'),
      node('p', 'מטלה מהרשימה המשותפת דומה למטלה שהוספת בעצמך. בחר אם לחבר ביניהן. ההתקדמות שלך תישמר.', 'card-sub'));
    pending.forEach(({row, candidates}) => {
      const item = node('div', undefined, 'shared-pending-item');
      item.append(node('strong', row.course + ' · ' + row.title));
      const actions = node('div', undefined, 'file-actions');
      candidates.forEach(candidate => actions.append(button('זו אותה מטלה: ' + candidate.title, () => {
        const tasks = window.StudyBrainTasks.snapshot();
        const task = tasks.find(value => value.id === candidate.id);
        if (task) { task.sharedId = row.id; window.StudyBrainTasks.replaceFromCloud(tasks); }
        refresh();
      })));
      actions.append(button('מטלה נפרדת', () => {
        const choice = prefs();
        savePrefs({...choice, separate: {...choice.separate, [row.id]: true}});
        refresh();
      }));
      item.append(actions);
      area.append(item);
    });
  }

  function openPicker() {
    const dialog = $('course-picker-dialog');
    if (dialog.open || document.querySelector('dialog[open]')) return;
    const hidden = prefs().hidden || {};
    $('course-picker-list').replaceChildren(...courses().map(course => {
      const label = node('label', undefined, 'course-picker-option');
      const input = document.createElement('input');
      input.type = 'checkbox'; input.value = course; input.checked = !hidden[course];
      label.append(input, node('span', course));
      return label;
    }));
    dialog.showModal();
  }
  $('choose-courses').addEventListener('click', openPicker);
  $('course-picker-dialog').addEventListener('close', () => {
    const choice = prefs(), hidden = {...choice.hidden};
    $('course-picker-list').querySelectorAll('input').forEach(input => { hidden[input.value] = !input.checked; });
    savePrefs({...choice, hidden});
    refresh();
  });

  /* ---------- Publishing (admin only; the database enforces this too) ---------- */
  const publishStatus = text => { $('publish-status').textContent = text; };

  function renderPublished() {
    $('publish-existing').replaceChildren(...rows.map(row => {
      const item = node('li', undefined, 'publish-existing-item');
      item.append(node('span', row.course + ' · ' + row.title + (row.withdrawn ? ' (מוסתרת)' : '')),
        button(row.withdrawn ? 'החזרה' : 'הסתרה', async event => {
          event.target.disabled = true;
          try {
            const changed = check(await client.from('studybrain_assignments').update({withdrawn: !row.withdrawn}).eq('id', row.id).select('id'));
            if (!changed.length) throw Error();
            publishStatus(row.withdrawn ? 'המטלה הוחזרה לרשימה.' : 'המטלה הוסתרה. מי שכבר התחיל אותה שומר על ההתקדמות.');
            await refresh(true);
          } catch (_) { publishStatus('השינוי לא נשמר. נסה שוב.'); event.target.disabled = false; }
        }));
      return item;
    }));
  }

  function previewItem(entry, tasks) {
    const {row, change} = entry, box = node('fieldset', undefined, 'publish-item');
    const label = node('label', undefined, 'publish-item-head');
    const include = document.createElement('input');
    include.type = 'checkbox'; include.checked = change !== 'same'; include.dataset.publish = row.id;
    label.append(include, node('strong', row.course + ' · ' + row.title),
      node('span', {new: 'חדשה', changed: 'השתנתה', same: 'ללא שינוי'}[change], 'chip'));
    box.append(label);
    if (change === 'changed') {
      box.append(node('p', 'לפני: ' + entry.old.title + ' · ' + (entry.old.due_text || 'ללא מועד'), 'card-sub'));
    }
    box.append(node('p', 'להגשה: ' + (row.due_text || 'ללא מועד'), 'card-sub'));
    const instructions = document.createElement('textarea');
    instructions.rows = 2; instructions.maxLength = 2000; instructions.value = row.instructions;
    const exercises = document.createElement('textarea');
    exercises.rows = 3;
    const mine = shared.matchTask(tasks, row).task;
    exercises.value = (row.exercises.length ? row.exercises : mine?.subtasks || []).map(item => item.label).join('\n');
    const picker = document.createElement('input');
    picker.type = 'file'; picker.accept = '.pdf,application/pdf';
    const scanStatus = node('p', '', 'card-sub');
    scanStatus.setAttribute('role', 'status');
    picker.addEventListener('change', async () => {
      if (!picker.files[0]) return;
      scanStatus.textContent = 'סורק…';
      try {
        const scanner = (await import(new URL('./pdf-scanner.js', import.meta.url).href)).default;
        const found = await scanner.scanBlob(picker.files[0], instructions.value);
        if (found.length) exercises.value = found.join('\n');
        scanStatus.textContent = found.length ? 'נמצאו ' + found.length + ' תרגילים. בדוק לפני הפרסום.' : 'לא זוהו תרגילים. אפשר להקליד אותם.';
      } catch (_) { scanStatus.textContent = 'לא ניתן לסרוק את הקובץ.'; }
    });
    box.append(field('הנחיות שכולם יראו', instructions), field('תרגילים, אחד בכל שורה', exercises),
      field('זיהוי תרגילים מ־PDF (הקובץ לא מתפרסם)', picker), scanStatus);
    entry.read = () => include.checked && {...row, instructions: instructions.value.trim(),
      exercises: shared.exercisesFrom(exercises.value.split('\n'))};
    return box;
  }

  $('publish-file').addEventListener('change', async event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    draft = null;
    $('publish-preview').hidden = true;
    try {
      await load(currentUser());
      const scan = shared.fromScan(JSON.parse(await file.text()), rows);
      const tasks = window.StudyBrainTasks.snapshot();
      const toComplete = scan.submitted.map(row => shared.matchTask(tasks, row).task).filter(task => task && !task.completed);
      draft = {items: scan.items, complete: toComplete.map(task => task.id)};
      $('publish-items').replaceChildren(...scan.items.map(entry => previewItem(entry, tasks)));
      $('publish-private').textContent = toComplete.length
        ? 'יסומנו כהושלמו אצלך בלבד: ' + toComplete.map(task => task.title).join(', ') : 'אין הגשות חדשות לסימון אצלך.';
      $('publish-skipped').textContent = scan.skipped.length
        ? 'לא יפורסמו כי אין להן PDF מאומת: ' + scan.skipped.map(row => row.title).join(', ') : '';
      $('publish-preview').hidden = false;
      publishStatus('בדוק את הרשימה לפני הפרסום.');
    } catch (error) { publishStatus('לא ניתן לקרוא את הסריקה. ' + (error.message || '')); }
  });

  $('publish-confirm').addEventListener('click', async event => {
    if (!draft) return;
    const current = draft, selected = current.items.map(entry => entry.read()).filter(Boolean);
    event.target.disabled = true;
    publishStatus('מפרסם…');
    try {
      if (selected.length) {
        const saved = check(await client.from('studybrain_assignments').upsert(selected).select('id'));
        if (saved.length !== selected.length) throw Error('לא כל המטלות נשמרו.');
      }
      const completed = window.StudyBrainTasks.completeShared(current.complete);
      draft = null;
      $('publish-preview').hidden = true;
      publishStatus('פורסמו ' + selected.length + ' מטלות. סומנו אצלך כהושלמו: ' + completed + '.');
      await refresh(true);
    } catch (error) { publishStatus('הפרסום נכשל. שום מטלה לא השתנתה. ' + (error.message || '')); }
    finally { event.target.disabled = false; }
  });

  return {refresh, reset() { rows = null; admin = null; loadedAt = 0; draft = null; }};
}
