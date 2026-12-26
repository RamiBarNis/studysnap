/* Keep each signed-in account's offline data in a separate namespace. */
(function () {
  'use strict';
  var owner = '';
  try {owner = localStorage.getItem('studybrain-active-account') || '';} catch (_) {}
  var keys = ['studysnap-tasks','studybrain-focus-v1','studybrain-exams','studybrain-courses','studybrain-shared-prefs'];
  function key(name) {return owner && keys.includes(name) ? 'studybrain-account:'+owner+':'+name : name;}
  window.StudyBrainStorage = {
    owner:owner, keys:keys,
    getItem:function(name){return localStorage.getItem(key(name));},
    setItem:function(name,value){
      localStorage.setItem(key(name),value);
      if(keys.includes(name)) window.dispatchEvent(new Event('studybrain-local-change'));
    },
    removeItem:function(name){localStorage.removeItem(key(name));},
    database:owner ? 'studysnap-library-'+owner : 'studysnap-library'
  };
  // A different tab switched accounts. Reload before any further edits/uploads.
  window.addEventListener('storage',function(event){
    if(event.key==='studybrain-active-account' && (event.newValue || '')!==owner) location.reload();
    if(owner && event.key && event.key.startsWith('studybrain-account:'+owner+':')) {
      window.dispatchEvent(new CustomEvent('studybrain-account-storage', {detail:event.key.split(':').slice(2).join(':')}));
    }
  });
})();
