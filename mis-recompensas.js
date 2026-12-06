import { supabase } from "./supabase-client.js";

const root = document.getElementById("ggp-app");
const money = value => Number(value || 0).toLocaleString("es-ES");
const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const date = value => value ? new Date(value).toLocaleString("es-ES",{dateStyle:"medium",timeStyle:"short"}) : "Sin fecha límite";
const labels = {submitted:"En revisión",approved:"Aprobada",rejected:"No aprobada",pending:"Pendiente",fulfilled:"Entregada"};

function toast(message){
  let node=document.getElementById("ggp-toast");
  if(!node){node=document.createElement("div");node.id="ggp-toast";node.className="ggp-toast";document.body.append(node);}
  node.textContent=message;
  node.hidden=false;
  clearTimeout(toast.timer);
  toast.timer=setTimeout(()=>node.hidden=true,3500);
}

function render(data){
  const claims=data.claims||[];
  const missions=data.missions||[];
  const rewards=data.rewards||[];
  const redemptions=data.redemptions||[];
  const ledger=data.ledger||[];
  const missionProgress=data.mission_progress||{};
  const pass=data.pass||{};
  const passMilestones=pass.milestones||[];
  const claimByMission=new Map(claims.map(item=>[item.mission_id,item]));
  const allMissionsDone=missions.length>0&&missions.every(m=>claimByMission.get(m.id)?.status==="approved");
  root.innerHTML =
    '<section class="ggp-balance"><div><small>SALDO DISPONIBLE</small><strong>'+money(data.points)+' <span>GGP</span></strong><p>Completa misiones especiales para ganar puntos.</p></div><div class="ggp-balance-actions"><span class="ggp-coin" aria-hidden="true">G</span></div></section>'+
    '<nav class="ggp-bottom-nav" role="tablist" aria-label="Secciones de recompensas">'+
      '<button class="ggp-bottom-tab" type="button" role="tab" id="ggp-tab-canje" aria-controls="ggp-panel-canje" aria-selected="false" data-ggp-tab="canje"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8h18v12H3zM2 5h20v3H2zM12 8v12M8 5c-3 0-3-3 0-3 2 0 4 3 4 3m0 0c0 0 2-3 4-3 3 0 3 3 0 3"/></svg><span>CANJE</span></button>'+
      '<button class="ggp-bottom-tab" type="button" role="tab" id="ggp-tab-misiones" aria-controls="ggp-panel-misiones" aria-selected="true" data-ggp-tab="misiones"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.2 4.5 5 .7-3.6 3.5.9 5-4.5-2.4-4.5 2.4.9-5-3.6-3.5 5-.7zM5 21h14"/></svg><span>MISIONES</span></button>'+
      '<button class="ggp-bottom-tab" type="button" role="tab" id="ggp-tab-pase" aria-controls="ggp-panel-pase" aria-selected="false" data-ggp-tab="pase"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16v16H4zM8 4v16m8-16v16M4 9h4m8 0h4M4 15h4m8 0h4"/></svg><span>PASE</span></button>'+
      '<a class="ggp-bottom-tab" href="referir.html" aria-label="Ir a referidos"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM20 8v6m3-3h-6"/></svg><span>REFERIR</span></a>'+
    '</nav>'+
    '<section class="ggp-tab-panel" id="ggp-panel-misiones" role="tabpanel" aria-labelledby="ggp-tab-misiones">'+
      '<section class="ggp-section"><div class="ggp-section-head"><div><small>SUPERA LOS DESAFÍOS</small><h2>MISIONES</h2></div><span class="ggp-count">'+missions.length+'</span></div>'+
      (missions.length?'<div class="ggp-mission-path">'+missions.map((m,index)=>{
        const claim=claimByMission.get(m.id);
        const state=claim?(claim.status==="approved"&&m.automation_key?"Completada":labels[claim.status]):"Disponible";
        const progress=missionProgress[m.id]||{current:0,target:m.automation_key==="five_topups"?5:m.automation_key==="three_games"?3:m.automation_key==="twenty_topups"?20:0};
        const auto=Boolean(m.automation_key);
        const action=claim
          ? '<span class="ggp-step-state">'+esc(state)+'</span>'+(claim.admin_note?'<span class="ggp-step-state">'+esc(claim.admin_note)+'</span>':'')
          : auto
            ? '<span class="ggp-step-state">Progreso: '+money(progress.current)+'/'+money(progress.target)+(Number(progress.current)>=Number(progress.target)?' · Verificando':'')+'</span><span class="ggp-step-state">Validación automática</span>'
            : '<button class="ggp-step-action" data-submit-mission="'+esc(m.id)+'" type="button">COMPLETAR</button>';
        return '<article class="ggp-mission-step"><span class="ggp-step-number">'+(index+1)+'</span>'+
          (m.image_url?'<img class="ggp-step-image" src="'+esc(m.image_url)+'" alt="" loading="lazy">':'')+
          '<strong class="ggp-step-title">'+esc(m.title)+'</strong><span class="ggp-step-points">+'+money(m.points_reward)+' GGP</span>'+
          action+
          '</article>';
      }).join("")+'</div>'+(allMissionsDone?'<div class="ggp-pass-locked">TODAS LAS MISIONES COMPLETADAS · Espera a que administración publique nuevos desafíos.</div>':''):'<div class="ggp-empty">Todavía no hay misiones especiales publicadas. ¡Vuelve pronto!</div>')+
      '</section>'+
    '</section>'+
    '<section class="ggp-tab-panel" id="ggp-panel-canje" role="tabpanel" aria-labelledby="ggp-tab-canje" hidden>'+
      '<section class="ggp-section ggp-section-canje"><div class="ggp-section-head"><div><small>USA TUS GG POINTS</small><h2>CANJE</h2></div><span class="ggp-count">'+rewards.length+'</span></div>'+
      (rewards.length?'<div class="ggp-grid">'+rewards.map(r=>'<article class="ggp-card ggp-reward-card">'+
        (r.image_url?'<img class="ggp-reward-image" src="'+esc(r.image_url)+'" alt="" loading="lazy">':'')+
        '<div class="ggp-card-top"><span class="ggp-tag">DISPONIBLE</span><strong>'+money(r.points_cost)+' GGP</strong></div><h3>'+esc(r.title)+'</h3><p>'+esc(r.description)+'</p>'+
        '<small class="ggp-deadline">'+(r.stock===null?"Disponibilidad ilimitada":"Unidades disponibles: "+r.stock)+'</small>'+
        '<button class="ggp-button" data-redeem-reward="'+esc(r.id)+'" '+(Number(data.points)<Number(r.points_cost)||r.stock===0?"disabled":"")+' >CANJEAR</button></article>').join("")+'</div>':'<div class="ggp-empty">Próximamente habrá recompensas para canjear tus GGP.</div>')+
      '</section>'+
      '<section class="ggp-section"><div class="ggp-section-head"><div><small>TUS SOLICITUDES</small><h2>MIS CANJES</h2></div></div>'+
      (redemptions.length?'<div class="ggp-history">'+redemptions.map(d=>'<article class="ggp-history-row"><div><strong>'+esc(d.reward_title||"Recompensa")+'</strong><small>'+esc(date(d.created_at))+' · '+money(d.points_cost)+' GGP</small>'+(d.admin_note?'<small>'+esc(d.admin_note)+'</small>':'')+'</div><span class="ggp-status '+esc(d.status)+'">'+esc(labels[d.status]||d.status)+'</span></article>').join("")+'</div>':'<div class="ggp-empty">Aún no has realizado canjes.</div>')+
      '</section>'+
      '<section class="ggp-section"><div class="ggp-section-head"><div><small>ACTIVIDAD DE TU CUENTA</small><h2>HISTORIAL GGP</h2></div></div>'+
      (ledger.length?'<div class="ggp-history">'+ledger.map(l=>'<article class="ggp-history-row"><div><strong>'+esc(l.reason)+'</strong><small>'+esc(date(l.created_at))+'</small></div><div class="ggp-ledger-value '+(Number(l.delta)>0?"positive":"negative")+'">'+(Number(l.delta)>0?"+":"")+money(l.delta)+' GGP</div></article>').join("")+'</div>':'<div class="ggp-empty">Tus movimientos de puntos aparecerán aquí.</div>')+
      '</section>'+
    '</section>'+
    '<section class="ggp-tab-panel" id="ggp-panel-pase" role="tabpanel" aria-labelledby="ggp-tab-pase" hidden>'+
      '<section class="ggp-section"><div class="ggp-section-head"><div><small>RECARGAS REALES · PREMIOS EN GGT</small><h2>PASE GGT</h2></div><span class="ggp-count">'+passMilestones.filter(m=>m.claimed).length+'/'+passMilestones.length+'</span></div>'+
      (pass.season?'<div class="ggp-pass-summary"><div><small>TEMPORADA ACTIVA</small><strong>'+esc(pass.season.title)+'</strong><span>'+money(pass.topups)+' recargas · '+money(pass.volume)+' USDT acumulados</span></div><div class="ggp-pass-earned"><b>'+Number(pass.earned||0).toFixed(2)+'</b><small>GGT GANADOS</small></div></div>'+
      '<div class="ggp-pass-path">'+passMilestones.map((m,index)=>{const done=Boolean(m.claimed);const countPct=Math.min(100,Number(m.current_topups||0)/Number(m.required_topups||1)*100);const volumePct=Math.min(100,Number(m.current_volume||0)/Number(m.required_volume_usdt||1)*100);const pct=Math.min(countPct,volumePct);return '<article class="ggp-pass-step '+(done?'is-complete':'')+'"><span class="ggp-pass-number">'+(done?'✓':index+1)+'</span><strong>'+esc(m.title)+'</strong><p>'+esc(m.description)+'</p><div class="ggp-pass-progress"><span style="width:'+pct.toFixed(1)+'%"></span></div><small>'+money(m.current_topups)+'/'+money(m.required_topups)+' recargas · '+Number(m.current_volume||0).toFixed(2)+'/'+Number(m.required_volume_usdt||0).toFixed(2)+' USDT</small><b>+'+Number(m.reward_ggt).toFixed(2)+' GGT</b><em>'+(done?'RECOMPENSA ACREDITADA':pct>=100?'VALIDANDO ENTREGA':'EN PROGRESO')+'</em></article>';}).join('')+'</div><p class="ggp-pass-note">Solo cuentan recargas TOPUP pagadas y entregadas. Los premios se acreditan automáticamente al saldo GGT cuando se verifican ambos requisitos. Máximo de premios por temporada: 1,85 GGT.</p>'+
      (pass.locked?'<div class="ggp-pass-locked">TEMPORADA COMPLETADA · Espera a que administración publique una nueva.</div>':'')
      :'<div class="ggp-pass-panel"><div><div class="ggp-pass-emblem" aria-hidden="true">G</div><h3>NO HAY TEMPORADA ACTIVA</h3><p>Vuelve cuando administración publique el próximo Pase GGT.</p></div></div>')+
      '</section>'+
    '</section>';
  root.querySelectorAll("[data-ggp-tab]").forEach(button=>button.addEventListener("click",()=>{
    const selected=button.dataset.ggpTab;
    root.querySelectorAll("[data-ggp-tab]").forEach(tab=>tab.setAttribute("aria-selected",String(tab===button)));
    root.querySelectorAll(".ggp-tab-panel").forEach(panel=>panel.hidden=panel.id!=="ggp-panel-"+selected);
    window.scrollTo({top:0,behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth"});
  }));
}

async function load(){
  if(!root)return;
  root.innerHTML='<div class="ggp-loading">Cargando tu saldo y tus misiones...</div>';
  try{
    const {data:{session},error:sessionError}=await supabase.auth.getSession();
    if(sessionError||!session?.user){location.replace("login.html");return;}
    const [{data,error},{data:passData,error:passError}]=await Promise.all([supabase.rpc("ggp_my_rewards_data"),supabase.rpc("ggp_my_pass_data")]);
    if(error)throw error;
    if(passError)throw passError;
    render({...data,pass:passData||{}});
  }catch(error){
    root.innerHTML='<div class="ggp-empty ggp-error">No pudimos cargar tus recompensas. '+esc(error.message||"Comprueba tu conexión y vuelve a intentarlo.")+' <button class="ggp-button" id="ggp-retry">Reintentar</button></div>';
  }
}

root?.addEventListener("click",async event=>{
  const missionButton=event.target.closest("[data-submit-mission]");
  const rewardButton=event.target.closest("[data-redeem-reward]");
  if(missionButton){
    const id=missionButton.dataset.submitMission;
    const note=prompt("Si hace falta, añade una nota para que administración revise tu misión (opcional):")||"";
    if(note.length>1200){toast("La nota no puede superar 1200 caracteres.");return;}
    missionButton.disabled=true;
    try{
      const {error}=await supabase.rpc("ggp_submit_mission",{p_mission_id:id,p_user_note:note});
      if(error)throw error;
      toast("Solicitud enviada. Administración revisará tu misión.");
      await load();
    }catch(error){toast(error.message||"No se pudo enviar la misión.");missionButton.disabled=false;}
  }else if(rewardButton){
    if(!confirm("¿Quieres canjear esta recompensa? Los GGP se descontarán al confirmar el canje."))return;
    rewardButton.disabled=true;
    try{
      const {error}=await supabase.rpc("ggp_redeem_reward",{p_reward_id:rewardButton.dataset.redeemReward});
      if(error)throw error;
      toast("¡Canje solicitado! Administración preparará tu recompensa.");
      await load();
    }catch(error){toast(error.message||"No se pudo completar el canje.");rewardButton.disabled=false;}
  }else if(event.target.closest("#ggp-retry"))load();
});

load();
