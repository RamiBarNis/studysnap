(function(root){
  'use strict';
  var LAMDA_URL=/^https:\/\/lemida\.biu\.ac\.il\/[^\s"'<>]*$/;
  // Checklist items need stable IDs so marks from two devices merge per exercise.
  // Items saved before IDs existed get the same position-based ID on every device.
  function parseSubtasks(list){
    var used=new Set();
    return (Array.isArray(list)?list.slice(0,100):[]).map(function(s,i){
      var id=s && typeof s.id==='string' && s.id ? s.id.slice(0,120) : 'i'+i, base=id, n=1;
      while(used.has(id)) id=base+'~'+n++;
      used.add(id);
      var item={id:id,label:s && typeof s.label==='string'?s.label.slice(0,500):'',done:!!s && s.done===true};
      if(s && s.shared===true) item.shared=true;
      return item;
    });
  }
  function exerciseId(label){return 'x:'+String(label).trim().slice(0,100);}
  // Hidden courses, the join date and "keep separate" decisions for shared homework.
  function parsePrefs(data){
    var source=data && typeof data==='object' && !Array.isArray(data)?data:{}, out={};
    if(typeof source.joined==='string' && /^\d{4}-\d{2}-\d{2}$/.test(source.joined)) out.joined=source.joined;
    if(source.chosen===true) out.chosen=true;
    ['hidden','separate'].forEach(function(name){
      var value=source[name];
      if(!value || typeof value!=='object' || Array.isArray(value)) return;
      var kept=Object.fromEntries(Object.keys(value).slice(0,500).filter(function(k){return typeof value[k]==='boolean';}).map(function(k){return [k,value[k]];}));
      if(Object.keys(kept).length) out[name]=kept;
    });
    return out;
  }
  function parse(data){
    if(!data || !Array.isArray(data.tasks) || data.tasks.length>2000) throw Error('קובץ גיבוי לא תקין.');
    return data.tasks.map(function(t){
      if(!t || typeof t.id!=='string' || !t.id || typeof t.title!=='string' || !t.title.trim()) throw Error('מטלה ללא שם או מזהה.');
      function str(v,fallback,max){return typeof v==='string'?v.slice(0,max):fallback;}
      var due='No deadline';
      if(typeof t.due==='string' && /^\d{4}-\d{2}-\d{2}$/.test(t.due)){
        var d=new Date(t.due+'T12:00:00Z');
        if(!isNaN(d) && d.toISOString().slice(0,10)===t.due) due=t.due;
      }
      var status=['not_started','in_progress','completed'].includes(t.status)?t.status:undefined;
      var parsed={id:t.id.slice(0,160),title:t.title.slice(0,300),subject:str(t.subject,'כללי',200),due:due,dueDate:due,
        priority:['high','medium','low'].includes(t.priority)?t.priority:'medium',estMinutes:Math.max(5,Math.min(300,Number(t.estMinutes)||30)),
        completed:t.completed===true,archived:t.archived===true,source:str(t.source,'ייבוא גיבוי',1000),description:str(t.description,'',10000),
        subtasks:parseSubtasks(t.subtasks)};
      if(status) parsed.status=status;
      if(typeof t.sharedId==='string' && t.sharedId) parsed.sharedId=t.sharedId.slice(0,160);
      if(typeof t.url==='string' && t.url.length<=500 && LAMDA_URL.test(t.url)) parsed.url=t.url;
      if(typeof t.dueText==='string' && t.dueText) parsed.dueText=t.dueText.slice(0,200);
      if(t.withdrawn===true) parsed.withdrawn=true;
      if(t.noAutoScan===true) parsed.noAutoScan=true;
      return parsed;
    });
  }
  function merge(existing,incoming){
    var ids=new Set(existing.map(t=>t.id)), keys=new Set(existing.map(t=>JSON.stringify([t.title,t.subject,t.due]))),tasks=existing.slice(),added=0;
    incoming.forEach(function(t){var key=JSON.stringify([t.title,t.subject,t.due]);if(ids.has(t.id)||keys.has(key))return;tasks.push(t);ids.add(t.id);keys.add(key);added++;});
    return {tasks:tasks,added:added};
  }
  var api={parse:parse,merge:merge,parsePrefs:parsePrefs,exerciseId:exerciseId};if(typeof module!=='undefined')module.exports=api;else root.StudyBrainBackup=api;
})(typeof window!=='undefined'?window:this);
