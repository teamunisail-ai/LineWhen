import {mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {execFileSync,spawnSync} from "node:child_process";
import {scanHistory} from "../src/git.mjs";
import {inspectProject} from "../src/engine.mjs";
// Independent fixture: record a real crash at every commit, hide the true ID,
// rank the complete history, then compare candidates to the saved ground truth.
function exercise(py){
  const cwd=mkdtempSync(join(tmpdir(),'lw-replay-'));
  const env={...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null'};
  const git=(...a)=>execFileSync('git',['-c','user.name=Fixture','-c','user.email=test@example.invalid',...a],{cwd,env,encoding:'utf8'}).trim();
  const name=py?'browse.py':'browse.js';
  const expected=[];
  try{
    git('init','-q');
    for(let i=0;i<12;i++){
      const note=py?'# ':'// ';
      const pad=n=>(note+'layout\n').repeat(n);
      const before=[0,1,1,2,2,3,4,3,4,5,6,6][i];
      const between=[0,0,0,1,2,2,1,2,3,2,1,1][i];
      // Three pairs differ in comments or other lines but give identical traces.
      const file=note+'build notes '+i+'\n'+pad(before)+(py?
        `def first(items):\n    return items[0].upper()\n${pad(between)}def listing():\n    return first([])\nlisting()\n`:
        `function first(items) {\n  return items[0].toUpperCase();\n}\n${pad(between)}function listing() {\n  return first([]);\n}\nlisting();\n`);
      writeFileSync(join(cwd,name),file);
      git('add',name);git('commit','-qm','Gallery layout change');
      const run=spawnSync(py?process.env.PYTHON||'python3':process.execPath,py?['-B',name]:[name],{cwd,encoding:'utf8'});
      if(!run.stderr||run.status!==1)throw Error('Fixture did not produce the expected error');
      expected.push({trace:run.stderr,id:git('rev-parse','HEAD')});
    }
    const project=scanHistory(cwd,expected[0].trace);
    let unique=0,tied=0,miss=0;
    for(const {trace,id} of expected){
      const result=inspectProject(project,trace);
      if(!result.leaders.some(s=>s.id===id))miss++;
      else if(result.leaders.length===1)unique++;
      else tied++;
    }
    return {runtime:py?'Python':'Node',crashes:expected.length,unique,tied,miss};
  }finally{rmSync(cwd,{recursive:true,force:true});}
}
const rows=[exercise(true),exercise(false)];
console.table(rows);
if(rows.some(row=>row.miss))process.exitCode=1;
