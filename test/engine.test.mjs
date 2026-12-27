import test from 'node:test';
import assert from 'node:assert/strict';
import {parseTrace,inspectProject,remap,incidentReport} from '../src/engine.mjs';
import {readFileSync} from 'node:fs';
const content=readFileSync('LineWhen.html','utf8');
const [py,js]=JSON.parse(content.match(/id="payload" type="application\/json">(.+?)<\/script>/s)[1]);
const one=(trace,files)=>({trace,versions:files.map((_,i)=>({id:'id'+i,files:[['main.py',i]]})),sources:files});
test('Python demo narrows nine snapshots to two without using commit dates',()=>{
  const r=inspectProject(py);
  assert.deepEqual(r.leaders.map(s=>s.index),[4,3]);
  assert.equal(r.state,'tied');
  assert.equal(r.clue.path,'soundboard/preview.py');
  assert.equal(r.clue.line,3);
  const choice=r.clue.options.find(o=>o.value==='WIDTH = 640');
  assert.deepEqual(inspectProject(py,py.trace,[choice.indices]).leaders.map(s=>s.index),[4]);
  assert.equal(remap(py,r.frames[2],r.primary.signals[2],r.cache).line,10);
  assert(!incidentReport(py,r).includes('total / len'));
});
test('Node demo uses calls and name evidence; edited lines remain unresolved',()=>{
  const r=inspectProject(js);
  assert.equal(r.state,'best');
  assert.deepEqual(r.leaders.map(s=>s.index),[3]);
  assert.equal(r.primary.signals[0].state,'scope');
  assert.equal(r.primary.signals[1].state,'call');
  assert.equal(remap(js,r.frames[0],r.primary.signals[0],r.cache).line,undefined);
});
test('Windows, async, browser and Python paths with spaces',()=>{
  const t=parseTrace('at async Object.call (C:\\my app\\main.ts:12:2)\nrun@https://example.org/src/app.js:9:1');
  assert.equal(t[0].fn,'call');assert.equal(t[0].line,12);assert.equal(t[0].path,'C:/my app/main.ts');
  assert.equal(t[1].fn,'run');
  assert.equal(parseTrace('  File "src/a b.py", line 31, in worker\n    go()')[0].source,'go()');
});
test('vendor paths do not dominate rankings; recursive frames count once',()=>{
  const r=parseTrace('at run (node_modules/a.js:1:3)\nat f (src/x.js:1:4)\nat f (src/x.js:1:4)\nat f (src/x.js:1:4)');
  assert.equal(r.length,2);assert(r.every(f=>f.path==='src/x.js'));
});
test('unmatched frames are visible and unknown filenames are never executed',()=>{
  const p=one('File "main.py", line 1, in <module>\n  run()\nFile "missing.py", line 7, in go',['run()']);
  assert.equal(inspectProject(p).state,'limited');
  assert.throws(()=>inspectProject(p,'at f (elsewhere.js:1:4)'),/No file/);
  assert.throws(()=>parseTrace('oops'),/No Python/);
});
test('a line number alone is insufficient',()=>{
  const p=one('File "main.py", line 1',['x()','return 1']);
  assert.equal(inspectProject(p).state,'inconclusive');
  assert.equal(inspectProject(p).leaders.length,0);
});
test('same name in two directories requires a distinguishing suffix',()=>{
  const p=one('File "main.py", line 1\n  run()',['run()','other()']);
  p.versions=[{id:'one',files:[['client/main.py',0],['server/main.py',1]]}];
  assert.equal(inspectProject(p).state,'inconclusive');
  assert.equal(inspectProject(p,p.trace.replace('main','client/main')).state,'best');
});
test('conflicting observations stay partial',()=>{
  const p=one('File "main.py", line 1\n  a()\nFile "main.py", line 2\n  b()',['a()\nc()','x()\nb()']);
  assert.equal(inspectProject(p).state,'partial');
  assert.equal(inspectProject(p).fullySupported,false);
});
test('identical histories keep the tie, without manufacturing a clue',()=>{
  const p=one('File "main.py", line 1\n  a()',['a()','a()']);
  const r=inspectProject(p);
  assert.equal(r.clue,null);assert.equal(r.leaders.length,2);
});
test('repeated matching text cannot be moved to a unique line',()=>{
  const p=one('File "main.py", line 1\n  a()',['a()','b()\na()\na()']);
  const r=inspectProject(p);
  assert.match(remap(p,r.frames[0],r.primary.signals[0],r.cache).note,/Repeated/);
});
test('function name is explicitly weaker than printed source',()=>{
  const p=one('File "main.py", line 2, in build',['def build():\n    x()','def other():\n    y()']);
  assert.equal(inspectProject(p).state,'name-only');
});
test('an ending newline does not produce a fictitious line',()=>{
  const p=one('File "main.py", line 2, in build',['hello()\n']);
  assert.equal(inspectProject(p).primary.signals[0].state,'miss');
});
test('printed Node source points to the original version in an unchanged function',()=>{
  const p={trace:'/app/a.js:2\n  return count.toFixed(2);\n               ^\nTypeError: Missing\n    at fit (/app/a.js:2:16)',
    sources:['function fit() {\n  return count.toFixed(2);\n}','function fit() {\n  return count.toFixed(3);\n}'],
    versions:['old','new'].map((id,i)=>({id,files:[['a.js',i]]}))};
  assert.equal(inspectProject(p).primary.id,'old');
  assert.equal(inspectProject(p).primary.signals[0].state,'exact');
});
test('packed app opens both examples and resolves the supplied tie',async()=>{
  const script=content.match(/<script type="module">([\s\S]+?)<\/script>/)[1];
  const controls=new Map();
  function node(id){
    if(!controls.has(id)) controls.set(id,{value:'',textContent:'',hidden:false,scrollLeft:0});
    return controls.get(id);
  }
  node('payload').textContent=JSON.stringify([py,js]);
  const choice={getAttribute:()=>'0'};
  const dom={getElementById:node,querySelector:()=>null,querySelectorAll:key=>key==='[data-clue]'?[choice]:[]};
  new Function('document',script)(dom);
  assert.match(node('view').innerHTML,/2 versions fit/);
  choice.onclick();
  assert.match(node('view').innerHTML,/One leading version/);
  await node('undo').onclick();
  assert.match(node('view').innerHTML,/2 versions fit/);
  node('switch').value=1;
  await node('switch').onchange();
  assert.match(node('view').innerHTML,/TypeError/);
  assert.equal(node('alert').hidden,true);
});
