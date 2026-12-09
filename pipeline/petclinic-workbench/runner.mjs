// Fresh source -> unchanged reviewed parser/importer -> isolated Neo4j -> context.
import {mkdir,readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {ROOT,CASES,ensure,hash,decode,loadProfile,lexical,graphPreviews,makeView,safeRead} from './core.mjs';
import {write,command,seal,filesUnder} from '../../scripts/run_p02_f03.mjs';
import {PYTHON_IMAGE,NEO4J_IMAGE} from '../p02/offline-method.mjs';
export const OWNER='code-graphrag.petclinic-workbench';
export const OUT=resolve(ROOT,'handoff-out/petclinic-workbench');
export const CODE=['pipeline/petclinic-workbench/core.mjs','pipeline/petclinic-workbench/runner.mjs','pipeline/petclinic-workbench/p02-probe-entry.py','scripts/run_p02_f03.mjs','pipeline/p02/static-context.mjs','pipeline/p03/static-context.mjs'];

export function owned(name,id,identity,kind){
 ensure(name.startsWith('pcwb-'+id+'-')&&(kind==='network'?identity.Labels:identity.Config?.Labels)?.[OWNER]===id,'Refuse operation on foreign resource');
}
export async function runTechnical(caseId,{onProgress=()=>{}}={}){
 ensure(Object.hasOwn(CASES,caseId),'Unsupported case');const id=new Date().toISOString().replace(/[-:.]/g,'').toLowerCase()+'-'+randomUUID().slice(0,8);
 const directory=resolve(OUT,id);await mkdir(directory,{recursive:true});const resources=[],cleanup=[],events=[],codeHashes={};let failure=null,profile,view;
 async function event(stage,state,message){const row={sequence:events.length,utc:new Date().toISOString(),stage,state,message};await write(directory,'events/'+String(events.length).padStart(3,'0')+'.json',row);events.push(row);onProgress({...row,run_id:id});}
 const mount=(source,target,readonly=true)=>['--mount','type=bind,source='+resolve(directory,source)+',target='+target+(readonly?',readonly':'')];
 async function remove(resource,stage){
  const inspected=await command(directory,stage+'-inspect','docker',resource.kind==='network'?['network','inspect',resource.name]:['inspect',resource.name],{allowFailure:true});
  if(inspected.code===1&&/No such (?:object|container|network)/i.test(inspected.stderr)){resource.removed=true;return{name:resource.name,already_absent:true};}
  ensure(inspected.code===0,'Cannot inspect cleanup target');owned(resource.name,id,JSON.parse(inspected.stdout)[0],resource.kind);
  await command(directory,stage+'-remove','docker',resource.kind==='network'?['network','rm',resource.name]:['rm','--force','--volumes',resource.name]);resource.removed=true;return{name:resource.name,removed:true};
 }
 async function python(stage,network,extra,args){const resource={kind:'container',name:'pcwb-'+id+'-'+stage};resources.push(resource);
  return command(directory,stage,'docker',['run','--rm','--pull','never','--name',resource.name,'--label',OWNER+'='+id,'--network',network,
   '--read-only','--cap-drop','ALL','--security-opt','no-new-privileges','--tmpfs','/tmp:rw,nosuid,nodev,size=128m',...extra,PYTHON_IMAGE,...args],{timeout:180000});
 }
 async function probe(action,snapshot,network){const p03=caseId==='P03',output=action==='extract'?'artifacts':'database';
  await python(action+'-'+snapshot,network,[...mount('input','/input'),...mount('implementation','/implementation'),...mount('tools/core.py','/probe-core.py'),
   ...mount(p03?'tools/p03.py':'tools/p02-entry.py','/probe.py'),...mount(output,'/output',false),...(action==='graph'?mount('artifacts','/artifacts'):[])],
   ['python','-B','/probe.py',action,'--snapshot',snapshot,'--output','/output/'+snapshot]);
 }
 try{
  await event('input','running','Đối chiếu input, quyền kỹ thuật và code đã kiểm');profile=await loadProfile(caseId);
  for(const file of CODE){const bytes=await safeRead(ROOT,file);codeHashes[file]=hash(bytes);await write(directory,'tooling/'+file,bytes);}
  for(const name of profile.native.members.keys())if(name.startsWith('input/')||['implementation/src/parser.py','implementation/src/neo4j_importer.py'].includes(name))await write(directory,name,await profile.native.read(name));
  await write(directory,'tools/core.py',await profile.native.read('tooling/pipeline/p02/offline-method-probe.py'));
  if(caseId==='P03')await write(directory,'tools/p03.py',await profile.native.read('tooling/pipeline/p03/native-offline-probe.py'));
  else await write(directory,'tools/p02-entry.py',await safeRead(ROOT,'pipeline/petclinic-workbench/p02-probe-entry.py'));
  const lexicalPack=lexical(profile);ensure(lexicalPack.status==='prepared_no_inference','Mandatory source/patch do not fit');
  await write(directory,'context/lexical/selection.json',lexicalPack);await write(directory,'context/lexical/context.txt',lexicalPack.context);
  await write(directory,'context/input/BASE.json',profile.base);await write(directory,'context/input/proposed.patch',profile.base.patch.text);
  await write(directory,'PROVENANCE.json',{schema:'petclinic-workbench-run/1',case_id:caseId,source_commit:profile.input.source_commit,checked_input_manifest:profile.config.manifest,
   receipt_sha256:profile.config.receipt,parser_sha256:profile.config.parser,code_sha256:codeHashes,lexical_prepared_before_extraction:true,labels_read:false,model_calls:0,scoring:false,mutated_graph_diagnostic_only:true});
  await event('input','complete','Input và byte code đúng pin; lexical context đã chuẩn bị trước graph');
  await event('parser','running','Chạy parser mới cho baseline và mutated');
  await command(directory,'docker-version','docker',['info','--format','{{.ServerVersion}} {{.OSType}}']);
  for(const[key,image]of [['python',PYTHON_IMAGE],['neo4j',NEO4J_IMAGE]])await command(directory,key+'-image','docker',['image','inspect',image,'--format','{{.Id}}']);
  await mkdir(resolve(directory,'artifacts'));await mkdir(resolve(directory,'database'));
  for(const snapshot of ['baseline','mutated'])await probe('extract',snapshot,'none');
  await event('parser','complete','Hai snapshot đã trích xuất mới, không dùng graph lưu sẵn');
  await event('neo4j','running','Tạo hai database mới, kiểm import/parity/idempotence và truy vấn');
  const network={kind:'network',name:'pcwb-'+id+'-network'};resources.push(network);
  await command(directory,'network-create','docker',['network','create','--internal','--label',OWNER+'='+id,network.name]);
  const net=JSON.parse((await command(directory,'network-identity','docker',['network','inspect',network.name])).stdout)[0];ensure(net.Internal===true,'Network must be internal');
  for(const snapshot of ['baseline','mutated']){
   const db={kind:'container',name:'pcwb-'+id+'-'+snapshot+'-db'};resources.push(db);
   await command(directory,'db-'+snapshot+'-start','docker',['run','-d','--pull','never','--name',db.name,'--label',OWNER+'='+id,'--network',network.name,'--network-alias','database',
    '--tmpfs','/data:rw,nosuid,nodev,size=2g','--tmpfs','/logs:rw,nosuid,nodev,size=64m','--env','NEO4J_AUTH=none','--env','NEO4J_server_memory_heap_initial__size=128m',
    '--env','NEO4J_server_memory_heap_max__size=512m','--env','NEO4J_server_memory_pagecache_size=64m',NEO4J_IMAGE]);
   const identity=JSON.parse((await command(directory,'db-'+snapshot+'-identity','docker',['inspect',db.name])).stdout)[0];owned(db.name,id,identity,'container');
   ensure(!Object.keys(identity.HostConfig.PortBindings??{}).length&&identity.Mounts.every(m=>m.Type!=='volume'),'Unexpected port/volume');
   try{await probe('graph',snapshot,network.name);}finally{
    await command(directory,'db-'+snapshot+'-logs','docker',['logs',db.name],{allowFailure:true});cleanup.push(await remove(db,'db-'+snapshot+'-cleanup'));
   }
  }
  await event('neo4j','complete','Full-property parity và import lặp đạt trên hai database mới');
  await event('retrieval','complete','Đã truy ngược 1/2/3 hop từ seed, lưu query/witness/source chunks');
  await event('context','running','Ghép baseline source và proposed patch với kết quả truy xuất mới');
  const read=name=>safeRead(directory,name),j=async name=>decode(await read(name));
  const previews=[{id:'lexical',pack:lexicalPack},...graphPreviews(profile,await j('artifacts/baseline/graph.native.json'),await j('database/baseline/direct.retrieval.json'),await j('artifacts/baseline/extraction.json'))];
  for(const{id,pack}of previews.filter(p=>p.id!=='lexical')){await write(directory,'context/'+id+'/selection.json',pack);await write(directory,'context/'+id+'/context.txt',pack.context);}
  view=await makeView(profile,{read,mode:'fresh',runId:id,manifestSha:null,previews});
  await event('context','complete','Bảy context previews đã kiểm source/edge/quote, chưa gọi LLM');
 }catch(error){failure=error;await write(directory,'FAILURE.json',{message:error.message,case_id:caseId,model_calls:0});const activeStage=[...events].reverse().find(e=>e.state==='running')?.stage??'input';await event(activeStage,'failed',error.message);}
 finally{
  for(const[i,r]of [...resources].reverse().entries())if(!r.removed)try{cleanup.push(await remove(r,'cleanup-'+i));}catch(error){cleanup.push({name:r.name,error:error.message});failure??=error;}
  try{if(resources.length){for(const[k,args]of [['containers',['ps','-a','--filter','label='+OWNER+'='+id,'--format','{{.Names}}']],['networks',['network','ls','--filter','label='+OWNER+'='+id,'--format','{{.Name}}']]]){const result=await command(directory,'final-owned-'+k,'docker',args);ensure(!result.stdout.trim(),'Resources remain: '+k);}}}catch(error){failure??=error;}
  let preserved=false;try{if(profile){await profile.native.preserved();await profile.context.preserved();for(const[file,h]of Object.entries(codeHashes))ensure(hash(await readFile(resolve(ROOT,file)))===h,'Integration code changed');preserved=true;}}catch(error){failure??=error;}
  await write(directory,'PRESERVATION.json',{selected_original_inputs_and_code_unchanged:preserved});
  await write(directory,'CLEANUP.json',{complete:cleanup.every(r=>!r.error),resources:cleanup});
  await write(directory,'RESULT.json',{case_id:caseId,status:failure?'failed':'technical_pipeline_completed_no_llm',model_calls:0,embedding_inference:false,official_scoring:false,labels_read:false,error:failure?.message??null});
  if(view&&!failure)await write(directory,'VIEW.json',view);
  await event('cleanup',failure?'failed':'complete',failure?'Lượt kiểm lỗi, giữ log và kết quả dọn tài nguyên':'Đã dọn tài nguyên sandbox; giữ đầy đủ bằng chứng');
  await seal(directory);
 }
 if(failure)throw Error(failure.message+'; retained '+directory);
 return{directory,run_id:id,manifest_sha256:hash(await readFile(resolve(directory,'SHA256SUMS.txt'))),view:{...view,manifest_sha256:hash(await readFile(resolve(directory,'SHA256SUMS.txt')))}};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{ensure(process.argv.length===4&&process.argv[2]==='--case','Usage: --case P02|P03');const result=await runTechnical(process.argv[3],{onProgress:p=>console.log(JSON.stringify(p))});console.log(JSON.stringify({directory:result.directory,manifest_sha256:result.manifest_sha256},null,2));}
 catch(error){console.error(error.message);process.exitCode=1;}
}
