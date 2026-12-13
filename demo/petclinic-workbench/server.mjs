import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID,timingSafeEqual} from 'node:crypto';
import {CASES,recordedView} from '../../pipeline/petclinic-workbench/core.mjs';
import {runTechnical} from '../../pipeline/petclinic-workbench/runner.mjs';
import {ALLOWED_CHARTS,loadUnifiedCase,loadUnifiedOverview} from '../../pipeline/petclinic-workbench/unified_results.mjs';
const ASSETS=new Map([['/',['index.html','text/html']],['/index.html',['index.html','text/html']],['/app.js',['app.js','text/javascript']],['/app.css',['app.css','text/css']]]);
const HERE=dirname(fileURLToPath(import.meta.url));
const sameToken=(left,right)=>typeof left==='string'&&Buffer.byteLength(left)===Buffer.byteLength(right)&&timingSafeEqual(Buffer.from(left),Buffer.from(right));
export function createWorkbenchServer({allowRun=false,run=runTechnical,load=recordedView,unifiedOverview=loadUnifiedOverview,unifiedCase=loadUnifiedCase}={}){
 const token=randomUUID(),jobs=new Map();let active=null,closing=false;
 const server=http.createServer(async(req,res)=>{
  const send=(status,value)=>{const bytes=Buffer.from(typeof value==='string'?value:JSON.stringify(value));res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Content-Length':bytes.length});res.end(req.method==='HEAD'?undefined:bytes);};
  res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
  try{
   const port=server.address()?.port,hosts=['127.0.0.1:'+port,'localhost:'+port];
   if(!hosts.includes(req.headers.host))return send(403,{error:'Untrusted host'});
   if(req.headers.origin&&!hosts.some(h=>req.headers.origin==='http://'+h)||req.headers['sec-fetch-site']==='cross-site')return send(403,{error:'Cross-origin access refused'});
   const url=new URL(req.url,'http://127.0.0.1');
   if(url.pathname==='/favicon.ico'){res.writeHead(204);res.end();return;}
   if(ASSETS.has(url.pathname)&&['GET','HEAD'].includes(req.method)){const[name,type]=ASSETS.get(url.pathname),bytes=await readFile(resolve(HERE,name));res.writeHead(200,{'Content-Type':type+'; charset=utf-8','Content-Length':bytes.length});res.end(req.method==='HEAD'?undefined:bytes);return;}
   if(req.method==='GET'&&url.pathname==='/api/bootstrap')return send(200,{cases:Object.entries(CASES).map(([id,c])=>({id,title:c.title})),run_enabled:allowRun,request_token:token});
   const selected=/^\/api\/cases\/(P02|P03)$/.exec(url.pathname);
   if(req.method==='GET'&&selected)return send(200,await load(selected[1]));
   if(['GET','HEAD'].includes(req.method)&&url.pathname==='/api/unified/overview')return send(200,await unifiedOverview());
   const unifiedCaseMatch=/^\/api\/unified\/cases\/((?:PC|OB)-0[1-9])$/.exec(url.pathname);
   if(['GET','HEAD'].includes(req.method)&&unifiedCaseMatch){const item=await unifiedCase(unifiedCaseMatch[1]);return item?send(200,item):send(404,{error:'Unified case not found'});}
   const chartMatch=/^\/api\/unified\/charts\/([a-z0-9_]+\.png)$/.exec(url.pathname);
   if(['GET','HEAD'].includes(req.method)&&chartMatch&&ALLOWED_CHARTS.has(chartMatch[1])){const bytes=await readFile(ALLOWED_CHARTS.get(chartMatch[1]));res.writeHead(200,{'Content-Type':'image/png','Content-Length':bytes.length});res.end(req.method==='HEAD'?undefined:bytes);return;}
   if(req.method==='POST'&&url.pathname==='/api/runs'){
    if(!allowRun||closing)return send(403,{error:'Server is read-only or closing'});
    if(!sameToken(req.headers['x-workbench-token'],token))return send(403,{error:'Request token required'});
    if(req.headers['content-type']!=='application/json')return send(415,{error:'JSON required'});
    if(active)return send(409,{error:'A technical run is already active'});
    const chunks=[];let size=0;
    for await(const b of req){size+=b.length;if(size>1024)return send(413,{error:'Request too large'});chunks.push(b);}
    let data;try{data=JSON.parse(Buffer.concat(chunks));}catch{return send(400,{error:'Invalid JSON'});}
    if(!data||Object.keys(data).join('|')!=='case_id'||!Object.hasOwn(CASES,data.case_id))return send(400,{error:'Only case_id P02 or P03 is accepted'});
    // Recheck after asynchronous body read: simultaneous requests cannot start two jobs.
    if(active)return send(409,{error:'A technical run is already active'});
    const job={id:randomUUID(),case_id:data.case_id,status:'running',events:[],view:null,error:null};jobs.set(job.id,job);active=job;
    job.promise=Promise.resolve().then(()=>run(job.case_id,{onProgress:event=>job.events.push(event)})).then(result=>{
     job.status='completed';job.view=result.view;job.run_id=result.run_id;job.manifest_sha256=result.manifest_sha256;
    }).catch(error=>{job.status='failed';job.error=error.message;}).finally(()=>{if(active===job)active=null;});
    while(jobs.size>20)jobs.delete(jobs.keys().next().value);
    return send(202,{job_id:job.id,case_id:job.case_id});
   }
   const jobPath=/^\/api\/jobs\/([0-9a-f-]{36})$/.exec(url.pathname);
   if(req.method==='GET'&&jobPath){const job=jobs.get(jobPath[1]);if(!job)return send(404,{error:'Unknown job'});const{promise,...publicJob}=job;return send(200,publicJob);}
   send(req.method==='GET'||req.method==='HEAD'?404:405,{error:'Route not available'});
  }catch(error){if(!res.headersSent)send(500,{error:error.message});else res.end();}
 });
 server.requestTimeout=15000;
 server.closeWorkbench=async()=>{closing=true;const pending=active?.promise;await new Promise(done=>server.close(done));if(pending)await pending;};
 return server;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const args=process.argv.slice(2),allowRun=args.includes('--allow-run'),rest=args.filter(a=>a!=='--allow-run');
 const port=rest.length===2&&rest[0]==='--port'?Number(rest[1]):rest.length===0?8790:NaN;
 if(!Number.isInteger(port)||port<1024||port>65535)throw Error('Usage: [--allow-run] [--port 8790]');
 const server=createWorkbenchServer({allowRun});server.on('error',e=>{console.error(e.message);process.exitCode=1;});
 server.listen(port,'127.0.0.1',()=>console.log('PetClinic technical workbench: http://127.0.0.1:'+port+'; '+(allowRun?'fresh technical runs enabled':'read-only')));
 for(const sig of ['SIGINT','SIGTERM'])process.once(sig,()=>server.closeWorkbench());
}
