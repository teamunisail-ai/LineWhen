import {mkdtempSync,rmSync,mkdirSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {execFileSync,spawnSync} from "node:child_process";
import {scanHistory} from "../src/git.mjs";
function makeSample(kind){
  const cwd=mkdtempSync(join(tmpdir(),'linewhen-'));
  const py=kind==='py',name=py?'soundboard':'postbox';
  const folder=join(cwd,name);
  const env={...process.env,GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',GIT_CONFIG_NOSYSTEM:'1',
    GIT_AUTHOR_NAME:'Local Demo',GIT_AUTHOR_EMAIL:'demo@example.invalid',GIT_COMMITTER_NAME:'Local Demo',GIT_COMMITTER_EMAIL:'demo@example.invalid'};
  const git=(...args)=>execFileSync('git',args,{cwd,env,encoding:'utf8'});
  let counter=0;
  function snap(title,files){
    for(const [path,text] of Object.entries(files))writeFileSync(join(folder,path),text);
    counter++;
    env.GIT_AUTHOR_DATE=env.GIT_COMMITTER_DATE=`2026-10-${counter+10}T12:00:00Z`;
    git('add',name);git('commit','-q','-m',title);
  }
  try{
    mkdirSync(folder);
    git('init','-q');
    let crash;
    if(py){
      const render='def render(samples):\n    return average(samples)\n\nrender([])\n';
      const before='def average(samples):\n    total = sum(samples)\n    return total / len(samples)\n';
      const middle='# Audio meter\n\ndef average(samples):\n    total = sum(samples)\n    return total / len(samples)\n';
      const shift='def peak(samples):\n    return max(samples, default=0)\n\n';
      const ui='from meter import average\n\n';
      snap('Create the audio meter',{'meter.py':before});
      snap('Connect playback preview',{'preview.py':ui+render});
      snap('Label the meter',{'meter.py':middle});
      snap('Add preview settings',{'preview.py':ui+'WIDTH = 320\n\n'+render});
      snap('Widen the waveform',{'preview.py':ui+'WIDTH = 640\n\n'+render});
      crash=spawnSync(process.env.PYTHON||'python3',['-B','preview.py'],{cwd:folder,encoding:'utf8'});
      snap('Add peak readings',{'meter.py':shift+middle});
      snap('Move display settings',{'preview.py':ui+render});
      snap('Display the active track',{'preview.py':ui+'def track():\n    return "Studio"\n\n'+render});
      snap('Support per-channel peaks',{'meter.py':'LIMIT = 96\n\n'+shift+middle});
    }else{
      const base='function initials(person) {\n  return person.name.trim()[0];\n}\n';
      const use='function display(person) {\n  return initials(person);\n}\n';
      const start='function launch() {\n  return display({});\n}\nlaunch();\n';
      snap('Add initials helper',{'sender.js':base});
      snap('Connect message header',{'sender.js':base+use+start});
      snap('Declare display constants',{'sender.js':'const MAX = 48;\n\n'+base+use+start});
      snap('Add entrypoint spacing',{'sender.js':'const MAX = 48;\n\n'+base+'\n'+use+'\n'+start});
      crash=spawnSync(process.execPath,['sender.js'],{cwd:folder,encoding:'utf8'});
      snap('Show sender details',{'sender.js':'const MAX = 48;\n\n'+base+'\nfunction caption() { return "From"; }\n\n'+use+'\n'+start});
      snap('Reorder display functions',{'sender.js':use+'\n'+base+start});
      snap('Allow missing display name',{'sender.js':use+'\n'+base.replace('person.name','(person.name || "?")')+start});
    }
    if(!crash.stderr||crash.status!==1)throw Error('Expected the sample crash');
    let trace=crash.stderr.split(folder).join('/app/'+name).replace(/\\/g,'/').trim();
    if(!py)trace=trace.split('\n').filter(l=>l.includes('TypeError:')||l.includes('at ')&&l.includes('/app/')).join('\n');
    const project=scanHistory(cwd,trace);
    project.name=name;
    return project;
  }finally{rmSync(cwd,{recursive:true,force:true});}
}
export {makeSample};
