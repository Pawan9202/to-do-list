// --- Data model ---
const STORAGE_KEY = 'taskflow:v1';
const THEME_KEY = 'taskflow:theme';

let state = {
  tasks: [],
  filter: 'all',
  sort: null,
  search: '',
  undoStack: [],
  redoStack: [],
  notifiedTaskIds: new Set()
};

// Utility helpers
const uid = ()=>Date.now().toString(36)+Math.random().toString(36).slice(2,8);
const $ = q=>document.querySelector(q);
const $$ = q=>Array.from(document.querySelectorAll(q));

/* ---------- LOAD / SAVE ---------- */
function saveState(pushUndo=true){
  const tasksCopy = structuredClone(state.tasks);
  localStorage.setItem(STORAGE_KEY, JSON.stringify({tasks: tasksCopy}));
  if(pushUndo) pushUndoStack(JSON.stringify({tasks: tasksCopy}));
  render();
}
function loadState(){
  const data = localStorage.getItem(STORAGE_KEY);
  if(data){
    try{
      const parsed = JSON.parse(data);
      state.tasks = parsed.tasks || [];
      state.tasks.forEach(t=>{
        t.subtasks = t.subtasks || [];
        t.subtasks = t.subtasks.map(s => ({ id: s.id || uid(), title: s.title || s, done: !!s.done }));
      });
    }catch(e){ state.tasks = [] }
  }
  render();
}

/* ---------- UNDO / REDO ---------- */
function pushUndoStack(snapshot){ state.undoStack.push(snapshot); if(state.undoStack.length>80) state.undoStack.shift(); state.redoStack = []; }
function undo(){ if(!state.undoStack.length) return; const s = state.undoStack.pop(); state.redoStack.push(JSON.stringify({tasks:state.tasks})); const parsed = JSON.parse(s); state.tasks = parsed.tasks||[]; saveState(false); }
function redo(){ if(!state.redoStack.length) return; const s = state.redoStack.pop(); state.undoStack.push(JSON.stringify({tasks:state.tasks})); const parsed = JSON.parse(s); state.tasks = parsed.tasks||[]; saveState(false); }

/* ---------- CRUD ---------- */
function addTask({title, priority='medium', due=null, tags=[], subtasks=[]} = {}){
  if(!title || !title.trim()) return;
  const t = {
    id: uid(),
    title: title.trim(),
    notes: '',
    priority,
    due: due || null,
    tags,
    done: false,
    created: Date.now(),
    subtasks: (subtasks||[]).map(s=> typeof s === 'string' ? { id: uid(), title: s.trim(), done:false } : { id: uid(), title: s.title||s, done:!!s.done }),
    notified: false
  };
  state.tasks.unshift(t);
  saveState(true);
}
function updateTask(id, patch){ state.tasks = state.tasks.map(t=> t.id===id ? {...t, ...patch} : t); saveState(true); }
function deleteTask(id){ state.tasks = state.tasks.filter(t=>t.id!==id); saveState(true); }
function toggleDone(id){ state.tasks = state.tasks.map(t=> t.id===id ? {...t, done: !t.done} : t); saveState(true); }

/* subtasks */
function toggleSubtask(taskId, subId){
  state.tasks = state.tasks.map(t=>{
    if(t.id !== taskId) return t;
    return {...t, subtasks: t.subtasks.map(s => s.id===subId ? {...s, done: !s.done} : s)};
  });
  saveState(true);
}

/* reorder */
function reorderTasks(idOrder){
  const map = Object.fromEntries(state.tasks.map(t=>[t.id,t]));
  state.tasks = idOrder.map(id=>map[id]).filter(Boolean);
  saveState(true);
}

/* clear completed */
function clearCompleted(){
  if(!confirm('Delete all completed tasks?')) return;
  state.tasks = state.tasks.filter(t=>!t.done);
  saveState(true);
}

/* ---------- RENDER ---------- */
function render(){
  renderList(); renderStats(); renderTags(); renderProgress();
}
function renderList(){
  const container = $('#taskList'); container.innerHTML='';
  let tasks = state.tasks.slice();

  // search
  if(state.search){ tasks = tasks.filter(t=> (t.title + (t.notes||'') + (t.tags||[]).join(' ') + (t.subtasks||[]).map(s=>s.title).join(' ')).toLowerCase().includes(state.search.toLowerCase())); }

  // filter
  if(state.filter==='active') tasks = tasks.filter(t=>!t.done);
  if(state.filter==='completed') tasks = tasks.filter(t=>t.done);
  if(state.filter==='today'){
    const today = new Date(); today.setHours(0,0,0,0);
    tasks = tasks.filter(t=> t.due && new Date(t.due).setHours(0,0,0,0) === today.getTime());
  }

  // sort
  if(state.sort==='priority') tasks.sort((a,b)=> priorityVal(b.priority)-priorityVal(a.priority));
  if(state.sort==='due') tasks.sort((a,b)=> (a.due||'9999') > (b.due||'9999') ? 1 : -1);
  if(state.sort==='created') tasks.sort((a,b)=> b.created - a.created);

  tasks.forEach(t=>{
    const el = document.createElement('div'); el.className='task'; el.draggable = true; el.dataset.id = t.id;
    const priClass = t.priority==='high' ? 'priority-high' : t.priority==='medium' ? 'priority-medium' : 'priority-low';

    el.innerHTML = `
      <div class="left">
        <div class="checkbox ${t.done? 'checked':''}" data-action="toggle" title="Mark done">${t.done? '&#10003;':''}</div>
      </div>
      <div class="content">
        <div class="title-row">
          <div class="title ${priClass}" title="Double click to edit" data-id="${t.id}">${escapeHtml(t.title)}</div>
        </div>
        <div class="meta">
          <div class="small">Priority: <strong>${t.priority}</strong></div>
          ${t.due? `<div class="small">Due: ${t.due}</div>`: ''}
          ${(t.tags||[]).map(tag=> `<div class="tag" data-tag="${escapeHtml(tag)}">${escapeHtml(tag)}</div>`).join('')}
          ${t.subtasks && t.subtasks.length ? `<div class="small">${t.subtasks.filter(s=>s.done).length}/${t.subtasks.length} subtasks</div>` : ''}
        </div>
        ${renderSubtasksHtml(t)}
      </div>
      <div class="actions">
        <button class="icon-btn" data-action="edit" title="Edit">✎</button>
        <button class="icon-btn" data-action="delete" title="Delete">🗑</button>
      </div>
    `;

    el.querySelectorAll('[data-action]').forEach(btn=> btn.addEventListener('click', ()=>{
      const act = btn.dataset.action;
      if(act==='toggle') toggleDone(t.id);
      if(act==='edit') openEditor(t.id);
      if(act==='delete') { if(confirm('Delete this task?')) deleteTask(t.id); }
    }));

    const titleEl = el.querySelector('.title');
    titleEl.addEventListener('dblclick', ()=> openEditor(t.id));
    el.querySelectorAll('.tag').forEach(tagNode => tagNode.addEventListener('click', ()=>{
      const tag = tagNode.dataset.tag;
      state.search = tag;
      $('#search').value = tag;
      render();
    }));

    el.querySelectorAll('.subtask-toggle').forEach(btn=>{
      btn.addEventListener('click', ()=>{
        const [taskId, subId] = btn.dataset.subid.split('|');
        toggleSubtask(taskId, subId);
      });
    });

    el.addEventListener('dragstart', e=>{ el.classList.add('dragging'); e.dataTransfer.setData('text/plain', t.id); });
    el.addEventListener('dragend', e=>{ el.classList.remove('dragging'); });

    container.appendChild(el);
  });

  container.querySelectorAll('.task').forEach(node=>{
    node.addEventListener('dragover', e=>{ e.preventDefault(); const dragging = container.querySelector('.dragging');
      const after = getDragAfterElement(container, e.clientY);
      if(!after) container.appendChild(dragging);
      else container.insertBefore(dragging, after);
    });
    node.addEventListener('drop', e=>{
      e.preventDefault(); const order = Array.from(container.querySelectorAll('.task')).map(n=>n.dataset.id);
      reorderTasks(order);
    });
  });
}

function renderSubtasksHtml(task){
  if(!task.subtasks || task.subtasks.length===0) return '';
  const items = task.subtasks.map(s=>`
    <label class="subtask">
      <input type="checkbox" class="subtask-toggle" data-subid="${task.id}|${s.id}" ${s.done? 'checked':''}>
      <span class="${s.done? 'muted':''}">${escapeHtml(s.title)}</span>
    </label>
  `).join('');
  return `<div class="subtasks" aria-hidden>${items}</div>`;
}

function renderStats(){
  const total = state.tasks.length; const done = state.tasks.filter(t=>t.done).length;
  $('#stats').textContent = `${total} tasks • ${done} completed`;
}
function renderTags(){
  const el = $('#tagList'); el.innerHTML='';
  const tags = new Map();
  state.tasks.forEach(t=> (t.tags||[]).forEach(tag=> tags.set(tag, (tags.get(tag)||0)+1)));
  tags.forEach((count, tag) => {
    const b = document.createElement('button'); b.className='chip'; b.textContent = `${tag} (${count})`;
    b.addEventListener('click', ()=>{ state.search = tag; $('#search').value = tag; render(); });
    el.appendChild(b);
  });
}
function renderProgress(){
  const total = state.tasks.length || 1; const done = state.tasks.filter(t=>t.done).length; const p = Math.round(done/total*100);
  $('#progressBar').style.width = p+'%';
}

/* ---------- HELPERS ---------- */
function priorityVal(p){ return p==='high'?3: p==='medium'?2:1 }
function escapeHtml(s){ return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
function getDragAfterElement(container, y){
  const draggableElements = [...container.querySelectorAll('.task:not(.dragging)')];
  return draggableElements.reduce((closest, child)=>{
    const box = child.getBoundingClientRect(); const offset = y - box.top - box.height/2;
    if(offset < 0 && offset > closest.offset) return {offset, element: child}; else return closest;
  }, {offset: Number.NEGATIVE_INFINITY}).element;
}

/* ---------- Editor modal ---------- */
let editingId = null;
function openEditor(id){
  editingId = id;
  const t = state.tasks.find(x=>x.id===id); if(!t) return;
  $('#modal').classList.add('open');
  $('#editTitle').value = t.title;
  $('#editNotes').value = t.notes || '';
  $('#editPriority').value = t.priority || 'medium';
  $('#editDue').value = t.due || '';
  $('#editTags').value = (t.tags || []).join(', ');
  $('#editSubtasks').value = (t.subtasks || []).map(s=>s.title).join(', ');
  $('#modalTitle').textContent = 'Edit Task';
}
function closeEditor(){ editingId = null; $('#modal').classList.remove('open'); }
$('#closeModal').addEventListener('click', closeEditor);
$('#saveModal').addEventListener('click', ()=>{
  const patch = {
    title: $('#editTitle').value,
    notes: $('#editNotes').value,
    priority: $('#editPriority').value,
    due: $('#editDue').value || null,
    tags: $('#editTags').value.split(',').map(s=>s.trim()).filter(Boolean),
    subtasks: $('#editSubtasks').value.split(',').map(s=>({ id: uid(), title: s.trim(), done:false })).filter(s=>s.title)
  };
  updateTask(editingId, patch); closeEditor();
});

/* ---------- UI bindings ---------- */
$('#search').addEventListener('input', e=>{ state.search = e.target.value; render(); });
$$('.chip[data-filter]').forEach(c=> c.addEventListener('click', ()=>{ $$('.chip[data-filter]').forEach(x=>x.classList.remove('active')); c.classList.add('active'); state.filter = c.dataset.filter; render(); }));
$$('.chip[data-sort]').forEach(c=> c.addEventListener('click', ()=>{ $$('.chip[data-sort]').forEach(x=>x.classList.remove('active')); c.classList.add('active'); state.sort = c.dataset.sort; render(); }));
$('#clearFilters').addEventListener('click', ()=>{ state.filter='all'; state.sort=null; $$('.chip').forEach(x=>x.classList.remove('active')); $$('.chip[data-filter][data-filter="all"]').forEach(x=>x.classList.add('active')); render(); });

// add new
$('#addBtn').addEventListener('click', ()=>{ const title = $('#newTitle').value; const pri = $('#newPriority').value; const due = $('#newDue').value || null; const tags = []; const subtasks = $('#newSubtasks').value.split(',').map(s=>s.trim()).filter(Boolean); addTask({title,priority:pri,due,tags,subtasks}); $('#newTitle').value=''; $('#newDue').value=''; $('#newSubtasks').value=''; });
$('#newTitle').addEventListener('keydown', e=>{ if(e.key==='Enter'){ $('#addBtn').click(); } });
$('#newTaskBtn').addEventListener('click', ()=>{ $('#newTitle').focus(); });

// import/export
$('#exportBtn').addEventListener('click', ()=>{
  const dataStr = JSON.stringify({tasks: state.tasks}, null, 2);
  const blob = new Blob([dataStr], {type:'application/json'}); const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href=url; a.download='tasks.json'; a.click(); URL.revokeObjectURL(url);
});
$('#importBtn').addEventListener('click', ()=>{ $('#fileInput').click(); });
$('#fileInput').addEventListener('change', e=>{
  const f = e.target.files[0]; if(!f) return; const reader = new FileReader(); reader.onload = ()=>{
    try{ const parsed = JSON.parse(reader.result); if(Array.isArray(parsed.tasks)) { state.tasks = parsed.tasks; saveState(true); } else alert('Invalid file') }catch(err){ alert('Invalid JSON') }
  }; reader.readAsText(f);
});

// clear completed
$('#clearCompleted').addEventListener('click', clearCompleted);

// theme toggle
function setTheme(theme){
  if(theme === 'light') {
    document.documentElement.style.setProperty('--card','#ffffff');
    document.documentElement.style.setProperty('--muted','#475569');
    document.documentElement.style.setProperty('color','#0b1220');
    localStorage.setItem(THEME_KEY, 'light');
  } else {
    document.documentElement.style.removeProperty('--card');
    document.documentElement.style.removeProperty('--muted');
    document.documentElement.style.removeProperty('color');
    localStorage.setItem(THEME_KEY, 'dark');
  }
}
$('#themeToggle').addEventListener('click', ()=>{
  const t = localStorage.getItem(THEME_KEY) === 'light' ? 'dark' : 'light';
  setTheme(t);
});

// keyboard shortcuts
window.addEventListener('keydown', e=>{
  if((e.ctrlKey||e.metaKey) && e.key==='z'){ e.preventDefault(); undo(); }
  if((e.ctrlKey||e.metaKey) && e.key==='y'){ e.preventDefault(); redo(); }
  if(e.key==='/' && document.activeElement !== $('#search')){ e.preventDefault(); $('#search').focus(); }
});

// reorder helper (when drop on container)
document.getElementById('taskList').addEventListener('drop', e=>{
  const order = Array.from(document.querySelectorAll('#taskList .task')).map(n=>n.dataset.id);
  reorderTasks(order);
});

/* ---------- Notifications (simple reminders) ---------- */
async function requestNotificationPermission(){
  if(!('Notification' in window)) { $('#notifStatus').textContent = 'not supported'; return; }
  const perm = await Notification.requestPermission();
  $('#notifStatus').textContent = perm;
}
function checkForDueTasksAndNotify(){
  const now = Date.now();
  state.tasks.forEach(t=>{
    if(t.done) return;
    if(!t.due) return;
    const dueTime = new Date(t.due).setHours(9,0,0,0);
    const diff = dueTime - now;
    if(diff <= 24*3600*1000 && diff >= -3600*1000 && !t.notified){
      if(Notification.permission === 'granted'){
        new Notification('Task due soon', { body: `${t.title} — due ${t.due}` });
      }
      t.notified = true;
      saveState(false);
    }
  });
}
setInterval(checkForDueTasksAndNotify, 60 * 1000);
$('#notifStatus').textContent = Notification && Notification.permission ? Notification.permission : 'unknown';
if(Notification && Notification.permission === 'default') {
  setTimeout(requestNotificationPermission, 2000);
}

/* ---------- INIT ---------- */
(function init(){
  const t = localStorage.getItem(THEME_KEY) || 'dark';
  setTheme(t);
  loadState();

  document.body.addEventListener('click', e=>{
    if(e.target.matches('.subtask-toggle')) {
      const data = e.target.dataset.subid;
      const [taskId, subId] = data.split('|');
      toggleSubtask(taskId, subId);
    }
  });

  window.addEventListener('storage', ()=> loadState());
})();
