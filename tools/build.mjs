import {readFileSync,writeFileSync,chmodSync} from 'node:fs';
import {makeSample} from './samples.mjs';
const read=path=>readFileSync('src/'+path,'utf8');
const script=path=>read(path).replace(/^(?:import |export \{).*$/gm,'');
const engine=script('engine.mjs');
const examples=[makeSample('py'),makeSample('js')];
for(const p of examples)p.sample=true;
const browser={style:read('window.css'),script:engine+'\n'+read('window.mjs')};
const shell=read('window.html').replace(/@@(style|script)@@/g,(_,key)=>browser[key]);
function renderPage(projects){
  return shell.replace('@@data@@',()=>JSON.stringify(projects).replace(/</g,'\\u003c'));
}
writeFileSync('LineWhen.html',renderPage(examples));
for(const p of examples)writeFileSync('examples/'+p.name+'.txt',p.trace+'\n');
const cli=read('cli.mjs');
writeFileSync('linewhen.mjs',[
  '#!/usr/bin/env node','// Generated from src/ by tools/build.mjs. MIT License.',
  'import {execFileSync} from "node:child_process";','import nodePath from "node:path";',
  engine,script('git.mjs'),'const shell='+JSON.stringify(shell)+';', 'const examples='+JSON.stringify(examples)+';',
  renderPage.toString(),cli
].join('\n'));
chmodSync('linewhen.mjs',0o755);
