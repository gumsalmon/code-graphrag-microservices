// Technical presentation/integration only. Native schemas and old pins stay unchanged.
import {readFile,lstat,realpath} from 'node:fs/promises';
import {resolve,relative,isAbsolute,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {prepareContext as p02} from '../p02/static-context.mjs';
import {prepareContext as p03} from '../p03/static-context.mjs';
export const ROOT=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
export const hash=b=>createHash('sha256').update(b).digest('hex');
export const ensure=(ok,message)=>{if(!ok)throw Error(message);};
export const CASES=Object.freeze({
 P02:{title:'Tham số truy vấn tùy chọn',change:'Visits thêm includeDetails, mặc định false; consumer giữ nguyên.',native:'p02-native',context:'p02-context',manifest:'42e48fbf04beb48bf79ff84812d4476c05f5286056a19621fdf86b9d0945b978',contextManifest:'4ef4d1ced6f18c42a26bfeb788c72df97a15e61c9d1156d34d941e5d165fd878',parser:'f46fdf123ab156b7d3f3a03ced679dd581e10fbbb6ca28d64140147a1d6eeeb0',receipt:'a62b36183102023fd9d6f51228e782c5e41375493cfba5acba69bcb44cda7e58'},
 P03:{title:'Đổi hợp đồng phản hồi',change:'Customers đổi khóa pets thành animals; consumer giữ nguyên.',native:'p03-native',context:'p03-context',manifest:'baf4cccca80ca14586cc13141feabb6bd24bdde72a13cd3a9905e87f25c5b636',contextManifest:'0c6e5219c74c2164143d8f519d7f07f9a9110264035166da12998909ded9153c',parser:'75e5d0fa0b2e958fb8a6604516e95dd24e65905bb6617b3820112d0270438005',receipt:'b73e4dd44a1cbd9ffe05d148d2c0742f4ab685cb4c7a4cac7b949ed4d429ce20'}
});
export const IMPORTER='93c20bd93e6dd5997043b4e4806aa5df7523426b4a82e6607b694934e5d4d7d3';
export const decode=b=>JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b));
export const safe=name=>typeof name==='string'&&/^[A-Za-z0-9_.@/-]+$/.test(name)&&!name.startsWith('/')&&name.split('/').every(p=>p&&p!=='.'&&p!=='..');
export async function safeRead(root,name){
 ensure(safe(name),'Unsafe member');const base=await realpath(root),path=resolve(root,name),actual=await realpath(path),rel=relative(base,actual);
 ensure(rel&&!rel.startsWith('..')&&!isAbsolute(rel)&&!(await lstat(path)).isSymbolicLink()&&(await lstat(path)).isFile(),'Unsafe file binding');return readFile(path);
}
export async function checkedReader(root,expected){
 const manifest=await safeRead(root,'SHA256SUMS.txt');ensure(hash(manifest)===expected,'Pinned manifest differs');
 const members=new Map();for(const line of manifest.toString('utf8').trim().split(/\r?\n/)){
  const m=/^([a-f0-9]{64})  (.+)$/.exec(line);ensure(m&&safe(m[2])&&!members.has(m[2]),'Invalid manifest');members.set(m[2],m[1]);
 }
 const readLog=new Map();async function read(name){ensure(members.has(name),'Unlisted member: '+name);const b=await safeRead(root,name);ensure(hash(b)===members.get(name),'Changed member: '+name);readLog.set(name,hash(b));return b;}
 return{manifest,members,read,readLog,async preserved(){for(const[name,h]of readLog)ensure(hash(await safeRead(root,name))===h,'Input changed: '+name);return true;}};
}
export async function loadProfile(caseId,{root=ROOT}={}){
 ensure(Object.hasOwn(CASES,caseId),'Unsupported case');const config=CASES[caseId],base=resolve(root,'evidence/petclinic-20261105');
 const native=await checkedReader(resolve(base,config.native),config.manifest),context=await checkedReader(resolve(base,config.context),config.contextManifest);
 const input=decode(await native.read('input/INPUT.json')),receiptRaw=await native.read('input/receipt.json'),receipt=decode(receiptRaw);
 ensure(hash(receiptRaw)===config.receipt&&input.receipt_sha256===config.receipt&&input.case===caseId&&receipt.case===caseId&&receipt.status==='ready_for_offline_integration','Receipt differs');
 ensure(!receipt.model_calls_authorized&&!receipt.official_scoring_authorized&&!receipt.labels_or_annotation_notes_included&&!input.model_calls&&!input.label_or_annotation_notes_paths_included,'Receipt scope differs');
 ensure(hash(await native.read('input/D20.json'))===receipt.authority_sha256,'D20 differs');
 if(caseId==='P03')ensure(hash(await native.read('input/D19.json'))===receipt.input_decision_sha256,'D19 differs');
 ensure(hash(await native.read('implementation/src/parser.py'))===config.parser&&hash(await native.read('implementation/src/neo4j_importer.py'))===IMPORTER,'Implementation differs');
 const sourceBase=decode(await context.read('input/BASE.json'));
 ensure(sourceBase.case_id===caseId&&sourceBase.source_commit===input.source_commit&&sourceBase.patch.sha256===receipt.case_inputs.patch_sha256,'Baseline context binding differs');
 const patch=await context.read('input/proposed.patch');ensure(hash(patch)===sourceBase.patch.sha256&&patch.toString('utf8')===sourceBase.patch.text,'Patch differs');
 const sourceSnapshots={baseline:[],mutated:[]};
 for(const snapshot of ['baseline','mutated'])for(const row of input.snapshots[snapshot]){
  const bytes=await native.read('input/'+snapshot+'/'+row.file);ensure(hash(bytes)===row.sha256,'Input source differs');
  sourceSnapshots[snapshot].push({...row,text:bytes.toString('utf8')});
  if(snapshot==='baseline'){const b=sourceBase.sources.find(s=>s.file===row.file);ensure(b&&hash(bytes)===b.sha256&&bytes.toString('utf8')===b.text,'Baseline source mismatch');}
 }
 return{caseId,config,input,receipt,base:sourceBase,sourceSnapshots,native,context,root,prepare:caseId==='P02'?p02:p03};
}
export function lexical(profile){return profile.prepare(profile.base,{mode:'lexical',depth:null,top_k:2,byte_limit:32768});}
export function graphPreviews(profile,graph,retrieval,extraction){
 const data={graph,retrieval,source_map:extraction.native_source_map},packs=[];
 for(const mode of ['graph','combined'])for(const depth of [1,2,3]){const id=mode+'-h'+depth,pack=profile.prepare(profile.base,{mode,depth,top_k:2,byte_limit:32768},data);ensure(pack.status==='prepared_no_inference','Context overflow: '+id);packs.push({id,pack});}return packs;
}
export function checkSnapshot(profile,snapshot,graph,extraction,retrieval,parity,direct,cypher){
 ensure(extraction.case===profile.caseId&&extraction.snapshot===snapshot&&extraction.code['parser.py']===profile.config.parser&&extraction.code['neo4j_importer.py']===IMPORTER,'Extraction identity differs');
 ensure(extraction.receipt_sha256===profile.config.receipt&&extraction.annotation_inputs_read===false&&extraction.model_calls===0&&extraction.score_computed===false,'Extraction scope differs');
 ensure(graph.metadata.snapshot_kind===snapshot&&graph.metadata.commit_sha===profile.input.source_commit&&graph.metadata.patch_id===(snapshot==='mutated'?(profile.input.patch_id??profile.input.patch_sha256):null),'Graph snapshot differs');
 ensure(parity.full_node_property_parity&&parity.direct_idempotent&&parity.cypher_idempotent&&Object.values(parity.checks).every(v=>v===true),'Parity incomplete');
 ensure(JSON.stringify(direct)===JSON.stringify(cypher),'Full DB property parity differs');
 ensure(retrieval.snapshot===snapshot&&retrieval.graph_reachability_only===true&&!retrieval.embedding_or_model_inference&&!retrieval.score_computed,'Retrieval scope differs');
 const nodes=new Map(graph.nodes.map(n=>[n.id,n]));ensure(nodes.size===graph.nodes.length&&nodes.has(profile.input.seed_ids[snapshot]),'Node/seed identity differs');
 for(const e of graph.edges)ensure(nodes.has(e.source_id)&&nodes.has(e.target_id),'Dangling edge');
 const sources=new Map(profile.sourceSnapshots[snapshot].map(r=>[r.file,r]));
 const lines=text=>text.match(/[^\n]*\n|[^\n]+$/g)??[];
 for(const n of graph.nodes){const file=extraction.native_source_map[n.file];ensure(sources.has(file)&&n.line_start>=1&&n.line_end>=n.line_start&&n.line_end<=lines(sources.get(file).text).length,'Native source binding differs');}
 ensure(retrieval.plans.length===3&&new Set(retrieval.plans.map(p=>p.depth_limit)).size===3,'Depth plans incomplete');
 for(const plan of retrieval.plans){
  ensure([1,2,3].includes(plan.depth_limit)&&plan.parameters.seed===profile.input.seed_ids[snapshot]&&plan.not_an_impact_label===true,'Retrieval plan differs');
  for(const row of plan.paths){ensure(row.id!==plan.parameters.seed&&row.witness_ids[0]===row.id&&row.witness_ids.at(-1)===plan.parameters.seed&&row.logical_hop===row.witness_ids.length-1&&row.logical_hop<=plan.depth_limit,'Wrong witness');
   ensure(row.witness_ids.every(id=>nodes.has(id))&&row.relation_types.length===row.logical_hop,'Unknown witness node');
   for(let i=0;i<row.logical_hop;i++)ensure(graph.edges.some(e=>e.source_id===row.witness_ids[i]&&e.target_id===row.witness_ids[i+1]&&e.type===row.relation_types[i]&&e.resolution_status==='RESOLVED'),'Invented witness edge');
  }
  for(const chunk of plan.chunks){const s=sources.get(chunk.file),node=nodes.get(chunk.id);ensure(s&&node&&chunk.file===extraction.native_source_map[node.file]&&chunk.source_sha256===s.sha256&&chunk.line_start===node.line_start&&chunk.line_end===node.line_end,'Retrieval chunk binding differs');const excerpt=lines(s.text).slice(chunk.line_start-1,chunk.line_end).join('');ensure(excerpt===chunk.excerpt&&hash(Buffer.from(excerpt))===chunk.excerpt_sha256,'Retrieval chunk bytes differ');}
 }
}
export async function makeView(profile,{read,mode,runId,manifestSha,previews}){
 const snapshots={};for(const snapshot of ['baseline','mutated']){
  const j=async name=>decode(await read(name)),graph=await j('artifacts/'+snapshot+'/graph.native.json'),extraction=await j('artifacts/'+snapshot+'/extraction.json');
  const retrieval=await j('database/'+snapshot+'/direct.retrieval.json'),parity=await j('database/'+snapshot+'/parity.json');
  checkSnapshot(profile,snapshot,graph,extraction,retrieval,parity,await j('database/'+snapshot+'/direct.first.json'),await j('database/'+snapshot+'/cypher.first.json'));
  const sources=profile.sourceSnapshots[snapshot];
  snapshots[snapshot]={...graph,nodes:graph.nodes.map(n=>({...n,source_file:extraction.native_source_map[n.file]})),seed_id:extraction.seed_id,sources,retrieval,parity};
 }
 return{schema:'petclinic-technical-workbench-view/1',case_id:profile.caseId,title:profile.config.title,change:profile.config.change,mode,run_id:runId,manifest_sha256:manifestSha,
  source_commit:profile.input.source_commit,parser_sha256:profile.config.parser,patch:profile.base.patch,snapshots,previews,
  status:'technical_evidence_not_impact_prediction',model:{status:'not_run',calls:0},official_scoring:false,labels_read:false,
  limitations:['Các đường gọi là phụ thuộc cấu trúc; chưa chứng minh tác động hành vi hoặc nhu cầu sửa mã.','Context dùng BM25 và graph, chưa chạy dense/vector retrieval hoặc LLM ở P02/P03.','Context chỉ dùng baseline và proposed patch; mutated graph dùng kiểm kỹ thuật.','Record accessor, nested IDs và serialization/dataflow còn giới hạn; thiếu node không phải nhãn âm.']};
}
export async function recordedView(caseId,options){
 const p=await loadProfile(caseId,options),previews=[];
 for(const id of ['lexical','graph-h1','graph-h2','graph-h3','combined-h1','combined-h2','combined-h3'])previews.push({id,pack:decode(await p.context.read(id+'/selection.json'))});
 return makeView(p,{read:p.native.read,mode:'recorded',runId:p.config.native+'-published-2026-11-05',manifestSha:p.config.manifest,previews});
}
