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
