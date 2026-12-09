/* No evaluation labels, model execution or arbitrary file/command input. */
(() => {
 const $=id=>document.getElementById(id),el=(tag,text,className)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(className)n.className=className;return n;};
 let bootstrap=null,view=null,selected=null,running=false,events=[];
 const status=(text,error=false)=>{$('status').textContent=text;$('status').classList.toggle('error',error);};
 async function request(path,options){const response=await fetch(path,options);const data=await response.json();if(!response.ok)throw Error(data.error??'Request failed');return data;}
 function focusNode(id){selected=id;renderSource();renderGraph();}
 function current(){return view.snapshots[$('snapshot').value];}
 function renderSteps(){for(const n of document.querySelectorAll('#steps li')){n.className='';const event=events.filter(e=>e.stage===n.dataset.stage).at(-1);if(event)n.className=event.state;n.querySelector('small').textContent=event?({complete:'Đã kiểm',running:'Đang chạy',failed:'Lỗi'}[event.state]??event.state):view?.mode==='recorded'?'Bằng chứng đã lưu':'Chưa chạy';}}
 function renderGraph(){if(!view)return;const snap=current(),depth=Number($('depth').value),plan=snap.retrieval.plans.find(p=>p.depth_limit===depth),all=new Map(snap.nodes.map(n=>[n.id,n]));
  const hops=new Map([[snap.seed_id,0]]);for(const p of plan.paths)for(let i=0;i<p.witness_ids.length;i++)hops.set(p.witness_ids[i],Math.max(hops.get(p.witness_ids[i])??0,p.witness_ids.length-1-i));
  const ids=[...hops.keys()];$('graph').replaceChildren();
  const longest=plan.paths.filter(p=>!plan.paths.some(q=>q.witness_ids.length>p.witness_ids.length&&q.witness_ids.slice(-p.witness_ids.length).every((id,i)=>id===p.witness_ids[i])));
  for(const path of longest.length?longest.map(p=>p.witness_ids):[[snap.seed_id]]){const row=el('div',undefined,'witness');row.setAttribute('aria-label','Đường gọi có bằng chứng');
   path.forEach((id,i)=>{if(i){const arrow=el('span','→','arrow');arrow.dataset.source=path[i-1];arrow.dataset.target=id;row.append(arrow);}const node=all.get(id),button=el('button',undefined,'node'+(id===snap.seed_id?' seed':'')+(id===selected?' selected':''));button.dataset.node=id;
    button.append(el('strong',node.class_fqn.split('.').at(-1)+'.'+node.method_name+'('+node.parameter_types.join(',')+')'),el('small',node.service+(id===snap.seed_id?' · seed':' · '+hops.get(id)+' hop')));button.onclick=()=>focusNode(id);row.append(button);});$('graph').append(row);}
  $('path-count').textContent=new Set(plan.paths.map(p=>p.id)).size+' ứng viên trong graph · '+plan.paths.length+' đường gọi · chưa là impact set';
  const active=new Set(ids);$('edges').textContent=JSON.stringify({edges:snap.edges.filter(e=>active.has(e.source_id)&&active.has(e.target_id)),unresolved:snap.unresolved},null,2);
 }
 function renderSource(){if(!view)return;const snap=current(),node=snap.nodes.find(n=>n.id===selected);if(node)$('source-file').value=node.source_file;
  const source=snap.sources.find(s=>s.file===$('source-file').value)??snap.sources[0];$('source-name').textContent=source.file;
  const lines=source.text.match(/[^\n]*\n|[^\n]+$/g)??[];const first=node?.source_file===source.file?node.line_start:1,last=node?.source_file===source.file?node.line_end:lines.length;
  $('source').textContent=lines.slice(first-1,last).map((line,i)=>String(first+i).padStart(3)+'  '+line.replace(/\r?\n$/,'')).join('\n');$('source-span').textContent=first+'–'+last;
 }
 function renderContext(){if(!view)return;const pack=view.previews.find(p=>p.id===$('context').value).pack;$('context-text').textContent=pack.context;
  $('context-summary').textContent=pack.context_bytes.toLocaleString('vi-VN')+' byte / 32.768 byte · '+pack.selected_source_files.length+' file · chưa đo token hoặc gọi model';}
 function render(){if(!view)return;const snap=current();$('mode').textContent=view.mode==='fresh'?'KẾT QUẢ CHẠY MỚI':'BẰNG CHỨNG ĐÃ LƯU';$('case-label').textContent=view.case_id+' / PETCLINIC';$('case-title').textContent=view.title;$('change').textContent=view.change;
  $('stats').replaceChildren();for(const[value,label]of [[snap.nodes.length,'Method nodes'],[snap.edges.length,'Cạnh phụ thuộc'],[snap.parity.nodes,'Neo4j nodes'],[snap.unresolved.length,'Chưa phân giải']]){const n=el('div',undefined,'stat');n.append(el('strong',String(value)),el('span',label));$('stats').append(n);}
  $('source-file').replaceChildren(...snap.sources.map(s=>{const n=el('option',s.file.split('/').slice(-2).join('/'));n.value=s.file;return n;}));
  $('patch').textContent=view.patch.text;$('limits').replaceChildren(...view.limitations.map(t=>el('li',t)));$('provenance').textContent=JSON.stringify({run_id:view.run_id,mode:view.mode,manifest_sha256:view.manifest_sha256,source_commit:view.source_commit,parser_sha256:view.parser_sha256,model:view.model,official_scoring:view.official_scoring,labels_read:view.labels_read},null,2);
  $('inventory').replaceChildren(...snap.nodes.map(n=>{const b=el('button',n.id);b.onclick=()=>focusNode(n.id);return b;}));
  if(!snap.nodes.some(n=>n.id===selected))selected=snap.seed_id;renderGraph();renderSource();renderContext();renderSteps();$('download').disabled=false;
 }
 async function loadSaved(){try{$('saved').disabled=true;status('Đang kiểm source, manifest và kết quả đã lưu…');view=await request('/api/cases/'+$('case').value);selected=null;events=[];render();status('Đang xem bằng chứng đã lưu ngày 05/11. Chọn “Chạy kiểm tra mới” để thực thi lại trong sandbox.');}catch(e){status(e.message,true);}finally{$('saved').disabled=running;}}
 function controls(){for(const id of ['case','saved'])$(id).disabled=running;$('run').disabled=running||!bootstrap?.run_enabled;$('download').disabled=running||!view;}
 async function run(){if(running)return;running=true;events=[];renderSteps();controls();status('Đang khởi tạo lượt kiểm mới…');
  try{const job=await request('/api/runs',{method:'POST',headers:{'Content-Type':'application/json','X-Workbench-Token':bootstrap.request_token},body:JSON.stringify({case_id:$('case').value})});
   while(true){const state=await request('/api/jobs/'+job.job_id);events=state.events;renderSteps();$('events').textContent=events.map(e=>e.utc+' · '+e.stage+' · '+e.message).join('\n');
    if(state.status==='failed')throw Error(state.error);if(state.status==='completed'){view=state.view;selected=null;render();status('Lượt mới hoàn tất: parser → hai Neo4j mới → retrieval → context. Đã dọn sandbox; chưa chạy LLM.');break;}
    status(events.at(-1)?.message??'Đang chạy…');await new Promise(done=>setTimeout(done,1000));
   }
  }catch(e){status('Lượt mới thất bại: '+e.message+'. Bên dưới giữ kết quả trước đó: '+(view?.run_id??'chưa có')+'.',true);}finally{running=false;controls();}
 }
 $('case').onchange=loadSaved;$('saved').onclick=loadSaved;$('run').onclick=run;$('snapshot').onchange=()=>{selected=null;render();};$('depth').onchange=renderGraph;$('context').onchange=renderContext;$('source-file').onchange=()=>{selected=null;renderSource();renderGraph();};
 $('download').onclick=()=>{if(!view)return;const url=URL.createObjectURL(new Blob([JSON.stringify(view,null,2)],{type:'application/json'})),a=el('a');a.href=url;a.download=view.case_id+'-'+view.mode+'-technical-view.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
 request('/api/bootstrap').then(async data=>{bootstrap=data;controls();await loadSaved();if(!data.run_enabled)status('Chế độ chỉ xem: bằng chứng đã lưu. Hướng dẫn mở chế độ chạy mới nằm trong README.');}).catch(e=>status(e.message,true));
})();
