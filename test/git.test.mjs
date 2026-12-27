import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync,writeFileSync,readFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {scanHistory} from '../src/git.mjs';
import {inspectProject} from '../src/engine.mjs';
import {makeSample} from '../tools/samples.mjs';
function repo(t){
  const cwd=mkdtempSync(join(tmpdir(),'line when '));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const env={...process.env,GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',GIT_CONFIG_NOSYSTEM:'1'};
  const git=(...a)=>execFileSync('git',['-c','user.name=Local','-c','user.email=test@example.invalid',...a],{cwd,env,encoding:'utf8'}).trim();
  git('init','-q');
  function commit(text){
    writeFileSync(join(cwd,'helper.py'),text);
    git('add','helper.py');git('commit','-qm','Sample revision');return git('rev-parse','HEAD');
  }
  return {cwd,git,commit};
}
const trace='File "helper.py", line 2, in compute\n    return 1 / n';
test('freshly generated Git histories contain the actual failing commit',()=>{
  for(const [kind,index] of [['py',4],['js',3]]){
    const p=makeSample(kind);
    assert(inspectProject(p).leaders.some(s=>s.index===index));
  }
});
test('scanner leaves local changes untouched and never runs scanned modules',t=>{
  const {cwd,git,commit}=repo(t);
  const first=commit('def compute(n):\n    return 1 / n\nopen("unexpected","w")');
  commit('# moved\ndef compute(n):\n    return 1 / n');
  writeFileSync(join(cwd,'helper.py'),'UNCOMMITTED');
  const before=git('status','--porcelain');
  assert.equal(inspectProject(scanHistory(cwd,trace)).primary.id,first);
  assert.equal(git('status','--porcelain'),before);
  assert.equal(readFileSync(join(cwd,'helper.py'),'utf8'),'UNCOMMITTED');
  assert(!existsSync(join(cwd,'unexpected')));
  assert.equal(scanHistory(cwd,trace,{limit:1}).versions.length,1);
  assert.equal(scanHistory(cwd,trace,{ref:first}).versions.length,1);
  assert.throws(()=>scanHistory(cwd,trace,{limit:0}),/limit/);
});
test('packaged CLI handles stdin, machine output, HTML escaping, no overwrite',t=>{
  const {cwd,commit}=repo(t);
  const rev=commit('def compute(n):\n    return 1 / n\n# </script><i>source</i>');
  const args=[resolve('linewhen.mjs'),'--trace','-','--json','--html','page.html'];
  const run=()=>spawnSync(process.execPath,args,{cwd,encoding:'utf8',input:trace});
  const result=run();assert.equal(result.status,0,result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).leaders,[rev]);
  const html=readFileSync(join(cwd,'page.html'),'utf8');
  assert(!html.includes('<i>source</i>'));assert(!html.includes('WIDTH = 320'));
  assert.equal(run().status,2);
});
