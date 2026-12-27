#!/usr/bin/env node
// Generated from src/ by tools/build.mjs. MIT License.
import {execFileSync} from "node:child_process";
import nodePath from "node:path";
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





function scanHistory(folder,trace,{ref='HEAD',limit=60}={}){
  if(!Number.isInteger(limit)||limit<1||limit>300)throw Error('Use --limit 1 through 300.');
  const wanted=new Set(parseTrace(trace).map(f=>basename(f.path)));
  function run(cwd,args,input){
    try{
      return execFileSync('git',args,{cwd,input,timeout:30000,maxBuffer:64*1024*1024,
        env:{...process.env,GIT_OPTIONAL_LOCKS:'0',GIT_NO_LAZY_FETCH:'1',GIT_TERMINAL_PROMPT:'0'},
        stdio:['pipe','pipe','pipe']});
    }catch(err){throw Error('Git '+args[0]+' failed. '+(err.stderr?.toString().trim().slice(0,350)||err.message));}
  }
  const cwd=run(folder,['rev-parse','--show-toplevel']).toString().trimEnd();
  const git=(args,input)=>run(cwd,args,input);
  const head=git(['rev-parse','--verify','--end-of-options',ref+'^{commit}']).toString().trim();
  const chunks=git(['log','--first-parent','--no-show-signature','-n',String(limit),'-z','--format=%H%x00%cs%x00%s',head]).toString().split('\0');
  const versions=[],objects=new Set();
  for(let n=0;n+2<chunks.length;n+=3){
    const [id,when,subject]=chunks.slice(n,n+3);
    if(!/^[a-f0-9]{40,64}$/.test(id))throw Error('Unexpected Git log format.');
    const files=[];
    for(const item of git(['ls-tree','-r','-z',id]).toString().split('\0')){
      const hit=item.match(/^100644 blob ([0-9a-f]+)\t([\s\S]+)$|^100755 blob ([0-9a-f]+)\t([\s\S]+)$/);
      if(!hit)continue;
      const path=hit[2]||hit[4],oid=hit[1]||hit[3];
      if(!wanted.has(basename(path))||external(path))continue;
      files.push([path,oid]);objects.add(oid);
    }
    versions.push({id,when,subject:subject.slice(0,180),files});
  }
  if(!objects.size)throw Error('No matching source names. Try another branch, a longer history or a mapped stack trace.');
  if(objects.size>6000)throw Error('Too many source files. Reduce --limit or choose fewer frames.');
  const ids=[...objects].join('\n')+'\n';
  const sizes=git(['cat-file','--batch-check=%(objectsize)'],ids).toString().trim().split('\n').map(Number);
  if(sizes.some(s=>!Number.isInteger(s)||s>2000000)||sizes.reduce((a,b)=>a+b,0)>30000000)
    throw Error('Source limit reached (2 MB per file, 30 MB total). Reduce --limit or use fewer frames.');
  const blobs=git(['cat-file','--batch'],ids);
  const sources={};let offset=0;
  for(const oid of objects){
    const newline=blobs.indexOf(10,offset);
    const [actual,type,size]=blobs.subarray(offset,newline).toString().split(' ');
    if(actual!==oid||type!=='blob'||!Number.isInteger(+size))throw Error('Unexpected Git object.');
    offset=newline+1;
    const content=blobs.subarray(offset,offset+Number(size));
    if(content.includes(0))throw Error('A matching file appears to be binary. Use plain UTF-8 source files.');
    sources[oid]=content.toString('utf8');offset+=Number(size)+1;
  }
  return {name:nodePath.basename(cwd),trace,versions:versions.reverse(),sources,ref};
}


const shell="<!doctype html>\n<html lang=\"en\"><head>\n<meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\n<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; img-src data:\">\n<title>LineWhen · Trace a crash through Git history</title>\n<style>*{box-sizing:border-box}\n:root{--bg:#f6f5f0;--ink:#212620;--sub:#626760;--line:#dedfd6;--orange:#ff673c;--forest:#185d49;--mint:#c3ecd7;--mono:\"SFMono-Regular\",Consolas,\"Liberation Mono\",monospace}\nbody{font:15px/1.5 -apple-system,BlinkMacSystemFont,\"Segoe UI\",Arial,sans-serif;margin:0;background:var(--bg);color:var(--ink)}\n[hidden]{display:none!important}\n.wrap{width:min(1120px,92%);margin:auto}\nheader{background:#1e231f;color:white}\nnav,.brand,.navR,.toolbar,.between,footer,.buttons,.row,.titleRow{display:flex;align-items:center}\n.toolbar,nav,.between,footer,.titleRow{justify-content:space-between;flex-wrap:wrap}\nnav{min-height:74px;padding:12px 0}\n.brand{font-weight:750;font-size:23px;letter-spacing:-1.1px}\n.brand svg{margin-right:10px}\n.navR>*+*,.buttons>*+*{margin-left:9px}\n.local{font:12px var(--mono);color:#b3e8bb;margin-right:13px}\nbutton,input,textarea,select{background:white;border:1px solid #cfd1c8;border-radius:8px;padding:10px 14px;color:inherit;max-width:100%;font-family:inherit;font-size:14px;font-weight:590;line-height:1.35}\nbutton,select,summary{cursor:pointer}\nbutton{transition:background .15s,color .15s}\nbutton:disabled{opacity:.45;cursor:default}\nbutton:hover:not(:disabled){background:#f0f0e9;border-color:#929b90}\nbutton:focus-visible,summary:focus-visible,input:focus-visible,textarea:focus-visible,select:focus-visible{outline:3px solid #ff9f6a;outline-offset:2px}\nheader button,button.primary{background:#252d26;border-color:#465048;color:white}\nheader button:hover:not(:disabled),button.primary:hover:not(:disabled){background:#414d42}\nbutton.orange{background:var(--orange);border-color:var(--orange);color:#211d18}\nbutton.orange:hover:not(:disabled){background:#ff936a}\n.toolbar{padding:26px 0 19px}\n.toolbar select{background:transparent;border:none;font:600 14px var(--mono);padding:7px}\n.marker,.eyebrow{font:650 11px/1.5 var(--mono);text-transform:uppercase;letter-spacing:1.3px}\n.marker{border-radius:5px;padding:6px 8px;background:#e6e6dc;color:#595e55}\nh1,h2,h3,p,pre{margin:0}\nh1{font-size:clamp(32px,4vw,49px);line-height:1.12;letter-spacing:-2px;font-weight:680}\nh2{font-size:20px;letter-spacing:-.6px;line-height:1.3}\nh3{font-size:15px;margin-top:14px}\np,li{color:var(--sub);line-height:1.6;margin:6px 0}\nsmall{font-size:13px;color:var(--sub)}\n.titleRow{margin:6px 0 22px}\n.titleRow p{margin:9px 0 0;font-size:16px}\n.tag{display:inline-block;background:#e3f3e7;color:var(--forest);border-radius:22px;padding:7px 12px;font:600 12px var(--mono);white-space:nowrap}\n.warn{background:#fff0de;color:#8a4816}\n.box{border:1px solid var(--line);background:#fff;border-radius:16px;padding:22px 24px;min-width:0;box-shadow:0 2px 2px #252a1904}\n.inset{margin-top:18px}\n.dual{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:24px}\n.split{display:grid;grid-template-columns:minmax(0,1.72fr) minmax(295px,1fr);gap:18px;align-items:start}\n.box+.box,section+.split,.split+.box,.gap{margin-top:18px}\n.split>.box{margin-top:0}\n.legend{color:var(--sub);font:12px var(--mono)}\n.rail{display:flex;overflow:auto;padding:5px;margin:16px -5px 10px}\n.tick{flex:1;min-width:82px;max-width:230px;display:flex;flex-direction:column;align-items:flex-start;border-radius:10px;background:#f6f6f1;border:1px solid #f1f2eb;text-align:left;padding:12px 9px;color:#686d63;position:relative}\n.tick+.tick{margin-left:6px}\n.tick.winner{background:#dff2e7;border-color:#bcdfce;color:var(--forest)}\n.tick.selected,.tick.selected:hover:not(:disabled){background:#193e34;color:#fff;border-color:#193e34}\n.tick.selected:after{position:absolute;top:9px;right:9px;content:'';width:7px;height:7px;background:#ff865c;border-radius:10px}\n.tick b{font:620 13px var(--mono);margin:8px 0 5px}\n.tick span{font:11px var(--mono)}\n.tick .levels{display:flex;width:100%;margin-top:12px}\n.levels i{flex:1;height:5px;background:#dedfd8;border-radius:5px}\n.levels i+i{margin-left:2px}\n.levels .good{background:#3ba37c}\n.levels .bad{background:#e0ab90}\n.selected .levels .good{background:#a9f3c6}\n.details{font-size:13px;line-height:1.5;color:var(--sub);margin:14px 0 0}\n.details b{color:var(--ink)}\n.code,.hash,textarea,pre,code{font-family:var(--mono)}\n.hash{font-size:13px}\n.code,pre,.incident,button,.description,code,.details,h2,small,p{overflow-wrap:anywhere}\n.hash{color:var(--forest)}\n.alert,.notice,#alert{padding:12px 14px;background:#fff0de;border-radius:9px;font-size:14px;margin:10px 0;color:#7b4514}\n#alert{position:sticky;top:8px;z-index:3;box-shadow:0 2px 6px #22190012}\n.clue{background:#fce9da;border-color:#efcfb8}\n.clue .eyebrow{color:#924624;margin-bottom:9px}\n.clue p{font-size:14px;margin:9px 0 15px;color:#6f5344}\n.clue.done{background:#e3f3e9;border-color:#cde7d5}\n.clue.done .eyebrow,.clue.done p{color:#245f4b}\n.wide{display:flex;justify-content:space-between;text-align:left;align-items:center;width:100%;margin-top:9px}\n.wide code{white-space:pre-wrap;font-size:13px}\n.wide span{margin-left:9px;color:#ad4212}\n.flat{padding:6px 0;border:none;background:transparent;font-size:13px;color:#79421e;margin-top:8px}\n.frame{display:block;text-align:left;width:100%;border:none;border-radius:0;border-top:1px solid #ecece6;padding:15px 0}\n.frame:first-of-type{margin-top:14px}\n.frame:last-of-type{padding-bottom:4px}\n.frame .row{justify-content:space-between}\n.frame b{font:600 14px var(--mono)}\n.frame small{display:block;margin-top:7px;font-weight:400}\n.frame .line{font:13px/1.5 var(--mono);color:#363b35;white-space:pre-wrap;display:block;padding:8px 10px;background:#f5f6f1;margin-top:9px;border-radius:6px}\n.frame.active .line{background:#e2f3e9}\n.frame.active b{color:#14674a}\n.flag{font-size:12px;padding:4px 7px;border-radius:5px;color:#35785c;background:#eaf7ee}\n.flag.fail{background:#fce7db;color:#974622}\n.flag.grey{background:#ededeb;color:#646760}\n.source{background:#202821;color:#f1f5ef;border-radius:12px;overflow:hidden;margin-top:17px;min-width:0}\n.source .cap{font:12px var(--mono);color:#b2c6b8;padding:13px 15px;border-bottom:1px solid #394339;overflow-wrap:anywhere}\n.source pre{padding:12px 0;overflow:auto;font:13px/1.7 var(--mono)}\n.source .codeRow{display:flex;padding:1px 0;min-width:max-content}\n.codeRow em{font-style:normal;text-align:right;min-width:42px;padding-right:14px;color:#92a294;user-select:none}\n.codeRow.on{background:#3d5542;color:#d1ffd4}\n.codeRow.on em{color:#bcefa8}\n.source .codeRow span{padding-right:15px}\nfooter{font-size:12px;color:#727569;padding:30px 0}\ndetails{font-size:14px;color:var(--sub);margin-top:15px}\nsummary{font-weight:650}\ndetails pre{white-space:pre-wrap;background:#f1f2ec;padding:14px}\ntextarea,input{width:100%;font-weight:400;display:block;margin:12px 0}\ntextarea{font:13px/1.5 var(--mono);background:#f9f9f6;resize:vertical}\n#versions{margin:10px 0}\n@media(max-width:850px){.split{grid-template-columns:1fr}.dual{grid-template-columns:1fr;gap:4px}.titleRow .tag{margin-top:10px}.local{display:none}.box{padding:18px}.toolbar{padding:18px 0}}\n@media(max-width:550px){.brand{font-size:19px}.brand svg{width:28px;margin-right:6px}.navR button,.buttons button{font-size:12px;padding:9px 8px}.navR>*+*,.buttons>*+*{margin-left:5px}.toolbar .buttons{margin-top:6px}.toolbar{display:block}.toolbar select{max-width:70%}.between{gap:7px}.box{padding:15px}h1{letter-spacing:-1.3px}h2{font-size:18px}.frame b{font-size:12px}.tick{min-width:82px}.legend{font-size:11px}}\n\n.traceType{color:#9f4025;margin-bottom:7px}.tick b{font-size:12px}.tick span{max-width:100%}.tick b{max-width:100%}.rail{position:relative}.tick.selected:after{top:7px;right:7px}\n</style>\n</head><body>\n<header><nav class=\"wrap\">\n<div class=\"brand\"><svg width=\"34\" height=\"34\" viewBox=\"0 0 34 34\" aria-hidden=\"true\"><rect width=\"34\" height=\"34\" rx=\"9\" fill=\"#ff6436\"/><g stroke=\"#161915\" fill=\"none\" stroke-width=\"2.7\" stroke-linejoin=\"round\"><path d=\"M8 8v18h17M14 8v11h11M20 8v5h5\"/></g></svg>LineWhen</div>\n<div class=\"navR\"><span class=\"local\">● &nbsp; Offline</span><button id=\"how\">How it works</button><button class=\"orange\" id=\"mine\">Use my code</button></div>\n</nav></header>\n<main class=\"wrap\">\n<section id=\"about\" hidden class=\"box inset\">\n<h2>What the evidence means</h2>\n<p>LineWhen compares file paths, line numbers, printed source text, enclosing functions and calls against each saved snapshot. It never runs the source you load. The comparison is local.</p>\n<ul><li>Printed source matches score 6 points, a call to the next function scores 4 and an enclosing name scores 2. Only one signal scores per frame.</li>\n<li>Missing files score −5, a blank, missing or different line scores −4 and a mismatched function scores −3. Ambiguous files or a line number alone score 0.</li>\n<li>Versions with support for all mapped frames take priority. Points rank the rest within each group. Ties are shown together. Scores are evidence weights, not probabilities.</li></ul>\n<p>Best for unbundled Python and Node stacks. Generated code, duplicate paths, truncated traces, and uncommitted or missing releases can mislead the search. A matching version does not establish when a bug was introduced. The latest snapshot is the newest one loaded, which may differ from your current working tree.</p>\n<button id=\"closeHelp\">Got it</button>\n</section>\n<section id=\"setup\" hidden class=\"box inset\">\n<div class=\"between\"><h2>Investigate your own crash</h2><button id=\"closeSetup\">Close</button></div>\n<div class=\"dual\">\n<div><h3>01 &nbsp; Paste a stack trace</h3>\n<p>Include file paths, frame names and line numbers. Replace any sensitive details first.</p>\n<textarea id=\"userTrace\" spellcheck=\"false\" aria-label=\"Your stack trace\" rows=\"8\" placeholder='File \"/app/server.py\", line 17, in handle'></textarea></div>\n<div><h3>02 &nbsp; Add local source folders</h3>\n<p>Choose one version at a time, oldest first. Only matching source file names are read. Keep directories small. Use the CLI below for Git history.</p>\n<input id=\"version\" placeholder=\"Snapshot name, e.g. v1.3\" aria-label=\"Snapshot name\" maxlength=\"80\">\n<input type=\"file\" multiple webkitdirectory hidden id=\"folder\">\n<div class=\"buttons\"><button id=\"add\">Add folder</button><button id=\"clear\">Reset folders</button></div>\n<div id=\"versions\"></div>\n<button id=\"custom\" class=\"primary\" disabled>Compare snapshots →</button></div></div>\n<details><summary>Search a local Git repository instead</summary>\n<p>With the LineWhen release, Node 20+ and Git, save the stack as crash.txt and run this from a terminal. Replace the folder path.</p>\n<pre>node linewhen.mjs --repo ./project --trace crash.txt --limit 60 --html report.html</pre>\n<p>The output includes private code and history. Keep it on your device.</p></details>\n</section>\n<div class=\"toolbar\"><div><span class=\"marker\" id=\"mode\"></span><select id=\"switch\" aria-label=\"Project\"></select></div>\n<div class=\"buttons\"><button id=\"traceBtn\">View trace</button><button id=\"note\">Export findings ↓</button></div></div>\n<section class=\"box inset\" hidden id=\"tracePanel\">\n<h2>Stack trace</h2><p>Re-run against the loaded files. New file names require a new scan or a folder import.</p>\n<textarea spellcheck=\"false\" id=\"trace\" aria-label=\"Crash trace\" rows=\"10\"></textarea>\n<div class=\"buttons\"><button class=\"primary\" id=\"run\">Analyze trace</button><button id=\"reset\">Restore original</button></div>\n</section>\n<div id=\"alert\" role=\"alert\" hidden></div>\n<div id=\"view\"></div>\n<footer><span>LineWhen &nbsp; / &nbsp; 0.1</span><span>Local analysis &nbsp; · &nbsp; No uploads</span></footer>\n</main>\n<script id=\"payload\" type=\"application/json\">@@data@@</script>\n<script type=\"module\">\n// Pure, local matching. Project snapshots are ordered from oldest to newest.\nconst basename=p=>p.replace(/\\\\/g,'/').split('/').pop();\nconst clean=s=>s.trim();\nconst normpath=p=>p.replace(/\\\\/g,'/').replace(/^file:\\/\\//,'').replace(/[?#].*$/,'');\nconst recognized=p=>/\\.(?:py|mjs|cjs|js|jsx|ts|tsx|mts|cts)$/i.test(p);\nconst external=p=>/(^|\\/)(?:node_modules|site-packages|dist-packages|\\.venv|__pycache__|\\.git)(\\/|$)/i.test(p);\nfunction parseTrace(text){\n  if(typeof text!=='string'||text.length>300000)throw Error('Paste a trace under 300,000 characters.');\n  const lines=text.replace(/\\x1b\\[[0-9;]*m/g,'').split(/\\r?\\n/);\n  const found=[];\n  let chain=0,nodeLocation=null;\n  for(let i=0;i<lines.length;i++){\n    const line=lines[i].trim();\n    if(line.length>4096)continue;\n    if(line.startsWith('Traceback ')||line.startsWith('Caused by:'))chain++;\n    const origin=line.match(/^(.+\\.(?:js|ts|tsx|jsx|mjs|cjs|mts|cts)):(\\d+)$/i);\n    if(origin&&/^\\s*\\^/.test(lines[i+2]||'')&&lines[i+1]?.trim()){\n      nodeLocation={path:normpath(origin[1]),line:+origin[2],text:lines[i+1].trim()};\n      continue;\n    }\n    const py=line.match(/^File [\"'](.+?)[\"'], line (\\d+)(?:, in (.+))?$/);\n    let path,num,fn='',source='',kind;\n    if(py){\n      [,path,num,fn='']=py;\n      const next=lines[i+1]||'';\n      if(/^\\s+\\S/.test(next)&&!/^File [\"']/.test(next.trim())&&!/^[~^]+$/.test(next.trim()))source=next.trim().slice(0,4000);\n      kind='py';\n    }else{\n      if(!/^at\\s/.test(line)&&!line.includes('@'))continue;\n      const plain=line.replace(/^at\\s+(?:async\\s+)?/,'');\n      const js=plain.match(/^(?:(.*?)\\s+\\(|([^@]*)@)?(.+?):(\\d+):(\\d+)\\)?$/);\n      if(!js)continue;\n      fn=(js[1]||js[2]||'').replace(/\\s+\\[as .*\\]$/,'').split('.').pop();\n      if(!/^[\\w$]+$/.test(fn))fn='';\n      path=js[3];num=js[4];kind='js';\n    }\n    path=normpath(path);\n    if(!recognized(path)||external(path)||!(+num>=1&&+num<10000000))continue;\n    if(kind==='js'&&nodeLocation&&nodeLocation.line===+num&&nodeLocation.path===path){\n      source=nodeLocation.text;nodeLocation=null;\n    }\n    found.push({path,line:+num,fn,source,kind,chain});\n    if(found.length>80)throw Error('Use at most 80 application frames.');\n  }\n  if(!found.length)throw Error('No Python or JavaScript frames found. Paste the lines containing file paths and line numbers.');\n  for(let i=0;i<found.length;i++){\n    const f=found[i],callee=found[i+(f.kind==='py'?1:-1)];\n    f.calls=callee&&callee.chain===f.chain&&callee.kind===f.kind?callee.fn:'';\n  }\n  const unique=new Map();\n  for(const f of found)unique.set(JSON.stringify(f),f);\n  return [...unique.values()];\n}\nfunction linesOf(project,key,cache){\n  if(!cache.has(key)){\n    const src=project.sources[key];\n    const lines=src.replace(/\\r\\n?/g,'\\n').split('\\n');\n    if(lines[lines.length-1]==='')lines.pop();\n    cache.set(key,lines);\n  }\n  return cache.get(key);\n}\nfunction pathScore(a,b){\n  const x=normpath(a).split('/').reverse(),y=normpath(b).split('/').reverse();\n  let i=0;while(i<x.length&&i<y.length&&x[i]===y[i])i++;\n  return i;\n}\nfunction locate(version,frame){\n  let best=0,files=[];\n  for(const file of version.files){\n    if(basename(file[0])!==basename(frame.path))continue;\n    const score=pathScore(file[0],frame.path);\n    if(score>best){best=score;files=[file];}else if(score===best)files.push(file);\n  }\n  return files;\n}\nfunction scopeAt(lines,at,py){\n  const indent=s=>(s.match(/^[ \\t]*/)[0]).replace(/\\t/g,'        ').length;\n  if(py){\n    let level=indent(lines[at]);\n    for(let i=at;i>=Math.max(0,at-500);i--){\n      const s=lines[i];\n      if(!s.trim()||s.trim().startsWith('#'))continue;\n      const d=indent(s);\n      if(i!==at&&d>=level)continue;\n      const m=s.match(/^\\s*(?:async\\s+)?def\\s+([A-Za-z_]\\w*)\\s*\\(/);\n      if(m)return m[1];\n      if(!d)return '<module>';\n      level=d;\n    }\n    return '';\n  }\n  // Conservative, line-based scope hints. Skip closed sibling functions.\n  let nesting=0;\n  for(let i=at;i>=Math.max(0,at-300);i--){\n    const s=lines[i].replace(/\\/\\/.*$/,'').replace(/([\"'`])(?:\\\\.|(?!\\1).)*\\1/g,'\"\"');\n    if(i!==at)nesting+=(s.match(/}/g)||[]).length-(s.match(/{/g)||[]).length;\n    const m=s.match(/(?:function\\s*\\*?\\s+|(?:const|let|var)\\s+)([\\w$]+)\\s*(?:\\(|=\\s*(?:async\\s*)?(?:function\\b|(?:\\([^)]*\\)|[\\w$]+)\\s*=>))/)||\n      s.match(/^\\s*(?:async\\s+)?([\\w$]+)\\s*\\([^)]*\\)\\s*\\{/);\n    if(m&&!/^(?:if|for|while|catch|switch|with)$/.test(m[1])&&(i===at||nesting<0))return m[1];\n  }\n  return '';\n}\nfunction evidence(frame,version,project,cache){\n  const files=locate(version,frame);\n  const make=(state,points,why,extra={})=>({state,points,why,...extra});\n  if(!files.length)return make('absent',-5,'File missing in this snapshot');\n  if(files.length>1)return make('unclear',0,'Multiple paths share the same suffix');\n  const [path,key]=files[0],lines=linesOf(project,key,cache),at=frame.line-1;\n  if(at>=lines.length)return make('miss',-4,'Reported line is past the end of the file',{key,path});\n  const line=lines[at],details={line,path,key};\n  if(!line.trim())return make('miss',-4,'Blank line at this location',details);\n  const scope=scopeAt(lines,at,frame.kind==='py');\n  const inScope=scope&&scope===frame.fn;\n  if(frame.source&&clean(frame.source)!==clean(line))return make('miss',-4,'Reported source text differs',details);\n  if(scope&&frame.fn&&scope!==frame.fn && !frame.fn.startsWith('<')){\n    if(frame.source)return make('unclear',0,'Text matches but enclosing name differs',details);\n    return make('miss',-3,'Found '+scope+' instead of '+frame.fn,details);\n  }\n  if(frame.source)return make('exact',6,'Reported source text matches',details);\n  const id=frame.calls;\n  if(id&&/^[\\w$]+$/.test(id)){\n    const calls=new RegExp('(?:^|[^\\\\w$])'+id.replace(/\\$/g,'\\\\$')+'\\\\s*\\\\(');\n    if(calls.test(line)&&!/^\\s*(?:async\\s+)?(?:def|function)\\s/.test(line))return make('call',4,'Calls '+id+' on this line',details);\n  }\n  if(inScope&&frame.fn!=='<module>')return make('scope',2,'Inside '+frame.fn+' · name only',details);\n  return make('weak',0,'Only the file and line exist',details);\n}\nfunction remap(project,frame,ev,cache){\n  if(!ev.line||!ev.line.trim()||ev.points<=0)return null;\n  const head=project.versions[project.versions.length-1];\n  const matches=locate(head,{path:ev.path});\n  if(matches.length!==1)return {note:matches.length?'Several paths in latest snapshot':'File unavailable in latest snapshot'};\n  const [path,key]=matches[0],lines=linesOf(project,key,cache);\n  if(key===ev.key)return {path,line:frame.line,key,note:'Same file contents'};\n  const hits=[];\n  for(let i=0;i<lines.length;i++)if(clean(lines[i])===clean(ev.line))hits.push(i);\n  if(!hits.length)return {path,note:'Text changed or removed'};\n  if(hits.length>1){\n    const same=hits.filter(i=>frame.fn&&scopeAt(lines,i,frame.kind==='py')===frame.fn);\n    if(same.length!==1)return {path,note:'Repeated text · no unique location'};\n    return {path,key,line:same[0]+1,note:'Same text and function'};\n  }\n  return {path,key,line:hits[0]+1,note:'Unique text match'};\n}\nfunction nextClue(project,leaders,frames,cache){\n  if(leaders.length<2)return null;\n  let best=null;\n  for(let i=0;i<frames.length;i++){\n    const refs=leaders.map(v=>v.signals[i]);\n    if(refs.some(r=>!r.key||r.path!==refs[0].path)||new Set(refs.map(r=>r.key)).size<2)continue;\n    const contents=refs.map(r=>linesOf(project,r.key,cache));\n    const start=frames[i].line-1;\n    for(let delta=0;delta<=120;delta++)for(const at of delta?[start-delta,start+delta]:[start]){\n      if(at<0)continue;\n      const values=contents.map(lines=>lines[at]);\n      if(values.some(s=>!s||!s.trim()||s.length>220))continue;\n      const groups=new Map();\n      values.forEach((value,j)=>{\n        if(!groups.has(value))groups.set(value,[]);\n        groups.get(value).push(leaders[j].index);\n      });\n      if(groups.size<2||groups.size>12)continue;\n      const worst=Math.max(...[...groups.values()].map(ids=>ids.length));\n      if(!best||worst<best.worst||worst===best.worst&&delta<best.delta)\n        best={path:refs[0].path,line:at+1,delta,worst,options:[...groups].map(([value,indices])=>({value,indices}))};\n    }\n  }\n  return best;\n}\nfunction inspectProject(project,trace=project.trace,choices=[]){\n  const all=parseTrace(trace);\n  const names=new Set(project.versions.flatMap(v=>v.files.map(f=>basename(f[0]))));\n  const frames=all.filter(f=>names.has(basename(f.path)));\n  const ignored=all.filter(f=>!names.has(basename(f.path)));\n  if(!frames.length)throw Error('No file names from this trace occur in the selected snapshots. Check the repository, branch and source paths.');\n  const cache=new Map(),seen=new Map();\n  const scores=project.versions.map((v,index)=>{\n    const signals=frames.map((f,i)=>{\n      const paths=locate(v,f);\n      const key=i+':'+JSON.stringify(paths);\n      if(!seen.has(key))seen.set(key,evidence(f,v,project,cache));\n      return seen.get(key);\n    });\n    const total=signals.reduce((n,e)=>n+e.points,0);\n    return {index,id:v.id,signals,total,positive:signals.filter(e=>e.points>0).length,\n      conflicts:signals.filter(e=>e.points<0).length};\n  });\n  const ranked=[...scores].sort((a,b)=>Number(b.positive===frames.length)-Number(a.positive===frames.length)||b.total-a.total||b.positive-a.positive||b.index-a.index);\n  const first=ranked[0];\n  const tied=ranked.filter(r=>r.total===first.total&&r.positive===first.positive);\n  const leaders=first.positive?tied.filter(r=>choices.every(ids=>ids.includes(r.index))):[];\n  const primary=leaders[0]||first;\n  const fullySupported=scores.some(r=>r.positive===frames.length);\n  const state=!leaders.length?'inconclusive':!fullySupported||primary.positive<frames.length?'partial':\n    primary.signals.every(s=>s.state==='scope')?'name-only':ignored.length?'limited':leaders.length>1?'tied':'best';\n  return {state,frames,ignored,scores,leaders,tied,primary,fullySupported,cache,\n    clue:nextClue(project,leaders,frames,cache)};\n}\nfunction incidentReport(project,result){\n  const {leaders,frames,ignored,primary,state,cache}=result;\n  const out=['LineWhen · '+project.name,'Evidence: '+state,'Snapshots searched: '+project.versions.length,\n    'Leading candidates: '+(leaders.map(r=>r.id).join(', ')||'none'),\n    'Unmatched file names: '+ignored.length,''];\n  if(result.clue)out.push('Follow-up: Can you confirm the contents of '+result.clue.path+' at line '+result.clue.line+' in the deployed copy? Redact sensitive data.','');\n  if(leaders.length)frames.forEach((f,i)=>{\n    const ev=primary.signals[i],latest=remap(project,f,ev,cache);\n    out.push(basename(f.path)+':'+f.line+' · '+ev.why+(latest?' → '+(latest.line?latest.path+':'+latest.line:latest.note):''));\n  });\n  out.push('','Only scanned snapshots were compared. Evidence can narrow a search, not prove which build ran.');\n  return out.join('\\n');\n}\n\n\nconst $=id=>document.getElementById(id);\nconst h=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\"/g,'&quot;');\nconst projects=JSON.parse($('payload').textContent);\nconst short=id=>id.length>16&&/^[a-f0-9]+$/.test(id)?id.slice(0,7):id;\nlet project,result,trace,selected,focus,choices=[],draft=[],busy=false;\nfunction alertMsg(s){$('alert').textContent=s;$('alert').hidden=!s;}\nfunction on(id,action,event='onclick'){\n  $(id)[event]=async()=>{alertMsg('');try{await action();}catch(e){alertMsg(e.message);}};\n}\nfunction each(attr,action){\n  document.querySelectorAll('[data-'+attr+']').forEach(el=>el.onclick=()=>action(+el.getAttribute('data-'+attr)));\n}\nfunction selectProject(n){\n  const p=projects[n],r=inspectProject(p);\n  project=p;trace=p.trace;choices=[];result=r;\n  $('switch').innerHTML=projects.map((p,i)=>`<option value=\"${i}\">${h(p.name)}</option>`).join('');\n  $('switch').value=String(n);\n  $('mode').textContent=p.sample?'Example':p.manual?'Folders':'Git history';\n  $('trace').value=trace;\n  $('tracePanel').hidden=true;$('traceBtn').textContent='View trace';\n  $('setup').hidden=true;\n  firstView();\n}\nfunction firstView(){\n  selected=result.primary.index;\n  focus=result.frames[0].kind==='py'?result.frames.length-1:0;\n  draw();\n  const tick=document.querySelector('.tick.selected');\n  if(tick)$('rail').scrollLeft=Math.max(0,tick.offsetLeft-$('rail').offsetLeft-$('rail').clientWidth/2+40);\n}\nfunction sourceBox(title,key,line){\n  const lines=linesOf(project,key,result.cache);\n  const start=Math.max(0,line-4);\n  return `<div class=\"source\"><div class=\"cap\">${h(title)}</div><pre>${lines.slice(start,line+3).map((s,i)=>\n    `<span class=\"codeRow ${i+start+1===line?'on':''}\"><em>${i+start+1}</em><span>${h(s||' ')}</span></span>`).join('')}</pre></div>`;\n}\nfunction draw(){\n  const old=$('rail')?.scrollLeft||0;\n  const {leaders,scores,frames,primary,state,clue,ignored,tied}=result;\n  const n=leaders.length,v=project.versions[selected],ev=scores[selected],tip=project.versions[project.versions.length-1];\n  const crash=trace.match(/(?:^|\\n)\\s*([A-Za-z_][\\w.]{0,60}(?:Error|Exception))\\s*:/);\n  const type=(frames[0].kind==='py'?'Python':'JS / TS')+(crash?' · '+crash[1]:'');\n  const titles={tied:n+' versions fit this trace',best:'One leading version',partial:'Only a partial match',inconclusive:'Too little evidence',limited:'Some files are missing','name-only':'Only function names match'};\n  const status=state==='tied'?'Tie · more detail needed':state==='best'?'Leading candidate':'Check the evidence';\n  const descriptor=state==='inconclusive'?'No frame has a reliable match. Try a fuller trace.':\n    `Matched ${primary.positive} of ${frames.length} project frames across ${scores.length} snapshots.`+(n>1?' '+n+' candidates are tied.':'');\n  const rail=scores.map((s,i)=>{\n    const ver=project.versions[i],active=leaders.some(x=>x.index===i);\n    return `<button class=\"tick ${active?'winner':''} ${selected===i?'selected':''}\" data-snap=\"${i}\" aria-pressed=\"${i===selected}\" title=\"${h(ver.subject)}\">\n      <span>${ver.when?h(ver.when.slice(5)):'#'+(i+1)}</span><b>${h(short(ver.id))}</b><span>${s.positive}/${frames.length} fit</span>\n      <div class=\"levels\">${s.signals.map(m=>`<i class=\"${m.points>0?'good':m.points<0?'bad':''}\"></i>`).join('')}</div></button>`;\n  }).join('');\n  const evRows=frames.map((f,i)=>{\n    const m=ev.signals[i],cls=m.points<0?'fail':m.points===0?'grey':'';\n    return `<button class=\"frame ${i===focus?'active':''}\" data-frame=\"${i}\" aria-pressed=\"${i===focus}\">\n      <span class=\"row\"><b>${h(basename(f.path))}:${f.line} ${f.fn?'· '+h(f.fn):''}</b><span class=\"flag ${cls}\">${m.state}</span></span>\n      ${m.line!==undefined?`<span class=\"line\">${h(m.line.trim()||'(blank)')}</span>`:''}\n      <small>${h(m.why)}${m.points<0&&f.source?' · Trace said '+h(f.source):''}</small></button>`;\n  }).join('');\n  const frame=frames[focus],hit=ev.signals[focus];\n  const latest=remap(project,frame,hit,result.cache);\n  let panel='';\n  if(clue){\n    panel=`<div class=\"eyebrow\">Resolve the tie</div><h2>Check one more line</h2>\n      <p>In the copy that crashed, what appears at <b>${h(clue.path)}:${clue.line}</b>?</p>\n      ${clue.options.map((option,i)=>`<button class=\"wide\" data-clue=\"${i}\"><code>${h(option.value)}</code><span>→</span></button>`).join('')}\n      <p>${project.sample&&trace===project.trace&&clue.options.some(o=>o.value==='WIDTH = 640')?'Demo clue from the original run: <b>WIDTH = 640</b>.':'Only select a line you can confirm. Otherwise keep the tie.'}</p>`;\n  }else if(n){\n    panel=`<div class=\"eyebrow\">${n===1?'Leading snapshot':'Unresolved tie'}</div><h2>${n===1?h(short(primary.id)):n+' versions remain'}</h2>\n      <p>${n===1?h(project.versions[primary.index].subject):'No useful nearby line separates these versions. Look for a build date, release tag or another frame.'}</p>\n      ${n===1&&project.versions[primary.index].when?`<small>${h(project.versions[primary.index].when)}</small>`:''}\n      <p>${choices.length?'Narrowed using '+choices.length+' confirmed source line(s). ':''}The evidence cannot prove which build ran.</p>`;\n  }else panel='<h2>Need more context</h2><p>Include the function names, calls or printed Python source from the original traceback.</p>';\n  const warning=state==='partial'?'<div class=\"notice\">No scanned revision supports all mapped frames. Check for a different branch, build transforms or mixed logs.</div>':'';\n  const latestSummary=latest?.line?`Reported line ${frame.line} → latest line ${latest.line}`:latest?.note||'No reliable line mapping';\n  const selectedHead=`<section class=\"box\"><div class=\"between\"><h2>${h(latestSummary)}</h2><small>${h(basename(frame.path))} · text comparison</small></div>\n    <div class=\"dual\">${hit.key&&hit.line!==undefined?sourceBox(short(v.id)+' · '+hit.path,hit.key,frame.line):'<p>The selected location is unavailable.</p>'}\n    ${latest?.line?sourceBox('Latest · '+latest.path,latest.key,latest.line):'<p>Check a supported frame or inspect changes manually. Edited lines are never guessed.</p>'}</div></section>`;\n  $('view').innerHTML=`<div class=\"titleRow\"><div><div class=\"eyebrow traceType\">${h(type)}</div><h1>${titles[state]}</h1><p>${descriptor}</p></div><span class=\"tag ${state==='best'?'':'warn'}\">${status}</span></div>\n    ${warning}${ignored.length?`<div class=\"notice\">Not in the loaded snapshots: ${ignored.map(f=>h(basename(f.path))).join(', ')}. Those frames were excluded.</div>`:''}\n    <section class=\"box\"><div class=\"between\"><h2>Snapshot history</h2><span class=\"legend\">Oldest → Latest &nbsp; · &nbsp; ${scores.length} snapshots</span></div>\n    <div class=\"rail\" id=\"rail\">${rail}</div>\n    <div class=\"between details\"><div><b>${h(short(v.id))}</b> &nbsp; ${h(v.subject)}</div><div>${ev.total} points · ${ev.conflicts} conflicts</div></div></section>\n    <section class=\"split\"><div class=\"box\"><div class=\"between\"><h2>Frame evidence</h2><small>${h(short(v.id))} · select a frame</small></div>${evRows}</div>\n    <div class=\"box clue ${n===1&&state==='best'?'done':''}\">${panel}${choices.length?'<button id=\"undo\" class=\"flat\">← Undo last clue</button>':''}</div></section>\n    ${selectedHead}`;\n  $('rail').scrollLeft=old;\n  each('snap',i=>{selected=i;draw();});\n  each('frame',i=>{focus=i;draw();});\n  each('clue',i=>{choices.push(clue.options[i].indices);result=inspectProject(project,trace,choices);firstView();});\n  if(choices.length)on('undo',()=>{choices.pop();result=inspectProject(project,trace,choices);firstView();});\n}\non('switch',()=>selectProject(+$('switch').value),'onchange');\non('traceBtn',()=>{\n  $('tracePanel').hidden=!$('tracePanel').hidden;\n  $('traceBtn').textContent=$('tracePanel').hidden?'View trace':'Hide trace';\n});\nfunction analyze(input){\n  const r=inspectProject(project,input);result=r;choices=[];trace=input;\n  $('trace').value=trace;$('tracePanel').hidden=true;$('traceBtn').textContent='View trace';firstView();\n}\non('run',()=>analyze($('trace').value));\non('reset',()=>analyze(project.trace));\non('how',()=>{$('about').hidden=!$('about').hidden;});\non('closeHelp',()=>$('about').hidden=true);\non('mine',()=>{$('setup').hidden=!$('setup').hidden;});\non('closeSetup',()=>$('setup').hidden=true);\non('note',()=>{\n  const url=URL.createObjectURL(new Blob([incidentReport(project,result)+(choices.length?'\\nManual clues applied: '+choices.length:'')],{type:'text/plain'}));\n  const a=document.createElement('a');a.href=url;a.download='linewhen-findings.txt';a.click();setTimeout(()=>URL.revokeObjectURL(url),20000);\n});\nfunction refreshFolders(){\n  $('versions').textContent=draft.map(d=>d.version.id).join(' → ');\n  $('custom').disabled=draft.length<2||busy;\n  $('userTrace').disabled=!!draft.length||busy;\n  $('clear').disabled=$('add').disabled=busy;\n}\non('clear',()=>{draft=[];refreshFolders();});\non('add',()=>{parseTrace($('userTrace').value);$('folder').click();});\non('folder',async()=>{\n  const files=[...$('folder').files];$('folder').value='';\n  if(!files.length)return;\n  if(draft.length>=30)throw Error('Use up to 30 folders.');\n  const names=new Set(parseTrace($('userTrace').value).map(f=>basename(f.path)));\n  const selectedFiles=files.filter(f=>names.has(f.name)&&!external(f.webkitRelativePath));\n  if(!selectedFiles.length)throw Error('This folder contains no matching application file names.');\n  if(selectedFiles.some(f=>f.size>2000000)||selectedFiles.reduce((n,f)=>n+f.size,0)+draft.reduce((n,d)=>n+d.size,0)>30000000)\n    throw Error('Use under 2 MB per file and 30 MB total.');\n  const id=$('version').value.trim()||files[0].webkitRelativePath.split('/')[0]||'Copy '+(draft.length+1);\n  if(draft.some(d=>d.version.id===id))throw Error('Give each snapshot a different name.');\n  busy=true;refreshFolders();\n  try{\n    const sources={},version={id,when:'',subject:'Local folder',files:[]};let size=0;\n    for(const f of selectedFiles){\n      const key='s'+draft.length+'-'+version.files.length;\n      const text=await f.text();\n      if(text.includes('\\0'))throw Error('Select plain text source files.');\n      sources[key]=text;size+=f.size;\n      version.files.push([f.webkitRelativePath.split('/').slice(1).join('/')||f.name,key]);\n    }\n    draft.push({version,sources,size});$('version').value='';\n  }finally{busy=false;refreshFolders();}\n},'onchange');\non('custom',()=>{\n  const p={name:'Local comparison '+(projects.length+1),trace:$('userTrace').value,manual:true,\n    versions:draft.map(d=>d.version),sources:Object.assign({},...draft.map(d=>d.sources))};\n  inspectProject(p);projects.push(p);selectProject(projects.length-1);draft=[];refreshFolders();\n});\nselectProject(0);\n\n</script></body></html>\n";
const examples=[{"name":"soundboard","trace":"Traceback (most recent call last):\n  File \"/app/soundboard/preview.py\", line 8, in <module>\n    render([])\n  File \"/app/soundboard/preview.py\", line 6, in render\n    return average(samples)\n           ^^^^^^^^^^^^^^^^\n  File \"/app/soundboard/meter.py\", line 5, in average\n    return total / len(samples)\n           ~~~~~~^~~~~~~~~~~~~~\nZeroDivisionError: division by zero","versions":[{"id":"59dda5287771b3442746c0c3e2add5a433f7f1b0","when":"2026-10-11","subject":"Create the audio meter","files":[["soundboard/meter.py","0b728c50e1e6736694002fe4a36cda8cc8212aaa"]]},{"id":"9ec87076db7e5367577ead23411d53cd6f283ff1","when":"2026-10-12","subject":"Connect playback preview","files":[["soundboard/meter.py","0b728c50e1e6736694002fe4a36cda8cc8212aaa"],["soundboard/preview.py","3a78723962ced35957c342445035735ad0cc43b1"]]},{"id":"bf0d36de6ad2183a6b126c761041e0496c410b6a","when":"2026-10-13","subject":"Label the meter","files":[["soundboard/meter.py","8dd54fbf7a79404572e0d9649e01b114a6ea8941"],["soundboard/preview.py","3a78723962ced35957c342445035735ad0cc43b1"]]},{"id":"23ee5239c6f17642c4009497e3afb6fdaa2185e6","when":"2026-10-14","subject":"Add preview settings","files":[["soundboard/meter.py","8dd54fbf7a79404572e0d9649e01b114a6ea8941"],["soundboard/preview.py","322ab1fe0f8725ed3651ea26eebdef350dcc992d"]]},{"id":"c92fe0d9b695b7bea934df6eca5906e91b624023","when":"2026-10-15","subject":"Widen the waveform","files":[["soundboard/meter.py","8dd54fbf7a79404572e0d9649e01b114a6ea8941"],["soundboard/preview.py","fc2dced651fbd7d6f027e698fdf68907af4034fc"]]},{"id":"9e18aa749d9cd68ff4726c5d7e45e604f6ef5a78","when":"2026-10-16","subject":"Add peak readings","files":[["soundboard/meter.py","fa0baa8e1789a189a43f22103ad69b78578bd75c"],["soundboard/preview.py","fc2dced651fbd7d6f027e698fdf68907af4034fc"]]},{"id":"71776a94a92882fb87bbb7d713f2679f0936aadc","when":"2026-10-17","subject":"Move display settings","files":[["soundboard/meter.py","fa0baa8e1789a189a43f22103ad69b78578bd75c"],["soundboard/preview.py","3a78723962ced35957c342445035735ad0cc43b1"]]},{"id":"de51d7d3c5b06a4c6a7f421db9a50a5443c3382e","when":"2026-10-18","subject":"Display the active track","files":[["soundboard/meter.py","fa0baa8e1789a189a43f22103ad69b78578bd75c"],["soundboard/preview.py","6dc6a5260615b51bb8029db65fc2eccc8339a6d7"]]},{"id":"392b61751dabc173f92d01cc6de6aa9af73dabb6","when":"2026-10-19","subject":"Support per-channel peaks","files":[["soundboard/meter.py","4c300f44fba13447da2a6db4f303683efaab06ea"],["soundboard/preview.py","6dc6a5260615b51bb8029db65fc2eccc8339a6d7"]]}],"sources":{"4c300f44fba13447da2a6db4f303683efaab06ea":"LIMIT = 96\n\ndef peak(samples):\n    return max(samples, default=0)\n\n# Audio meter\n\ndef average(samples):\n    total = sum(samples)\n    return total / len(samples)\n","6dc6a5260615b51bb8029db65fc2eccc8339a6d7":"from meter import average\n\ndef track():\n    return \"Studio\"\n\ndef render(samples):\n    return average(samples)\n\nrender([])\n","fa0baa8e1789a189a43f22103ad69b78578bd75c":"def peak(samples):\n    return max(samples, default=0)\n\n# Audio meter\n\ndef average(samples):\n    total = sum(samples)\n    return total / len(samples)\n","3a78723962ced35957c342445035735ad0cc43b1":"from meter import average\n\ndef render(samples):\n    return average(samples)\n\nrender([])\n","fc2dced651fbd7d6f027e698fdf68907af4034fc":"from meter import average\n\nWIDTH = 640\n\ndef render(samples):\n    return average(samples)\n\nrender([])\n","8dd54fbf7a79404572e0d9649e01b114a6ea8941":"# Audio meter\n\ndef average(samples):\n    total = sum(samples)\n    return total / len(samples)\n","322ab1fe0f8725ed3651ea26eebdef350dcc992d":"from meter import average\n\nWIDTH = 320\n\ndef render(samples):\n    return average(samples)\n\nrender([])\n","0b728c50e1e6736694002fe4a36cda8cc8212aaa":"def average(samples):\n    total = sum(samples)\n    return total / len(samples)\n"},"ref":"HEAD","sample":true},{"name":"postbox","trace":"TypeError: Cannot read properties of undefined (reading 'trim')\n    at initials (/app/postbox/sender.js:4:22)\n    at display (/app/postbox/sender.js:8:10)\n    at launch (/app/postbox/sender.js:12:10)\n    at Object.<anonymous> (/app/postbox/sender.js:14:1)","versions":[{"id":"2b483cf13f707f3946721f8f08474aff838419b2","when":"2026-10-11","subject":"Add initials helper","files":[["postbox/sender.js","8cfde902976bb99c5da7a4dad87d10e7122a1aae"]]},{"id":"8a290c77dd87f28f86b07dcbd9d5e8286ab9d99b","when":"2026-10-12","subject":"Connect message header","files":[["postbox/sender.js","0d3194c7db0d816d4408fdff2a1b993a026fc15f"]]},{"id":"5d7c9fabd4aea884260c7dfaed0ef7ef418edae3","when":"2026-10-13","subject":"Declare display constants","files":[["postbox/sender.js","5490075196f70a0bf4ecefe3bae275a82972f8c5"]]},{"id":"c66c0eb5ed8f71761982ef086fe00437840ff284","when":"2026-10-14","subject":"Add entrypoint spacing","files":[["postbox/sender.js","03e11068d95e49dc65fea8d048b91749efad52c3"]]},{"id":"977e3feb11ba7194e7c3a434f964874f9972ae53","when":"2026-10-15","subject":"Show sender details","files":[["postbox/sender.js","7c2173f91525a9ce24c4580c49858c233ff30ac3"]]},{"id":"633fd3cc0a06a5ffb3503111baa07abf44d40891","when":"2026-10-16","subject":"Reorder display functions","files":[["postbox/sender.js","3c8df38bc86427b4e933815b34c5b4b29b71637b"]]},{"id":"090623e1d7fa3f0438dbbf2eff6d2397e77b97cf","when":"2026-10-17","subject":"Allow missing display name","files":[["postbox/sender.js","d9ece3c776b806c26be2b97d5122d7148afb7850"]]}],"sources":{"d9ece3c776b806c26be2b97d5122d7148afb7850":"function display(person) {\n  return initials(person);\n}\n\nfunction initials(person) {\n  return (person.name || \"?\").trim()[0];\n}\nfunction launch() {\n  return display({});\n}\nlaunch();\n","3c8df38bc86427b4e933815b34c5b4b29b71637b":"function display(person) {\n  return initials(person);\n}\n\nfunction initials(person) {\n  return person.name.trim()[0];\n}\nfunction launch() {\n  return display({});\n}\nlaunch();\n","7c2173f91525a9ce24c4580c49858c233ff30ac3":"const MAX = 48;\n\nfunction initials(person) {\n  return person.name.trim()[0];\n}\n\nfunction caption() { return \"From\"; }\n\nfunction display(person) {\n  return initials(person);\n}\n\nfunction launch() {\n  return display({});\n}\nlaunch();\n","03e11068d95e49dc65fea8d048b91749efad52c3":"const MAX = 48;\n\nfunction initials(person) {\n  return person.name.trim()[0];\n}\n\nfunction display(person) {\n  return initials(person);\n}\n\nfunction launch() {\n  return display({});\n}\nlaunch();\n","5490075196f70a0bf4ecefe3bae275a82972f8c5":"const MAX = 48;\n\nfunction initials(person) {\n  return person.name.trim()[0];\n}\nfunction display(person) {\n  return initials(person);\n}\nfunction launch() {\n  return display({});\n}\nlaunch();\n","0d3194c7db0d816d4408fdff2a1b993a026fc15f":"function initials(person) {\n  return person.name.trim()[0];\n}\nfunction display(person) {\n  return initials(person);\n}\nfunction launch() {\n  return display({});\n}\nlaunch();\n","8cfde902976bb99c5da7a4dad87d10e7122a1aae":"function initials(person) {\n  return person.name.trim()[0];\n}\n"},"ref":"HEAD","sample":true}];
function renderPage(projects){
  return shell.replace('@@data@@',()=>JSON.stringify(projects).replace(/</g,'\\u003c'));
}
import {readFileSync,writeFileSync} from 'node:fs';
const help=`LineWhen · Match an old traceback to local Git history

  node linewhen.mjs --trace crash.txt --repo . --html report.html
  node linewhen.mjs --trace - --ref main --limit 80
  node linewhen.mjs --demo demo.html

Options
  --trace PATH   Python traceback or Node-style stack. Use - for stdin.
  --repo PATH    Local Git working tree (default current directory).
  --ref REV      Start at this revision (default HEAD).
  --limit N      First-parent commits, 1 to 300 (default 60).
  --html PATH    Save interactive local report. Contains code and raw trace.
  --json         Emit machine-readable results to stdout instead of text.
  --demo PATH    Write the standalone demo with two sample histories.

No checkout, execution of project files or cloud service. Output files must be new.`;
function saveReport(path,config){
  if(!/\.html?$/i.test(path))throw Error('Use a .html output file.');
  writeFileSync(path,renderPage(config),{flag:'wx',mode:0o600});
  console.error('Saved '+path+'. Keep private. It embeds the trace, commit metadata and matching source files.');
}
function main(args){
  if(!args.length||args.includes('--help')||args.includes('-h'))return console.log(help);
  const opts={};
  while(args.length){
    const key=args.shift();
    if(key==='--json'){opts.json=true;continue;}
    if(!['--trace','--ref','--limit','--repo','--html','--demo'].includes(key)||!args.length)throw Error(help);
    opts[key.slice(2)]=args.shift();
  }
  if(opts.demo)return saveReport(opts.demo,examples);
  if(!opts.trace)throw Error('Use --trace crash.txt or --trace -');
  const trace=readFileSync(opts.trace==='-'?0:opts.trace,'utf8');
  const project=scanHistory(opts.repo||'.',trace,{ref:opts.ref||'HEAD',limit:Number(opts.limit||60)});
  const report=inspectProject(project);
  if(opts.html)saveReport(opts.html,[project]);
  if(opts.json){
    const {state,leaders,frames,ignored,primary,cache,scores}=report;
    console.log(JSON.stringify({state,leaders:leaders.map(v=>v.id),unmatched:ignored.length,
      snapshots:scores.map(s=>({id:s.id,score:s.total,matched:s.positive,conflicts:s.conflicts})),
      findings:leaders.length?frames.map((f,i)=>{const e=primary.signals[i];
        return {file:basename(f.path),line:f.line,evidence:e.why,latest:remap(project,f,e,cache)};
      }):[]},null,2));
  }else console.log(incidentReport(project,report));
}
try{main(process.argv.slice(2));}catch(e){console.error('LineWhen:',e.message);process.exitCode=2;}
