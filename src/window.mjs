const $=id=>document.getElementById(id);
const h=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const projects=JSON.parse($('payload').textContent);
const short=id=>id.length>16&&/^[a-f0-9]+$/.test(id)?id.slice(0,7):id;
let project,result,trace,selected,focus,choices=[],draft=[],busy=false;
function alertMsg(s){$('alert').textContent=s;$('alert').hidden=!s;}
function on(id,action,event='onclick'){
  $(id)[event]=async()=>{alertMsg('');try{await action();}catch(e){alertMsg(e.message);}};
}
function each(attr,action){
  document.querySelectorAll('[data-'+attr+']').forEach(el=>el.onclick=()=>action(+el.getAttribute('data-'+attr)));
}
function selectProject(n){
  const p=projects[n],r=inspectProject(p);
  project=p;trace=p.trace;choices=[];result=r;
  $('switch').innerHTML=projects.map((p,i)=>`<option value="${i}">${h(p.name)}</option>`).join('');
  $('switch').value=String(n);
  $('mode').textContent=p.sample?'Example':p.manual?'Folders':'Git history';
  $('trace').value=trace;
  $('tracePanel').hidden=true;$('traceBtn').textContent='View trace';
  $('setup').hidden=true;
  firstView();
}
function firstView(){
  selected=result.primary.index;
  focus=result.frames[0].kind==='py'?result.frames.length-1:0;
  draw();
  const tick=document.querySelector('.tick.selected');
  if(tick)$('rail').scrollLeft=Math.max(0,tick.offsetLeft-$('rail').offsetLeft-$('rail').clientWidth/2+40);
}
function sourceBox(title,key,line){
  const lines=linesOf(project,key,result.cache);
  const start=Math.max(0,line-4);
  return `<div class="source"><div class="cap">${h(title)}</div><pre>${lines.slice(start,line+3).map((s,i)=>
    `<span class="codeRow ${i+start+1===line?'on':''}"><em>${i+start+1}</em><span>${h(s||' ')}</span></span>`).join('')}</pre></div>`;
}
function draw(){
  const old=$('rail')?.scrollLeft||0;
  const {leaders,scores,frames,primary,state,clue,ignored,tied}=result;
  const n=leaders.length,v=project.versions[selected],ev=scores[selected],tip=project.versions[project.versions.length-1];
  const crash=trace.match(/(?:^|\n)\s*([A-Za-z_][\w.]{0,60}(?:Error|Exception))\s*:/);
  const type=(frames[0].kind==='py'?'Python':'JS / TS')+(crash?' · '+crash[1]:'');
  const titles={tied:n+' versions fit this trace',best:'One leading version',partial:'Only a partial match',inconclusive:'Too little evidence',limited:'Some files are missing','name-only':'Only function names match'};
  const status=state==='tied'?'Tie · more detail needed':state==='best'?'Leading candidate':'Check the evidence';
  const descriptor=state==='inconclusive'?'No frame has a reliable match. Try a fuller trace.':
    `Matched ${primary.positive} of ${frames.length} project frames across ${scores.length} snapshots.`+(n>1?' '+n+' candidates are tied.':'');
  const rail=scores.map((s,i)=>{
    const ver=project.versions[i],active=leaders.some(x=>x.index===i);
    return `<button class="tick ${active?'winner':''} ${selected===i?'selected':''}" data-snap="${i}" aria-pressed="${i===selected}" title="${h(ver.subject)}">
      <span>${ver.when?h(ver.when.slice(5)):'#'+(i+1)}</span><b>${h(short(ver.id))}</b><span>${s.positive}/${frames.length} fit</span>
      <div class="levels">${s.signals.map(m=>`<i class="${m.points>0?'good':m.points<0?'bad':''}"></i>`).join('')}</div></button>`;
  }).join('');
  const evRows=frames.map((f,i)=>{
    const m=ev.signals[i],cls=m.points<0?'fail':m.points===0?'grey':'';
    return `<button class="frame ${i===focus?'active':''}" data-frame="${i}" aria-pressed="${i===focus}">
      <span class="row"><b>${h(basename(f.path))}:${f.line} ${f.fn?'· '+h(f.fn):''}</b><span class="flag ${cls}">${m.state}</span></span>
      ${m.line!==undefined?`<span class="line">${h(m.line.trim()||'(blank)')}</span>`:''}
      <small>${h(m.why)}${m.points<0&&f.source?' · Trace said '+h(f.source):''}</small></button>`;
  }).join('');
  const frame=frames[focus],hit=ev.signals[focus];
  const latest=remap(project,frame,hit,result.cache);
  let panel='';
  if(clue){
    panel=`<div class="eyebrow">Resolve the tie</div><h2>Check one more line</h2>
      <p>In the copy that crashed, what appears at <b>${h(clue.path)}:${clue.line}</b>?</p>
      ${clue.options.map((option,i)=>`<button class="wide" data-clue="${i}"><code>${h(option.value)}</code><span>→</span></button>`).join('')}
      <p>${project.sample&&trace===project.trace&&clue.options.some(o=>o.value==='WIDTH = 640')?'Demo clue from the original run: <b>WIDTH = 640</b>.':'Only select a line you can confirm. Otherwise keep the tie.'}</p>`;
  }else if(n){
    panel=`<div class="eyebrow">${n===1?'Leading snapshot':'Unresolved tie'}</div><h2>${n===1?h(short(primary.id)):n+' versions remain'}</h2>
      <p>${n===1?h(project.versions[primary.index].subject):'No useful nearby line separates these versions. Look for a build date, release tag or another frame.'}</p>
      ${n===1&&project.versions[primary.index].when?`<small>${h(project.versions[primary.index].when)}</small>`:''}
      <p>${choices.length?'Narrowed using '+choices.length+' confirmed source line(s). ':''}The evidence cannot prove which build ran.</p>`;
  }else panel='<h2>Need more context</h2><p>Include the function names, calls or printed Python source from the original traceback.</p>';
  const warning=state==='partial'?'<div class="notice">No scanned revision supports all mapped frames. Check for a different branch, build transforms or mixed logs.</div>':'';
  const latestSummary=latest?.line?`Reported line ${frame.line} → latest line ${latest.line}`:latest?.note||'No reliable line mapping';
  const selectedHead=`<section class="box"><div class="between"><h2>${h(latestSummary)}</h2><small>${h(basename(frame.path))} · text comparison</small></div>
    <div class="dual">${hit.key&&hit.line!==undefined?sourceBox(short(v.id)+' · '+hit.path,hit.key,frame.line):'<p>The selected location is unavailable.</p>'}
    ${latest?.line?sourceBox('Latest · '+latest.path,latest.key,latest.line):'<p>Check a supported frame or inspect changes manually. Edited lines are never guessed.</p>'}</div></section>`;
  $('view').innerHTML=`<div class="titleRow"><div><div class="eyebrow traceType">${h(type)}</div><h1>${titles[state]}</h1><p>${descriptor}</p></div><span class="tag ${state==='best'?'':'warn'}">${status}</span></div>
    ${warning}${ignored.length?`<div class="notice">Not in the loaded snapshots: ${ignored.map(f=>h(basename(f.path))).join(', ')}. Those frames were excluded.</div>`:''}
    <section class="box"><div class="between"><h2>Snapshot history</h2><span class="legend">Oldest → Latest &nbsp; · &nbsp; ${scores.length} snapshots</span></div>
    <div class="rail" id="rail">${rail}</div>
    <div class="between details"><div><b>${h(short(v.id))}</b> &nbsp; ${h(v.subject)}</div><div>${ev.total} points · ${ev.conflicts} conflicts</div></div></section>
    <section class="split"><div class="box"><div class="between"><h2>Frame evidence</h2><small>${h(short(v.id))} · select a frame</small></div>${evRows}</div>
    <div class="box clue ${n===1&&state==='best'?'done':''}">${panel}${choices.length?'<button id="undo" class="flat">← Undo last clue</button>':''}</div></section>
    ${selectedHead}`;
  $('rail').scrollLeft=old;
  each('snap',i=>{selected=i;draw();});
  each('frame',i=>{focus=i;draw();});
  each('clue',i=>{choices.push(clue.options[i].indices);result=inspectProject(project,trace,choices);firstView();});
  if(choices.length)on('undo',()=>{choices.pop();result=inspectProject(project,trace,choices);firstView();});
}
on('switch',()=>selectProject(+$('switch').value),'onchange');
on('traceBtn',()=>{
  $('tracePanel').hidden=!$('tracePanel').hidden;
  $('traceBtn').textContent=$('tracePanel').hidden?'View trace':'Hide trace';
});
function analyze(input){
  const r=inspectProject(project,input);result=r;choices=[];trace=input;
  $('trace').value=trace;$('tracePanel').hidden=true;$('traceBtn').textContent='View trace';firstView();
}
on('run',()=>analyze($('trace').value));
on('reset',()=>analyze(project.trace));
on('how',()=>{$('about').hidden=!$('about').hidden;});
on('closeHelp',()=>$('about').hidden=true);
on('mine',()=>{$('setup').hidden=!$('setup').hidden;});
on('closeSetup',()=>$('setup').hidden=true);
on('note',()=>{
  const url=URL.createObjectURL(new Blob([incidentReport(project,result)+(choices.length?'\nManual clues applied: '+choices.length:'')],{type:'text/plain'}));
  const a=document.createElement('a');a.href=url;a.download='linewhen-findings.txt';a.click();setTimeout(()=>URL.revokeObjectURL(url),20000);
});
function refreshFolders(){
  $('versions').textContent=draft.map(d=>d.version.id).join(' → ');
  $('custom').disabled=draft.length<2||busy;
  $('userTrace').disabled=!!draft.length||busy;
  $('clear').disabled=$('add').disabled=busy;
}
on('clear',()=>{draft=[];refreshFolders();});
on('add',()=>{parseTrace($('userTrace').value);$('folder').click();});
on('folder',async()=>{
  const files=[...$('folder').files];$('folder').value='';
  if(!files.length)return;
  if(draft.length>=30)throw Error('Use up to 30 folders.');
  const names=new Set(parseTrace($('userTrace').value).map(f=>basename(f.path)));
  const selectedFiles=files.filter(f=>names.has(f.name)&&!external(f.webkitRelativePath));
  if(!selectedFiles.length)throw Error('This folder contains no matching application file names.');
  if(selectedFiles.some(f=>f.size>2000000)||selectedFiles.reduce((n,f)=>n+f.size,0)+draft.reduce((n,d)=>n+d.size,0)>30000000)
    throw Error('Use under 2 MB per file and 30 MB total.');
  const id=$('version').value.trim()||files[0].webkitRelativePath.split('/')[0]||'Copy '+(draft.length+1);
  if(draft.some(d=>d.version.id===id))throw Error('Give each snapshot a different name.');
  busy=true;refreshFolders();
  try{
    const sources={},version={id,when:'',subject:'Local folder',files:[]};let size=0;
    for(const f of selectedFiles){
      const key='s'+draft.length+'-'+version.files.length;
      const text=await f.text();
      if(text.includes('\0'))throw Error('Select plain text source files.');
      sources[key]=text;size+=f.size;
      version.files.push([f.webkitRelativePath.split('/').slice(1).join('/')||f.name,key]);
    }
    draft.push({version,sources,size});$('version').value='';
  }finally{busy=false;refreshFolders();}
},'onchange');
on('custom',()=>{
  const p={name:'Local comparison '+(projects.length+1),trace:$('userTrace').value,manual:true,
    versions:draft.map(d=>d.version),sources:Object.assign({},...draft.map(d=>d.sources))};
  inspectProject(p);projects.push(p);selectProject(projects.length-1);draft=[];refreshFolders();
});
selectProject(0);
