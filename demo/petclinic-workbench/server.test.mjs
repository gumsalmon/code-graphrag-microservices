import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {createWorkbenchServer} from './server.mjs';
async function listen(options){const server=createWorkbenchServer(options);await new Promise(done=>server.listen(0,'127.0.0.1',done));return{server,url:'http://127.0.0.1:'+server.address().port};}
test('read-only default serves only selected assets and refuses execution or repository paths',async()=>{
 const{server,url}=await listen({load:async id=>({case_id:id,synthetic:true})});
 try{assert.equal((await fetch(url)).status,200);assert.equal((await fetch(url+'/api/cases/P03')).status,200);
  for(const path of ['/PROJECT_CONTEXT.md','/.git/config','/handoff-out/key.clixml','/api/cases/P04'])assert.equal((await fetch(url+path)).status,404);
  const bootstrap=await(await fetch(url+'/api/bootstrap')).json();assert.equal(bootstrap.run_enabled,false);
  assert.equal((await fetch(url+'/api/runs',{method:'POST',body:'{}'})).status,403);
  const head=await fetch(url,{method:'HEAD'});assert.equal(await head.text(),'');assert.ok(head.headers.get('content-security-policy').includes("frame-ancestors 'none'"));
 }finally{await server.closeWorkbench();}
});
test('live endpoint checks host, origin, request token, content type and case-only payload',async()=>{
 let calls=0;const{server,url}=await listen({allowRun:true,run:async()=>{calls++;return{view:{synthetic:true}};}});
 try{const b=await(await fetch(url+'/api/bootstrap')).json(),headers={'Content-Type':'application/json','X-Workbench-Token':b.request_token};
  const spoofed=await new Promise((done,reject)=>{const req=http.get(url+'/api/bootstrap',{headers:{Host:'attacker.invalid'}},response=>{response.resume();done(response.statusCode);});req.on('error',reject);});assert.equal(spoofed,403);
  assert.equal((await fetch(url+'/api/runs',{method:'POST',headers:{...headers,Origin:'https://attacker.invalid'},body:'{"case_id":"P03"}'})).status,403);
  assert.equal((await fetch(url+'/api/runs',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"case_id":"P03"}'})).status,403);
  assert.equal((await fetch(url+'/api/runs',{method:'POST',headers:{'X-Workbench-Token':b.request_token},body:'{}'})).status,415);
  for(const data of [{case_id:'P04'},{case_id:'P03',command:'arbitrary'},{case_id:'../P03'},null])assert.equal((await fetch(url+'/api/runs',{method:'POST',headers,body:JSON.stringify(data)})).status,400);
  assert.equal((await fetch(url+'/api/runs',{method:'POST',headers,body:'x'.repeat(1025)})).status,413);assert.equal(calls,0);
 }finally{await server.closeWorkbench();}
});
test('only one run is active; progress/completion and failures remain distinct',async()=>{
 let finish;const{server,url}=await listen({allowRun:true,run:async(id,{onProgress})=>{onProgress({stage:'parser',state:'running',synthetic:true});await new Promise(done=>finish=done);if(id==='P02')throw Error('synthetic runtime failure');return{run_id:'synthetic-run',manifest_sha256:'synthetic',view:{mode:'fresh',synthetic:true}};}});
 try{const b=await(await fetch(url+'/api/bootstrap')).json(),headers={'Content-Type':'application/json','X-Workbench-Token':b.request_token};
  for(const id of ['P03','P02']){const response=await fetch(url+'/api/runs',{method:'POST',headers,body:JSON.stringify({case_id:id})});assert.equal(response.status,202);const job=await response.json();
   assert.equal((await fetch(url+'/api/runs',{method:'POST',headers,body:'{"case_id":"P03"}'})).status,409);finish();let state;
   for(let attempt=0;attempt<20;attempt++){state=await(await fetch(url+'/api/jobs/'+job.job_id)).json();if(state.status!=='running')break;await new Promise(done=>setTimeout(done,5));}
   assert.equal(state.events[0].synthetic,true);assert.equal(state.status,id==='P03'?'completed':'failed');assert.equal(state.view?.mode??null,id==='P03'?'fresh':null);if(id==='P02')assert.match(state.error,/synthetic/);
  }
 }finally{if(finish)finish();await server.closeWorkbench();}
});
test('unified M8-M9 endpoints serve verified overview, 18 cases, allowlisted PNG charts, and block invalid paths',async()=>{
 const{server,url}=await listen({load:async id=>({case_id:id,synthetic:true})});
 try{
  const ovRes=await fetch(url+'/api/unified/overview');
  assert.equal(ovRes.status,200);
  const ov=await ovRes.json();
  assert.equal(ov.schema,'code-graphrag-workbench-overview/1');
  assert.equal(ov.cases.length,18);
  assert.equal(ov.charts.length,4);
  assert.ok(ov.tables.table2_main_comparison.rows.length>=9);

  const ob7Res=await fetch(url+'/api/unified/cases/OB-07');
  assert.equal(ob7Res.status,200);
  const ob7=await ob7Res.json();
  assert.equal(ob7.case_id,'OB-07');
  assert.equal(ob7.system,'online-boutique');
  assert.ok(ob7.proposed_patch.length>20);
  assert.equal(ob7.ground_truth.impacted_methods.length,7);

  const pc6Res=await fetch(url+'/api/unified/cases/PC-06');
  assert.equal(pc6Res.status,200);
  const pc6=await pc6Res.json();
  assert.equal(pc6.case_id,'PC-06');
  assert.equal(pc6.system,'petclinic');

  const pngRes=await fetch(url+'/api/unified/charts/fig1_multilevel_f1_and_containment.png');
  assert.equal(pngRes.status,200);
  assert.equal(pngRes.headers.get('content-type'),'image/png');
  const pngBytes=new Uint8Array(await pngRes.arrayBuffer());
  assert.deepEqual([...pngBytes.slice(0,4)],[0x89,0x50,0x4e,0x47]);

  const headPng=await fetch(url+'/api/unified/charts/fig2_hop_recall_decay.png',{method:'HEAD'});
  assert.equal(headPng.status,200);
  assert.equal(await headPng.text(),'');
  assert.ok(Number(headPng.headers.get('content-length'))>1000);

  for(const bad of ['/api/unified/cases/XX-99','/api/unified/cases/PC-10','/api/unified/cases/../PC-01','/api/unified/charts/evil.png','/api/unified/charts/../../AGENTS.md']){
   assert.equal((await fetch(url+bad)).status,404,'expected 404 for '+bad);
  }
  assert.equal((await fetch(url+'/api/unified/overview',{method:'POST',body:'{}'})).status,405);
 }finally{await server.closeWorkbench();}
});
