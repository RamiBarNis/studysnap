/* StudyBrain workspace tabs, local exams and a calendar of actual deadlines. */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var tabs = Array.from(document.querySelectorAll('[data-panel]'));
  var exams = [], editing = null, month = new Date();
  var lastTab = 'home';
  var examReturnEl = null;
  var calendarViewOverride = null;
  var mobileCalendarQuery = window.matchMedia ? window.matchMedia('(max-width: 700px)') : { matches: false };
  month.setDate(1); month.setHours(12,0,0,0);
  function validDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    var d = new Date(value + 'T12:00:00');
    return !isNaN(d) && dateKey(d) === value;
  }
  function dateKey(d) { return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); }
  function tasks() { return window.StudyBrainTasks ? window.StudyBrainTasks.list() : []; }
  function currentCalendarView() {
    if (calendarViewOverride) return calendarViewOverride;
    return mobileCalendarQuery.matches ? 'agenda' : 'grid';
  }
  function show(name) {
    if (!document.getElementById('panel-'+name)) name='home';
    var isTab = tabs.some(function (t) { return t.dataset.panel === name; });
    if (isTab) lastTab = name;
    document.querySelectorAll('.workspace-panel').forEach(function(panel){panel.hidden=panel.id!=='panel-'+name;});
    tabs.forEach(function (t) {
      var selected = t.dataset.panel === name;
      t.setAttribute('aria-selected', String(selected));
      // Keep the tablist reachable via Tab even while viewing subpages (course / pomodoro).
      t.tabIndex = (selected || (!isTab && t.dataset.panel === lastTab)) ? 0 : -1;
    });
    if(name==='calendar') renderCalendar();
    if(name==='exams') renderExams();
    window.scrollTo({top:0,behavior:'instant'});
  }
  document.querySelectorAll('[data-back-home]').forEach(function(button){
    button.addEventListener('click',function(){
      var fromCourse = button.id === 'course-back-btn';
      var fromPomodoro = button.id === 'pomodoro-back-btn';
      show('home');
      if (fromCourse) {
        window.dispatchEvent(new CustomEvent('studybrain-return-course'));
        return;
      }
      if (fromPomodoro && $('open-pomodoro')) {
        $('open-pomodoro').focus();
        return;
      }
      $('tab-home').focus();
    });
  });
  tabs.forEach(function (tab,index) {
    tab.addEventListener('click',function(){show(tab.dataset.panel);});
    tab.addEventListener('keydown',function(e){
      var next=index;
      if(e.key==='ArrowLeft')next=(index+1)%tabs.length;
      else if(e.key==='ArrowRight')next=(index+tabs.length-1)%tabs.length;
      else if(e.key==='Home')next=0;
      else if(e.key==='End')next=tabs.length-1;
      else return;
      e.preventDefault();show(tabs[next].dataset.panel);tabs[next].focus();
    });
  });
  document.querySelectorAll('[data-open-panel]').forEach(function(button){
    button.addEventListener('click',function(){
      var name=button.dataset.openPanel;
      show(name);
      var heading=document.querySelector('#panel-'+name+' h1');
      if(heading){heading.tabIndex=-1;heading.focus({preventScroll:true});}
    });
  });
  window.StudyBrainWorkspace={
    show:show,
    replaceFromCloud:function(next){if(!persist(next))throw Error("לא ניתן לשמור מבחנים במכשיר");renderExams();renderCalendar();},
    examCourses:function(){return exams.map(function(exam){return exam.course;});},
    openExam:openExam
  };
  function node(tag,text,cls) {var el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(cls)el.className=cls;return el;}
  function button(text,action,cls) {var el=node('button',text,cls||'btn btn-ghost btn-sm');el.type='button';el.addEventListener('click',action);return el;}
  function relativeDayLabel(isoDate, today) {
    var diff = Math.round((Date.parse(isoDate) - Date.parse(today)) / 86400000);
    if (diff === 0) return { text: 'היום', tone: 'today' };
    if (diff === 1) return { text: 'מחר', tone: 'soon' };
    if (diff > 1) return { text: 'בעוד ' + diff + ' ימים', tone: 'upcoming' };
    return { text: 'התקיים', tone: 'past' };
  }
  function persist(next) {
    try {window.StudyBrainStorage.setItem('studybrain-exams',JSON.stringify(next));exams=next;}
    catch(_){return false;}
    window.dispatchEvent(new Event('studybrain-exams-changed'));
    return true;
  }
  function openExam(exam) {
    examReturnEl = document.activeElement;
    editing=exam?exam.id:null;
    $('exam-form').reset();$('exam-form-error').textContent='';
    $('exam-dialog-title').textContent=exam?'עריכת מבחן':'הוספת מבחן';
    ['title','course','date','time','location'].forEach(function(key){$('exam-'+key).value=exam?exam[key]||'':'';});
    $('exam-dialog').showModal();$('exam-title').focus();
  }
  function renderExams() {
    var list=$('exam-list');list.replaceChildren();
    if(!exams.length){list.append(node('p','אין עדיין מבחנים. הוסף מבחן כדי שיופיע גם בלוח השנה.','empty-state'));return;}
    var today = dateKey(new Date());
    exams.slice().sort(function(a,b){return (a.date+a.time).localeCompare(b.date+b.time);}).forEach(function(exam){
      var card=node('article',undefined,'exam-card');
      var head=node('div',undefined,'exam-card-head');
      head.append(node('span',exam.course,'eyebrow'));
      var rel=relativeDayLabel(exam.date, today);
      head.append(node('span',rel.text,'exam-countdown exam-countdown-'+rel.tone));
      card.append(head,node('h2',exam.title),node('p',new Date(exam.date+'T12:00:00').toLocaleDateString('he-IL',{day:'numeric',month:'long',year:'numeric'})+(exam.time?' · '+exam.time:'')));
      if(exam.location)card.append(node('p',exam.location,'card-sub'));
      var actions=node('div',undefined,'exam-actions');actions.append(button('עריכה',function(){openExam(exam);}),button('מחיקה',function(){
        if(!confirm('למחוק את המבחן ״'+exam.title+'״?'))return;
        if(!persist(exams.filter(function(e){return e.id!==exam.id;}))){$('exam-status').textContent='לא ניתן לשמור את השינוי.';return;}
        $('exam-status').textContent='המבחן הוסר.';renderExams();renderCalendar();
        var nextBtn = $('exam-list').querySelector('button') || $('add-exam');
        if (nextBtn) nextBtn.focus();
      }));card.append(actions);list.append(card);
    });
  }
  function taskCalendarLabel(task) {
    var match = task.title.match(/^(מטלת|מטלה|תרגיל|בוחן)(?: בית| הגשה)?\s+(\d+)/);
    var label = match ? (match[1] === 'בוחן' ? 'בוחן ' : 'מטלה ') + match[2] : task.title;
    return task.subject && task.subject !== 'General' ? task.subject + ' - ' + label : label;
  }
  function renderCalendarAgenda(items, today) {
    var agenda = $('calendar-agenda');
    if (!agenda) return;
    agenda.replaceChildren();
    var monthPrefix = month.getFullYear() + '-' + String(month.getMonth() + 1).padStart(2, '0');
    var monthItems = items.filter(function (item) {
      return item.date.slice(0, 7) === monthPrefix;
    }).sort(function (a, b) {
      return a.date.localeCompare(b.date)
        || Number(b.kind === 'exam') - Number(a.kind === 'exam')
        || a.title.localeCompare(b.title, 'he');
    });
    if (!monthItems.length) {
      var empty = node('div', undefined, 'empty-state agenda-empty');
      empty.append(node('p', 'אין הגשות או מבחנים בחודש הזה.'));
      var actions = node('div', undefined, 'agenda-empty-actions');
      if (window.StudyBrainTasks && window.StudyBrainTasks.openNew) {
        actions.append(button('מטלה חדשה', function () { window.StudyBrainTasks.openNew(); }, 'btn btn-primary btn-sm'));
      }
      actions.append(button('מבחן חדש', function () { openExam(); }, 'btn btn-ghost btn-sm'));
      empty.append(actions);
      agenda.append(empty);
      return;
    }
    var grouped = new Map();
    monthItems.forEach(function (item) {
      if (!grouped.has(item.date)) grouped.set(item.date, []);
      grouped.get(item.date).push(item);
    });
    grouped.forEach(function (dayItems, date) {
      var section = node('section', undefined, 'agenda-day' + (date === today ? ' is-today' : ''));
      var heading = node('h2', undefined, 'agenda-day-heading');
      var dateLabel = new Date(date + 'T12:00:00').toLocaleDateString('he-IL', {
        weekday: 'long', day: 'numeric', month: 'long'
      });
      heading.append(node('span', dateLabel));
      if (date === today) heading.append(node('span', 'היום', 'agenda-today-badge'));
      section.append(heading);
      var ul = node('ul', undefined, 'agenda-list');
      dayItems.forEach(function (item) {
        var li = node('li');
        var btn = button('', item.open, 'agenda-item ' + item.kind + (item.completed ? ' completed' : ''));
        var top = node('span', undefined, 'agenda-item-top');
        top.append(node('span', item.kind === 'exam' ? 'מבחן' : 'מטלה', 'agenda-kind ' + item.kind));
        if (item.completed) top.append(node('span', 'הושלם', 'agenda-done-badge'));
        if (item.meta) top.append(node('span', item.meta, 'agenda-item-meta'));
        var titleEl = node('strong', item.detail || item.title, 'agenda-item-title');
        btn.append(top, titleEl);
        if (item.subtitle) btn.append(node('span', item.subtitle, 'agenda-item-sub'));
        li.append(btn);
        ul.append(li);
      });
      section.append(ul);
      agenda.append(section);
    });
  }
  function renderCalendar() {
    var grid=$('calendar-grid');grid.replaceChildren();
    var view = currentCalendarView();
    var gridBtn = $('calendar-view-grid'), agendaBtn = $('calendar-view-agenda');
    if (gridBtn && agendaBtn) {
      gridBtn.setAttribute('aria-pressed', String(view === 'grid'));
      agendaBtn.setAttribute('aria-pressed', String(view === 'agenda'));
    }
    var scrollWrap = $('calendar-scroll'), agendaWrap = $('calendar-agenda');
    if (scrollWrap) scrollWrap.hidden = view !== 'grid';
    if (agendaWrap) agendaWrap.hidden = view !== 'agenda';

    $('calendar-title').textContent=month.toLocaleDateString('he-IL',{month:'long',year:'numeric'});
    ['א׳','ב׳','ג׳','ד׳','ה׳','ו׳','ש׳'].forEach(function(day){grid.append(node('div',day,'calendar-weekday'));});
    var items=tasks().filter(function(t){return validDate(t.due);}).map(function(t){
      var subj = t.subject && t.subject !== 'General' ? t.subject : 'כללי';
      return {date:t.due,title:taskCalendarLabel(t),detail:t.title,subtitle:subj,kind:'task',completed:t.completed,open:function(){window.StudyBrainTasks.open(t.id);}};
    });
    exams.forEach(function(e){
      var subParts = [e.course];
      if (e.location) subParts.push(e.location);
      items.push({date:e.date,title:e.title,detail:e.title,subtitle:subParts.join(' · '),meta:e.time || '',kind:'exam',completed:false,open:function(){openExam(e);}});
    });
    var first=new Date(month.getFullYear(),month.getMonth(),1,12);
    var days=new Date(month.getFullYear(),month.getMonth()+1,0).getDate();
    var today=dateKey(new Date());
    for(var i=0;i<first.getDay();i++)grid.append(node('div',undefined,'calendar-blank'));
    for(var day=1;day<=days;day++){
      var date=dateKey(new Date(month.getFullYear(),month.getMonth(),day,12));
      var cell=node('div',undefined,'calendar-day'+(date===today?' is-today':''));
      var dayNumber=node('span',String(day),'day-number');
      if (date === today) dayNumber.setAttribute('aria-current','date');
      cell.append(dayNumber);
      items.filter(function(item){return item.date===date;}).forEach(function(item){
        var el=button(item.title,item.open,'calendar-event '+item.kind+(item.completed?' completed':''));
        el.title=item.detail||item.title;
        el.prepend(node('span',item.kind === 'exam' ? 'מבחן: ' : 'מטלה: ','calendar-event-kind'));
        cell.append(el);
      });
      grid.append(cell);
    }
    renderCalendarAgenda(items, today);
    var undated=tasks().filter(function(t){return !validDate(t.due)&&!t.completed;}).length;
    $('calendar-note').textContent=undated?undated+' מטלות ללא תאריך הגשה מדויק אינן מוצגות בלוח.':'';
  }
  document.addEventListener('DOMContentLoaded',function(){
    try {var saved=JSON.parse(window.StudyBrainStorage.getItem('studybrain-exams')||'[]');if(Array.isArray(saved))exams=saved.filter(function(e){return e&&typeof e.id==='string'&&typeof e.title==='string'&&typeof e.course==='string'&&validDate(e.date);}).map(function(e){return {id:e.id,title:e.title,course:e.course,date:e.date,time:typeof e.time==='string'?e.time:'',location:typeof e.location==='string'?e.location:''};});}
    catch(_){$('exam-status').textContent='לא ניתן לטעון את המבחנים השמורים.';}
    $('add-exam').addEventListener('click',function(){openExam();});
    $('exam-cancel').addEventListener('click',function(){$('exam-dialog').close();});
    $('exam-dialog').addEventListener('close',function(){
      if (examReturnEl && document.contains(examReturnEl) && !examReturnEl.closest('[hidden]')) examReturnEl.focus();
      examReturnEl = null;
    });
    $('exam-form').addEventListener('submit',function(e){
      e.preventDefault();var title=$('exam-title').value.trim(),course=$('exam-course').value.trim(),date=$('exam-date').value;
      if(!title||!course||!validDate(date)){$('exam-form-error').textContent='מלא שם, קורס ותאריך תקין.';return;}
      var exam={id:editing||crypto.randomUUID(),title:title,course:course,date:date,time:$('exam-time').value,location:$('exam-location').value.trim()};
      var next=exams.filter(function(item){return item.id!==exam.id;}).concat(exam);
      if(!persist(next)){$('exam-form-error').textContent='האחסון המקומי אינו זמין. המבחן לא נשמר.';return;}
      $('exam-dialog').close();renderExams();renderCalendar();
    });
    $('calendar-prev').addEventListener('click',function(){month.setMonth(month.getMonth()-1);renderCalendar();});
    $('calendar-next').addEventListener('click',function(){month.setMonth(month.getMonth()+1);renderCalendar();});
    $('calendar-today').addEventListener('click',function(){month=new Date();month.setDate(1);month.setHours(12,0,0,0);renderCalendar();});
    document.querySelectorAll('[data-calendar-view]').forEach(function(btn){
      btn.addEventListener('click',function(){
        calendarViewOverride = btn.dataset.calendarView;
        renderCalendar();
      });
    });
    if (mobileCalendarQuery.addEventListener) {
      mobileCalendarQuery.addEventListener('change', function () {
        if (!calendarViewOverride && !$('panel-calendar').hidden) renderCalendar();
      });
    }
    window.addEventListener('studybrain-tasks-changed',renderCalendar);
    renderExams();renderCalendar();show('home');
    window.dispatchEvent(new Event('studybrain-exams-changed'));
  });
})();
