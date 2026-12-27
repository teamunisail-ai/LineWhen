import {execFileSync} from "node:child_process";
import nodePath from "node:path";
import {parseTrace,basename,external} from "./engine.mjs";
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
export {scanHistory};
