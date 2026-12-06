export async function mountAdminGgp({supabase,content,toast,esc,date}){
  const safe=esc||((v)=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])));
  const fmt=date||((v)=>v?new Date(v).toLocaleString("es-ES",{dateStyle:"short",timeStyle:"short"}):"—");
  if(!document.getElementById("ggp-admin-styles")){
    const style=document.createElement("style");style.id="ggp-admin-styles";style.textContent=
      ".ggpa-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin-bottom:14px}.ggpa-panel{padding:16px;border:1px solid #00c6ff30;border-radius:15px;background:linear-gradient(145deg,#0d2546,#081a35)}.ggpa-panel h3{font:800 23px Barlow Condensed, sans-serif;margin:0 0 12px}.ggpa-form{display:grid;gap:10px}.ggpa-form label{display:grid;gap:6px;color:#9aabc0;font-size:10px;font-weight:700}.ggpa-form input,.ggpa-form textarea,.ggpa-form select{width:100%;min-width:0;padding:10px 11px;border:1px solid #ffffff24;border-radius:9px;background:#050f20;color:#f5f7fb;font:11px Inter,sans-serif}.ggpa-form textarea{min-height:74px;resize:vertical}.ggpa-row{display:grid;grid-template-columns:1fr 1fr;gap:9px}.ggpa-actions{display:flex;gap:7px;flex-wrap:wrap}.ggpa-actions button,.ggpa-save{border:1px solid #00c6ff70;border-radius:8px;padding:8px 10px;background:#00c6ff15;color:#55dfff;font-size:10px;font-weight:800}.ggpa-actions .danger{border-color:#ff758070;background:#ff758012;color:#ff9da7}.ggpa-muted{color:#8da1b8;font-size:10px;line-height:1.5}.ggpa-stack{display:grid;gap:9px}.ggpa-item{padding:13px;border:1px solid #ffffff17;border-radius:12px;background:#07182e}.ggpa-item-head{display:flex;justify-content:space-between;gap:10px;align-items:flex-start}.ggpa-item strong{font-size:12px}.ggpa-item p{font-size:10px;color:#9aabc0;line-height:1.5;margin:7px 0}.ggpa-points{color:#44dfff;font-weight:800;font-size:11px}.ggpa-tabs{display:flex;gap:7px;overflow:auto;margin-bottom:12px}.ggpa-tabs button{white-space:nowrap;border:1px solid #ffffff20;border-radius:20px;background:#07182e;color:#aebed1;padding:8px 11px;font-size:10px;font-weight:800}.ggpa-tabs button.active{border-color:#00c6ff;color:#48dfff;background:#00c6ff16}.ggpa-empty{padding:18px;text-align:center;color:#8da1b8;font-size:11px;border:1px dashed #ffffff20;border-radius:12px}@media(max-width:620px){.ggpa-grid{grid-template-columns:1fr}.ggpa-panel{padding:13px}}";
    document.head.append(style);
  }
  let tab="missions", editingMission=null, editingReward=null;
  const localInput=value=>{
    if(!value)return "";
    const d=new Date(value);
    const pad=n=>String(n).padStart(2,"0");
    return d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate())+"T"+pad(d.getHours())+":"+pad(d.getMinutes());
  };
  const stateLabel={draft:"Borrador",published:"Publicada",closed:"Cerrada",submitted:"Por revisar",approved:"Aprobada",rejected:"Rechazada",pending:"Pendiente",fulfilled:"Entregada"};
  const panel='<div class="ggpa-tabs"><button data-tab="missions">Misiones</button><button data-tab="claims">Solicitudes</button><button data-tab="rewards">Recompensas</button><button data-tab="redemptions">Canjes</button><button data-tab="pass">Pase GGT</button></div><div id="ggpa-view"></div>';
  content.innerHTML=panel;
  const view=content.querySelector("#ggpa-view");
  const call=async(promise)=>{const {data,error}=await promise;if(error)throw error;return data;};
  function status(value){return '<span class="status">'+safe(stateLabel[value]||value)+'</span>';}
  function missionForm(m){
    return '<div class="ggpa-panel"><h3>'+(m?"EDITAR MISIÓN":"CREAR MISIÓN ESPECIAL")+'</h3><form class="ggpa-form" id="ggpa-mission-form">'+
      '<label>Título<input name="title" maxlength="90" required value="'+safe(m?.title||"")+'"></label>'+
      '<label>Descripción<textarea name="description" maxlength="1200" required>'+safe(m?.description||"")+'</textarea></label>'+
      '<label>Instrucciones<textarea name="instructions" maxlength="2000">'+safe(m?.instructions||"")+'</textarea></label>'+
      '<label>Tipo de validación<select name="automation_key"><option value="" '+(!m?.automation_key?"selected":"")+'>Manual (revisión administrativa)</option><option value="three_games" '+(m?.automation_key==="three_games"?"selected":"")+'>Automática: recargas en 3 juegos</option><option value="five_topups" '+(m?.automation_key==="five_topups"?"selected":"")+'>Automática: 5 recargas</option><option value="twenty_topups" '+(m?.automation_key==="twenty_topups"?"selected":"")+'>Automática: 20 recargas</option></select></label>'+
      '<label>Imagen de misión (URL opcional)<input name="image_url" type="url" maxlength="1000" value="'+safe(m?.image_url||"")+'"></label>'+
      '<div class="ggpa-row"><label>Premio en GGP<input name="points_reward" type="number" min="1" max="1000000" step="1" required value="'+safe(m?.points_reward||"")+'"></label><label>Estado<select name="status"><option value="draft" '+(m?.status==="draft"?"selected":"")+'>Borrador</option><option value="published" '+(m?.status==="published"?"selected":"")+'>Publicar para todos</option><option value="closed" '+(m?.status==="closed"?"selected":"")+'>Cerrar</option></select></label></div>'+
      '<div class="ggpa-row"><label>Inicio<input name="starts_at" type="datetime-local" value="'+safe(localInput(m?.starts_at))+'"></label><label>Finalización<input name="ends_at" type="datetime-local" value="'+safe(localInput(m?.ends_at))+'"></label></div>'+
      '<div class="ggpa-actions"><button class="ggpa-save" type="submit">'+(m?"Guardar cambios":"Crear misión")+'</button>'+(m?'<button type="button" data-cancel-edit>Cancelar</button>':'')+'</div><small class="ggpa-muted">Las misiones manuales requieren revisión administrativa. Las automáticas se validan con recargas reales TOPUP entregadas y confirmadas.</small></form></div>';
  }
  function rewardForm(r){
    return '<div class="ggpa-panel"><h3>'+(r?"EDITAR RECOMPENSA":"CREAR RECOMPENSA")+'</h3><form class="ggpa-form" id="ggpa-reward-form">'+
      '<label>Nombre<input name="title" maxlength="90" required value="'+safe(r?.title||"")+'"></label>'+
      '<label>Descripción<textarea name="description" maxlength="1200" required>'+safe(r?.description||"")+'</textarea></label>'+
      '<div class="ggpa-row"><label>Costo en GGP<input name="points_cost" type="number" min="1" max="1000000" step="1" required value="'+safe(r?.points_cost||"")+'"></label><label>Unidades (vacío = ilimitadas)<input name="stock" type="number" min="0" step="1" value="'+(r?.stock===null||r?.stock===undefined?"":safe(r.stock))+'"></label></div>'+
      '<label>Imagen (URL opcional)<input name="image_url" type="url" maxlength="1000" value="'+safe(r?.image_url||"")+'"></label>'+
      '<label>Visibilidad<select name="active"><option value="false" '+(!r?.active?"selected":"")+'>Oculta</option><option value="true" '+(r?.active?"selected":"")+'>Visible para todos</option></select></label>'+
      '<div class="ggpa-actions"><button class="ggpa-save" type="submit">'+(r?"Guardar cambios":"Crear recompensa")+'</button>'+(r?'<button type="button" data-cancel-edit>Cancelar</button>':'')+'</div></form></div>';
  }
  async function renderMissions(){
    const missions=await call(supabase.from("ggp_missions").select("*").order("created_at",{ascending:false}));
    view.innerHTML=missionForm(editingMission)+'<div class="ggpa-panel"><h3>MISIONES CREADAS</h3><div class="ggpa-stack">'+(missions.length?missions.map(m=>'<article class="ggpa-item"><div class="ggpa-item-head"><strong>'+safe(m.title)+'</strong><span class="ggpa-points">+'+m.points_reward+' GGP</span></div><p>'+safe(m.description)+(m.automation_key?'<br><span class="ggpa-muted">Validación automática: '+safe(({five_topups:'primera recarga',three_games:'3 juegos diferentes',five_topups:'5 recargas'})[m.automation_key]||'TOPUP')+'</span>':'')+'</p><div class="ggpa-item-head">'+status(m.status)+'<small class="ggpa-muted">'+(m.ends_at?"Hasta "+safe(fmt(m.ends_at)):"Sin vencimiento")+'</small></div><div class="ggpa-actions" style="margin-top:9px"><button data-edit-mission="'+m.id+'">Editar</button><button data-mission-status="'+m.id+'" data-status="'+(m.status==="published"?"closed":"published")+'">'+(m.status==="published"?"Cerrar":"Publicar")+'</button></div></article>').join(""):'<div class="ggpa-empty">Todavía no has creado misiones.</div>')+'</div></div>';
  }
  async function renderClaims(){
    const claims=await call(supabase.from("ggp_mission_claims").select("*,ggp_missions(title)").order("created_at",{ascending:false}).limit(100));

    view.innerHTML='<div class="ggpa-panel"><h3>SOLICITUDES DE MISIONES</h3><div class="ggpa-stack">'+(claims.length?claims.map(c=>'<article class="ggpa-item"><div class="ggpa-item-head"><strong>'+safe(c.ggp_missions?.title||"Misión")+'</strong><span class="ggpa-points">'+(c.points_reward||0)+' GGP</span></div><p>Usuario: '+safe(c.user_id.slice(0,8))+'<br>'+safe(c.user_note||"Sin nota")+'</p><small class="ggpa-muted">'+safe(fmt(c.created_at))+' · '+status(c.status)+'</small>'+(c.admin_note?'<p>Nota admin: '+safe(c.admin_note)+'</p>':'')+(c.status==="submitted"?'<div class="ggpa-actions" style="margin-top:9px"><button data-review-claim="'+c.id+'" data-approved="true">Aprobar y acreditar</button><button class="danger" data-review-claim="'+c.id+'" data-approved="false">Rechazar</button></div>':'')+'</article>').join(""):'<div class="ggpa-empty">No hay solicitudes.</div>')+'</div></div>';
  }
  async function renderRewards(){
    const rewards=await call(supabase.from("ggp_rewards").select("*").order("created_at",{ascending:false}));
    view.innerHTML=rewardForm(editingReward)+'<div class="ggpa-panel"><h3>CATÁLOGO DE RECOMPENSAS</h3><div class="ggpa-stack">'+(rewards.length?rewards.map(r=>'<article class="ggpa-item"><div class="ggpa-item-head"><strong>'+safe(r.title)+'</strong><span class="ggpa-points">'+r.points_cost+' GGP</span></div><p>'+safe(r.description)+'<br>Stock: '+(r.stock===null?"Ilimitado":r.stock)+' · '+(r.active?"Visible":"Oculta")+'</p><div class="ggpa-actions"><button data-edit-reward="'+r.id+'">Editar</button><button data-reward-active="'+r.id+'" data-active="'+(!r.active)+'">'+(r.active?"Ocultar":"Mostrar")+'</button></div></article>').join(""):'<div class="ggpa-empty">Todavía no has creado recompensas.</div>')+'</div></div>';
  }
  async function renderPass(){
    const data=await call(supabase.rpc("ggp_my_pass_data"));
    const season=data?.season;
    view.innerHTML='<div class="ggpa-panel"><h3>ADMINISTRAR PASE GGT</h3>'+
      (season?'<p class="ggpa-muted">Temporada activa: <strong>'+safe(season.title)+'</strong><br>Finaliza: '+safe(fmt(season.ends_at))+'<br>Hitos configurados: '+(data.milestones||[]).length+' · Premios máximos: 1,85 GGT por usuario.</p>':'<p class="ggpa-muted">No hay una temporada activa. Publica una para habilitar el progreso de los usuarios.</p>')+
      '<div class="ggpa-actions"><button class="ggpa-save" type="button" data-publish-pass>Publicar nueva temporada</button></div>'+
      '<p class="ggpa-muted" style="margin-top:10px">Cada hito exige simultáneamente un mínimo de recargas entregadas y volumen pagado. Los abonos se realizan automáticamente al saldo GGT y quedan registrados en el historial de transacciones.</p></div>'+
      (season?'<div class="ggpa-panel"><h3>HITOS DE LA TEMPORADA</h3><div class="ggpa-stack">'+(data.milestones||[]).map(m=>'<article class="ggpa-item"><div class="ggpa-item-head"><strong>'+safe(m.title)+'</strong><span class="ggpa-points">+'+Number(m.reward_ggt).toFixed(2)+' GGT</span></div><p>'+safe(m.description)+'</p></article>').join('')+'</div></div>':'');
  }
  async function renderRedemptions(){
    const items=await call(supabase.from("ggp_redemptions").select("*,ggp_rewards(title)").order("created_at",{ascending:false}).limit(100));

    view.innerHTML='<div class="ggpa-panel"><h3>CANJES DE USUARIOS</h3><div class="ggpa-stack">'+(items.length?items.map(d=>'<article class="ggpa-item"><div class="ggpa-item-head"><strong>'+safe(d.ggp_rewards?.title||"Recompensa")+'</strong><span class="ggpa-points">'+d.points_cost+' GGP</span></div><p>Usuario: '+safe(d.user_id.slice(0,8))+' · '+safe(fmt(d.created_at))+'</p>'+status(d.status)+(d.admin_note?'<p>'+safe(d.admin_note)+'</p>':'')+(d.status==="pending"?'<div class="ggpa-actions" style="margin-top:9px"><button data-review-redemption="'+d.id+'" data-action="fulfilled">Marcar entregada</button><button class="danger" data-review-redemption="'+d.id+'" data-action="rejected">Rechazar y devolver GGP</button></div>':'')+'</article>').join(""):'<div class="ggpa-empty">Todavía no hay canjes.</div>')+'</div></div>';
  }
  async function render(){view.innerHTML='<div class="loading">Cargando GGP...</div>';try{if(tab==="missions")await renderMissions();else if(tab==="claims")await renderClaims();else if(tab==="rewards")await renderRewards();else if(tab==="pass")await renderPass();else await renderRedemptions();content.querySelectorAll("[data-tab]").forEach(b=>b.classList.toggle("active",b.dataset.tab===tab));}catch(error){view.innerHTML='<div class="error">'+safe(error.message||"No se pudo cargar el sistema GGP.")+'</div>';}}
  content.querySelectorAll("[data-tab]").forEach(b=>b.addEventListener("click",()=>{tab=b.dataset.tab;editingMission=null;editingReward=null;render();}));
  content.onsubmit=async event=>{
    if(event.target.id!=="ggpa-mission-form"&&event.target.id!=="ggpa-reward-form")return;
    event.preventDefault();const form=event.target;const fd=new FormData(form);const button=form.querySelector('[type="submit"]');button.disabled=true;
    try{
      if(form.id==="ggpa-mission-form"){
        const payload={title:String(fd.get("title")).trim(),description:String(fd.get("description")).trim(),instructions:String(fd.get("instructions")||"").trim(),automation_key:String(fd.get("automation_key")||"").trim()||null,image_url:String(fd.get("image_url")||"").trim()||null,points_reward:Number(fd.get("points_reward")),status:fd.get("status"),starts_at:fd.get("starts_at")?new Date(fd.get("starts_at")).toISOString():null,ends_at:fd.get("ends_at")?new Date(fd.get("ends_at")).toISOString():null};
        if(payload.ends_at&&payload.starts_at&&new Date(payload.ends_at)<=new Date(payload.starts_at))throw new Error("La fecha final debe ser posterior al inicio.");
        const query=editingMission?supabase.from("ggp_missions").update(payload).eq("id",editingMission.id):supabase.from("ggp_missions").insert({...payload,created_by:(await supabase.auth.getUser()).data.user.id});
        const {error}=await query;if(error)throw error;editingMission=null;toast("Misión guardada correctamente.");await renderMissions();
      }else{
        const stockValue=String(fd.get("stock")||"").trim();
        const payload={title:String(fd.get("title")).trim(),description:String(fd.get("description")).trim(),points_cost:Number(fd.get("points_cost")),stock:stockValue===""?null:Number(stockValue),image_url:String(fd.get("image_url")||"").trim()||null,active:fd.get("active")==="true"};
        const query=editingReward?supabase.from("ggp_rewards").update(payload).eq("id",editingReward.id):supabase.from("ggp_rewards").insert(payload);
        const {error}=await query;if(error)throw error;editingReward=null;toast("Recompensa guardada correctamente.");await renderRewards();
      }
    }catch(error){toast(error.message||"No se pudo guardar.");button.disabled=false;}
  };
  content.onclick=async event=>{
    const b=event.target.closest("button");if(!b)return;
    try{
      if(b.dataset.publishPass!==undefined){if(!confirm("¿Cerrar la temporada actual y publicar una nueva temporada de 90 días? El progreso comenzará desde cero para todos."))return;b.disabled=true;const title=prompt("Nombre de la nueva temporada:","Pase GGT · Nueva temporada");if(!title){b.disabled=false;return;}const {error}=await supabase.rpc("ggp_create_pass_season",{p_title:title});if(error)throw error;toast("Nueva temporada publicada.");tab="pass";await renderPass();return;}
      if(b.dataset.cancelEdit!==undefined){editingMission=null;editingReward=null;await render();return;}
      if(b.dataset.editMission){const {data,error}=await supabase.from("ggp_missions").select("*").eq("id",b.dataset.editMission).single();if(error)throw error;editingMission=data;tab="missions";await render();return;}
      if(b.dataset.missionStatus){const {error}=await supabase.from("ggp_missions").update({status:b.dataset.status}).eq("id",b.dataset.missionStatus);if(error)throw error;toast("Estado de misión actualizado.");await renderMissions();return;}
      if(b.dataset.editReward){const {data,error}=await supabase.from("ggp_rewards").select("*").eq("id",b.dataset.editReward).single();if(error)throw error;editingReward=data;tab="rewards";await render();return;}
      if(b.dataset.rewardActive){const {error}=await supabase.from("ggp_rewards").update({active:b.dataset.active==="true"}).eq("id",b.dataset.rewardActive);if(error)throw error;toast("Visibilidad actualizada.");await renderRewards();return;}
      if(b.dataset.reviewClaim){if(!confirm(b.dataset.approved==="true"?"¿Aprobar la misión y acreditar los GGP?":"¿Rechazar esta solicitud?"))return;b.disabled=true;const note=prompt("Nota para el usuario (opcional):")||"";const {error}=await supabase.rpc("ggp_review_mission",{p_claim_id:b.dataset.reviewClaim,p_approved:b.dataset.approved==="true",p_admin_note:note});if(error)throw error;toast("Solicitud revisada.");await renderClaims();return;}
      if(b.dataset.reviewRedemption){const action=b.dataset.action;if(!confirm(action==="fulfilled"?"¿Confirmar que la recompensa fue entregada?":"¿Rechazar el canje y devolver sus GGP?"))return;b.disabled=true;const note=prompt("Nota para el usuario (opcional):")||"";const {error}=await supabase.rpc("ggp_review_redemption",{p_redemption_id:b.dataset.reviewRedemption,p_action:action,p_admin_note:note});if(error)throw error;toast("Canje actualizado.");await renderRedemptions();}
    }catch(error){toast(error.message||"No se pudo completar la acción.");b.disabled=false;}
  };
  await render();
}
