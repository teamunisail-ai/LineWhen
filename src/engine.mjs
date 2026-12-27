// Pure, local matching. Project snapshots are ordered from oldest to newest.
const basename=p=>p.replace(/\\/g,'/').split('/').pop();
const clean=s=>s.trim();
const normpath=p=>p.replace(/\\/g,'/').replace(/^file:\/\//,'').replace(/[?#].*$/,'');
const recognized=p=>/\.(?:py|mjs|cjs|js|jsx|ts|tsx|mts|cts)$/i.test(p);
const external=p=>/(^|\/)(?:node_modules|site-packages|dist-packages|\.venv|__pycache__|\.git)(\/|$)/i.test(p);
function parseTrace(text){
  if(typeof text!=='string'||text.length>300000)throw Error('Paste a trace under 300,000 characters.');
  const lines=text.replace(/\x1b\[[0-9;]*m/g,'').split(/\r?\n/);
  const found=[];
  let chain=0,nodeLocation=null;
  for(let i=0;i<lines.length;i++){
    const line=lines[i].trim();
    if(line.length>4096)continue;
    if(line.startsWith('Traceback ')||line.startsWith('Caused by:'))chain++;
    const origin=line.match(/^(.+\.(?:js|ts|tsx|jsx|mjs|cjs|mts|cts)):(\d+)$/i);
    if(origin&&/^\s*\^/.test(lines[i+2]||'')&&lines[i+1]?.trim()){
      nodeLocation={path:normpath(origin[1]),line:+origin[2],text:lines[i+1].trim()};
      continue;
    }
    const py=line.match(/^File ["'](.+?)["'], line (\d+)(?:, in (.+))?$/);
    let path,num,fn='',source='',kind;
    if(py){
      [,path,num,fn='']=py;
      const next=lines[i+1]||'';
      if(/^\s+\S/.test(next)&&!/^File ["']/.test(next.trim())&&!/^[~^]+$/.test(next.trim()))source=next.trim().slice(0,4000);
      kind='py';
    }else{
      if(!/^at\s/.test(line)&&!line.includes('@'))continue;
      const plain=line.replace(/^at\s+(?:async\s+)?/,'');
      const js=plain.match(/^(?:(.*?)\s+\(|([^@]*)@)?(.+?):(\d+):(\d+)\)?$/);
      if(!js)continue;
      fn=(js[1]||js[2]||'').replace(/\s+\[as .*\]$/,'').split('.').pop();
      if(!/^[\w$]+$/.test(fn))fn='';
      path=js[3];num=js[4];kind='js';
    }
    path=normpath(path);
    if(!recognized(path)||external(path)||!(+num>=1&&+num<10000000))continue;
    if(kind==='js'&&nodeLocation&&nodeLocation.line===+num&&nodeLocation.path===path){
      source=nodeLocation.text;nodeLocation=null;
    }
    found.push({path,line:+num,fn,source,kind,chain});
    if(found.length>80)throw Error('Use at most 80 application frames.');
  }
  if(!found.length)throw Error('No Python or JavaScript frames found. Paste the lines containing file paths and line numbers.');
  for(let i=0;i<found.length;i++){
    const f=found[i],callee=found[i+(f.kind==='py'?1:-1)];
    f.calls=callee&&callee.chain===f.chain&&callee.kind===f.kind?callee.fn:'';
  }
  const unique=new Map();
  for(const f of found)unique.set(JSON.stringify(f),f);
  return [...unique.values()];
}
function linesOf(project,key,cache){
  if(!cache.has(key)){
    const src=project.sources[key];
    const lines=src.replace(/\r\n?/g,'\n').split('\n');
    if(lines[lines.length-1]==='')lines.pop();
    cache.set(key,lines);
  }
  return cache.get(key);
}
function pathScore(a,b){
  const x=normpath(a).split('/').reverse(),y=normpath(b).split('/').reverse();
  let i=0;while(i<x.length&&i<y.length&&x[i]===y[i])i++;
  return i;
}
function locate(version,frame){
  let best=0,files=[];
  for(const file of version.files){
    if(basename(file[0])!==basename(frame.path))continue;
    const score=pathScore(file[0],frame.path);
    if(score>best){best=score;files=[file];}else if(score===best)files.push(file);
  }
  return files;
}
function scopeAt(lines,at,py){
  const indent=s=>(s.match(/^[ \t]*/)[0]).replace(/\t/g,'        ').length;
  if(py){
    let level=indent(lines[at]);
    for(let i=at;i>=Math.max(0,at-500);i--){
      const s=lines[i];
      if(!s.trim()||s.trim().startsWith('#'))continue;
      const d=indent(s);
      if(i!==at&&d>=level)continue;
      const m=s.match(/^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/);
      if(m)return m[1];
      if(!d)return '<module>';
      level=d;
    }
    return '';
  }
  // Conservative, line-based scope hints. Skip closed sibling functions.
  let nesting=0;
  for(let i=at;i>=Math.max(0,at-300);i--){
    const s=lines[i].replace(/\/\/.*$/,'').replace(/(["'`])(?:\\.|(?!\1).)*\1/g,'""');
    if(i!==at)nesting+=(s.match(/}/g)||[]).length-(s.match(/{/g)||[]).length;
    const m=s.match(/(?:function\s*\*?\s+|(?:const|let|var)\s+)([\w$]+)\s*(?:\(|=\s*(?:async\s*)?(?:function\b|(?:\([^)]*\)|[\w$]+)\s*=>))/)||
      s.match(/^\s*(?:async\s+)?([\w$]+)\s*\([^)]*\)\s*\{/);
    if(m&&!/^(?:if|for|while|catch|switch|with)$/.test(m[1])&&(i===at||nesting<0))return m[1];
  }
  return '';
}
function evidence(frame,version,project,cache){
  const files=locate(version,frame);
  const make=(state,points,why,extra={})=>({state,points,why,...extra});
  if(!files.length)return make('absent',-5,'File missing in this snapshot');
  if(files.length>1)return make('unclear',0,'Multiple paths share the same suffix');
  const [path,key]=files[0],lines=linesOf(project,key,cache),at=frame.line-1;
  if(at>=lines.length)return make('miss',-4,'Reported line is past the end of the file',{key,path});
  const line=lines[at],details={line,path,key};
  if(!line.trim())return make('miss',-4,'Blank line at this location',details);
  const scope=scopeAt(lines,at,frame.kind==='py');
  const inScope=scope&&scope===frame.fn;
  if(frame.source&&clean(frame.source)!==clean(line))return make('miss',-4,'Reported source text differs',details);
  if(scope&&frame.fn&&scope!==frame.fn && !frame.fn.startsWith('<')){
    if(frame.source)return make('unclear',0,'Text matches but enclosing name differs',details);
    return make('miss',-3,'Found '+scope+' instead of '+frame.fn,details);
  }
  if(frame.source)return make('exact',6,'Reported source text matches',details);
  const id=frame.calls;
  if(id&&/^[\w$]+$/.test(id)){
    const calls=new RegExp('(?:^|[^\\w$])'+id.replace(/\$/g,'\\$')+'\\s*\\(');
    if(calls.test(line)&&!/^\s*(?:async\s+)?(?:def|function)\s/.test(line))return make('call',4,'Calls '+id+' on this line',details);
  }
  if(inScope&&frame.fn!=='<module>')return make('scope',2,'Inside '+frame.fn+' · name only',details);
  return make('weak',0,'Only the file and line exist',details);
}
function remap(project,frame,ev,cache){
  if(!ev.line||!ev.line.trim()||ev.points<=0)return null;
  const head=project.versions[project.versions.length-1];
  const matches=locate(head,{path:ev.path});
  if(matches.length!==1)return {note:matches.length?'Several paths in latest snapshot':'File unavailable in latest snapshot'};
  const [path,key]=matches[0],lines=linesOf(project,key,cache);
  if(key===ev.key)return {path,line:frame.line,key,note:'Same file contents'};
  const hits=[];
  for(let i=0;i<lines.length;i++)if(clean(lines[i])===clean(ev.line))hits.push(i);
  if(!hits.length)return {path,note:'Text changed or removed'};
  if(hits.length>1){
    const same=hits.filter(i=>frame.fn&&scopeAt(lines,i,frame.kind==='py')===frame.fn);
    if(same.length!==1)return {path,note:'Repeated text · no unique location'};
    return {path,key,line:same[0]+1,note:'Same text and function'};
  }
  return {path,key,line:hits[0]+1,note:'Unique text match'};
}
function nextClue(project,leaders,frames,cache){
  if(leaders.length<2)return null;
  let best=null;
  for(let i=0;i<frames.length;i++){
    const refs=leaders.map(v=>v.signals[i]);
    if(refs.some(r=>!r.key||r.path!==refs[0].path)||new Set(refs.map(r=>r.key)).size<2)continue;
    const contents=refs.map(r=>linesOf(project,r.key,cache));
    const start=frames[i].line-1;
    for(let delta=0;delta<=120;delta++)for(const at of delta?[start-delta,start+delta]:[start]){
      if(at<0)continue;
      const values=contents.map(lines=>lines[at]);
      if(values.some(s=>!s||!s.trim()||s.length>220))continue;
      const groups=new Map();
      values.forEach((value,j)=>{
        if(!groups.has(value))groups.set(value,[]);
        groups.get(value).push(leaders[j].index);
      });
      if(groups.size<2||groups.size>12)continue;
      const worst=Math.max(...[...groups.values()].map(ids=>ids.length));
      if(!best||worst<best.worst||worst===best.worst&&delta<best.delta)
        best={path:refs[0].path,line:at+1,delta,worst,options:[...groups].map(([value,indices])=>({value,indices}))};
    }
  }
  return best;
}
function inspectProject(project,trace=project.trace,choices=[]){
  const all=parseTrace(trace);
  const names=new Set(project.versions.flatMap(v=>v.files.map(f=>basename(f[0]))));
  const frames=all.filter(f=>names.has(basename(f.path)));
  const ignored=all.filter(f=>!names.has(basename(f.path)));
  if(!frames.length)throw Error('No file names from this trace occur in the selected snapshots. Check the repository, branch and source paths.');
  const cache=new Map(),seen=new Map();
  const scores=project.versions.map((v,index)=>{
    const signals=frames.map((f,i)=>{
      const paths=locate(v,f);
      const key=i+':'+JSON.stringify(paths);
      if(!seen.has(key))seen.set(key,evidence(f,v,project,cache));
      return seen.get(key);
    });
    const total=signals.reduce((n,e)=>n+e.points,0);
    return {index,id:v.id,signals,total,positive:signals.filter(e=>e.points>0).length,
      conflicts:signals.filter(e=>e.points<0).length};
  });
  const ranked=[...scores].sort((a,b)=>Number(b.positive===frames.length)-Number(a.positive===frames.length)||b.total-a.total||b.positive-a.positive||b.index-a.index);
  const first=ranked[0];
  const tied=ranked.filter(r=>r.total===first.total&&r.positive===first.positive);
  const leaders=first.positive?tied.filter(r=>choices.every(ids=>ids.includes(r.index))):[];
  const primary=leaders[0]||first;
  const fullySupported=scores.some(r=>r.positive===frames.length);
  const state=!leaders.length?'inconclusive':!fullySupported||primary.positive<frames.length?'partial':
    primary.signals.every(s=>s.state==='scope')?'name-only':ignored.length?'limited':leaders.length>1?'tied':'best';
  return {state,frames,ignored,scores,leaders,tied,primary,fullySupported,cache,
    clue:nextClue(project,leaders,frames,cache)};
}
function incidentReport(project,result){
  const {leaders,frames,ignored,primary,state,cache}=result;
  const out=['LineWhen · '+project.name,'Evidence: '+state,'Snapshots searched: '+project.versions.length,
    'Leading candidates: '+(leaders.map(r=>r.id).join(', ')||'none'),
    'Unmatched file names: '+ignored.length,''];
  if(result.clue)out.push('Follow-up: Can you confirm the contents of '+result.clue.path+' at line '+result.clue.line+' in the deployed copy? Redact sensitive data.','');
  if(leaders.length)frames.forEach((f,i)=>{
    const ev=primary.signals[i],latest=remap(project,f,ev,cache);
    out.push(basename(f.path)+':'+f.line+' · '+ev.why+(latest?' → '+(latest.line?latest.path+':'+latest.line:latest.note):''));
  });
  out.push('','Only scanned snapshots were compared. Evidence can narrow a search, not prove which build ran.');
  return out.join('\n');
}
export {basename,recognized,external,parseTrace,inspectProject,incidentReport,remap,linesOf};
