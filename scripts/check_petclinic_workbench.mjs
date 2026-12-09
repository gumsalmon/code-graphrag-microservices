// Read-only independent check; does not execute the old or new parser/DB/model.
import {readFile} from 'node:fs/promises';
import {resolve,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {ROOT,hash,decode,ensure,checkedReader,loadProfile,makeView,lexical,graphPreviews} from '../pipeline/petclinic-workbench/core.mjs';
import {filesUnder} from './run_p02_f03.mjs';
export async function audit(run,expected){
 const root=resolve(ROOT,'handoff-out/petclinic-workbench'),rel=relative(root,resolve(run));ensure(rel&&!rel.startsWith('..')&&!isAbsolute(rel)&&!rel.includes('/')&&!rel.includes('\\'),'Expected a run-owned output directory');
 const reader=await checkedReader(run,expected??hash(await readFile(resolve(run,'SHA256SUMS.txt'))));
 const actual=(await filesUnder(run)).filter(n=>n!=='SHA256SUMS.txt');ensure(actual.length===reader.members.size&&actual.every(n=>reader.members.has(n)),'Unexpected or missing run member');
 for(const member of reader.members.keys())await reader.read(member);
 const j=async name=>decode(await reader.read(name)),result=await j('RESULT.json');ensure(result.status==='technical_pipeline_completed_no_llm'&&!result.error&&!result.model_calls&&!result.labels_read&&!result.official_scoring,'Run did not complete within scope');
 ensure((await j('CLEANUP.json')).complete&&(await j('PRESERVATION.json')).selected_original_inputs_and_code_unchanged,'Cleanup/preservation incomplete');
 for(const name of ['final-owned-containers.stdout.log','final-owned-networks.stdout.log'])ensure(!(await reader.read(name)).toString().trim(),'Run-owned resources remain');
 const profile=await loadProfile(result.case_id),prov=await j('PROVENANCE.json');ensure(prov.receipt_sha256===profile.config.receipt&&prov.checked_input_manifest===profile.config.manifest&&prov.parser_sha256===profile.config.parser,'Provenance differs');
 for(const[name,h]of Object.entries(prov.code_sha256))ensure(hash(await reader.read('tooling/'+name))===h,'Recorded code differs');
 for(const name of reader.members.keys())if(name.startsWith('input/')||name.startsWith('implementation/'))ensure(reader.members.get(name)===profile.native.members.get(name),'Pinned input/code changed');
 for(const snapshot of ['baseline','mutated'])ensure((await j('database/'+snapshot+'/fresh-database.json')).empty_before_first_import===true,'DB not checked empty');
 const network=(await j('network-identity.stdout.log'))[0];ensure(network.Internal===true,'Sandbox network is not internal');
 for(const member of reader.members.keys())if(member.endsWith('.command.json')){
  const cmd=await j(member);ensure(cmd.program==='docker'&&cmd.credentials_passed===false,'Unexpected command/credential scope');
  if(cmd.args.includes('run')){
   ensure(cmd.args.includes('--pull')&&cmd.args[cmd.args.indexOf('--pull')+1]==='never'&&!cmd.args.some(a=>['--privileged','--publish','-p','--volumes-from'].includes(a)),'Unsafe Docker execution');
   const net=cmd.args[cmd.args.indexOf('--network')+1];ensure(net==='none'||net===network.Name,'Unexpected Docker network');
   for(let i=0;i<cmd.args.length;i++)if(cmd.args[i]==='--mount'){
    const parts=Object.fromEntries(cmd.args[i+1].split(',').map(s=>s.split('='))),rel=relative(resolve(run),resolve(parts.source??'/'));
    ensure(rel&&!rel.startsWith('..')&&!isAbsolute(rel)&&['/input','/implementation','/probe-core.py','/probe.py','/output','/artifacts'].includes(parts.target),'Unexpected mount');
    ensure(parts.target==='/output'||Object.hasOwn(parts,'readonly'),'Input mount must be read-only');
   }
  }
 }
 const previews=[{id:'lexical',pack:lexical(profile)},...graphPreviews(profile,await j('artifacts/baseline/graph.native.json'),await j('database/baseline/direct.retrieval.json'),await j('artifacts/baseline/extraction.json'))];
 for(const{id,pack}of previews)ensure(JSON.stringify(pack)===JSON.stringify(await j('context/'+id+'/selection.json')),'Context differs: '+id);
 const view=await makeView(profile,{read:reader.read,mode:'fresh',runId:rel,manifestSha:null,previews});ensure(JSON.stringify(view)===JSON.stringify(await j('VIEW.json')),'Presentation differs');
 const groups=Object.entries(view.snapshots).map(([snapshot,s])=>({snapshot,native_methods:s.nodes.length,database_nodes:s.parity.nodes,relationships:s.parity.relationships,reverse_candidates:s.retrieval.plans.map(p=>new Set(p.paths.map(r=>r.id)).size)}));
 return{case_id:profile.caseId,manifest_sha256:hash(reader.manifest),verified_files:reader.members.size,groups,context_previews:previews.length,cleanup_complete:true,labels_read:false,model_calls:0,official_scoring:false};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{ensure(process.argv.length===4&&process.argv[2]==='--run','Usage: --run DIRECTORY');console.log(JSON.stringify(await audit(resolve(process.argv[3])),null,2));}catch(error){console.error(error.message);process.exitCode=1;}
}
