import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,relative,resolve,sep} from 'node:path';
import {recordedView,loadProfile,checkSnapshot,checkedReader,safeRead,hash,decode,lexical,graphPreviews} from './core.mjs';
import {owned,OWNER} from './runner.mjs';
for(const id of ['P02','P03']){
 test(id+' presentation binds exact reviewed source/code and distinguishes saved results from predictions',async()=>{
  const view=await recordedView(id);assert.equal(view.mode,'recorded');assert.equal(view.model.status,'not_run');assert.equal(view.model.calls,0);assert.equal(view.labels_read,false);assert.equal(view.previews.length,7);
  for(const snap of Object.values(view.snapshots)){assert.ok(snap.nodes.some(n=>n.id===snap.seed_id));assert.ok(snap.nodes.every(n=>snap.sources.some(s=>s.file===n.source_file)));assert.ok(snap.retrieval.plans.every(p=>p.not_an_impact_label));}
 });
 test(id+' refuses changed snapshot/code, false parity, invented witness and source-chunk tampering',async()=>{
  const profile=await loadProfile(id),j=async n=>decode(await profile.native.read(n));
  const originals=await Promise.all(['artifacts/baseline/graph.native.json','artifacts/baseline/extraction.json','database/baseline/direct.retrieval.json','database/baseline/parity.json','database/baseline/direct.first.json','database/baseline/cypher.first.json'].map(j));
  assert.doesNotThrow(()=>checkSnapshot(profile,'baseline',...originals));
  for(const edit of [v=>v[0].metadata.snapshot_kind='mutated',v=>v[1].code['parser.py']='0'.repeat(64),v=>v[2].plans[0].paths[0].witness_ids[1]='invented',v=>v[2].plans[0].chunks[0].excerpt+=' changed',v=>v[3].full_node_property_parity=false,v=>v[4].nodes.pop(),v=>v[2].plans.pop()]){
   const changed=structuredClone(originals);edit(changed);assert.throws(()=>checkSnapshot(profile,'baseline',...changed));
  }
 });
 test(id+' re-packs context from baseline only and retains the byte budget',async()=>{
  const p=await loadProfile(id),j=async n=>decode(await p.native.read(n));const l=lexical(p),g=graphPreviews(p,await j('artifacts/baseline/graph.native.json'),await j('database/baseline/direct.retrieval.json'),await j('artifacts/baseline/extraction.json'));
  for(const{id,pack}of [{id:'lexical',pack:l},...g]){const old=decode(await p.context.read(id+'/selection.json'));assert.equal(pack.context_sha256,old.context_sha256);assert.ok(pack.context_bytes<=32768);assert.equal(pack.model_calls,0);assert.equal(pack.impact_assessments_created,false);}
 });
}
test('only P02/P03 are supported; labels/other inputs cannot be selected through a path',async()=>{
 for(const value of ['P01','P04','../tasks','P03; echo bad',null])await assert.rejects(loadProfile(value),/Unsupported case/);
});
test('manifest, member hash and traversal are checked without changing original files',async()=>{
 const root=await mkdtemp(join(tmpdir(),'pcwb-synthetic-'));
 try{const data=Buffer.from('synthetic-source'),manifest=Buffer.from(hash(data)+'  source.txt\n');await writeFile(join(root,'source.txt'),data);await writeFile(join(root,'SHA256SUMS.txt'),manifest);
  const reader=await checkedReader(root,hash(manifest));assert.deepEqual(await reader.read('source.txt'),data);
  await assert.rejects(reader.read('unlisted.txt'),/Unlisted/);await assert.rejects(safeRead(root,'../source.txt'),/Unsafe/);await assert.rejects(safeRead(root,'/source.txt'),/Unsafe/);
  await writeFile(join(root,'source.txt'),'changed');await assert.rejects(reader.read('source.txt'),/Changed member/);await assert.rejects(reader.preserved(),/Input changed/);await assert.rejects(checkedReader(root,'0'.repeat(64)),/Pinned manifest/);
 }finally{const rel=relative(resolve(tmpdir()),resolve(root));assert.ok(rel.startsWith('pcwb-synthetic-')&&!rel.includes(sep),'Refuse cleanup outside the created temporary test directory');await rm(root,{recursive:true});}
});
test('cleanup refuses foreign containers or networks even if a name is plausible',()=>{
 assert.doesNotThrow(()=>owned('pcwb-synthetic-db','synthetic',{Config:{Labels:{[OWNER]:'synthetic'}}},'container'));
 for(const [name,identity,kind]of [['unrelated',{Config:{Labels:{[OWNER]:'synthetic'}}},'container'],['pcwb-synthetic-db',{Config:{Labels:{[OWNER]:'other'}}},'container'],['pcwb-synthetic-network',{Labels:{[OWNER]:'other'}},'network']])assert.throws(()=>owned(name,'synthetic',identity,kind),/foreign/);
});
