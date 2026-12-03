/* Gamers Gold TopUp · Editor visual por página · v2 */
(()=>{"use strict";
const CONFIG="campaign-config.json",DRAFTS="gg_visual_drafts_v2",LAYER="gg-visual-layer-v2",ASSET="fuentes/decoraciones-pro.svg";
const page=location.pathname.split("/").pop()||"index.html",params=new URLSearchParams(location.search);
const readDrafts=()=>{try{const v=JSON.parse(localStorage.getItem(DRAFTS)||"{}");return v&&typeof v==="object"?v:{}}catch(_){return {}}};
const writeDrafts=v=>localStorage.setItem(DRAFTS,JSON.stringify(v));
const docSize=()=>({w:Math.max(document.documentElement.scrollWidth,innerWidth),h:Math.max(document.documentElement.scrollHeight,innerHeight)});
const viewBox=id=>({"gg-light-garland":"0 0 420 180","gg-anniversary-ribbon":"0 0 420 180","gg-santa-hat":"0 0 300 240","gg-gift-box":"0 0 260 250","gg-balloons":"0 0 300 320","gg-ornament-ball":"0 0 220 260","gg-snow-crystal":"0 0 220 220"}[id]||"0 0 300 300");
function artwork(id){const el=document.createElementNS("http://www.w3.org/2000/svg","svg");el.setAttribute("viewBox",viewBox(id));el.classList.add("gg-v2-art");const use=document.createElementNS("http://www.w3.org/2000/svg","use");use.setAttribute("href",ASSET+"#"+id.replace(/^gg-/,""));el.append(use);return el}
function mount(decorations){
 document.getElementById(LAYER)?.remove();if(!Array.isArray(decorations)||!decorations.length)return;
 const s=docSize(),layer=document.createElement("div");layer.id=LAYER;
 Object.assign(layer.style,{position:"absolute",left:"0",top:"0",width:s.w+"px",height:s.h+"px",zIndex:"8",pointerEvents:"none",overflow:"visible"});
 decorations.forEach(d=>{if(!d||!/^gg-[a-z-]+$/.test(d.id||""))return;const el=artwork(d.id);Object.assign(el.style,{position:"absolute",left:(Number(d.x)||0)+"%",top:(Number(d.y)||0)+"%",width:(Number(d.w)||110)+"px",height:"auto",maxWidth:"none",transform:"translate(-50%,-50%) rotate("+(Number(d.r)||0)+"deg)",filter:"drop-shadow(0 7px 12px #0009)",pointerEvents:"none"});layer.append(el)});
 document.body.append(layer);
}
async function isAdmin(){
 try{const {supabase}=await import("./supabase-client.js");const {data:{session},error}=await supabase.auth.getSession();if(error||!session?.user)return false;const {data:roles,error:roleError}=await supabase.from("user_roles").select("role_id").eq("user_id",session.user.id);return !roleError&&roles?.some(r=>r.role_id==="admin")}catch(_){return false}
}
function buildEditor(initial){
 document.getElementById(LAYER)?.remove();document.getElementById("gg-visual-editor-v2")?.remove();
 const css=document.createElement("style");css.id="gg-visual-editor-style-v2";
 css.textContent=[
 "#gg-visual-editor-v2{position:fixed;z-index:100000;right:14px;top:14px;width:min(350px,calc(100vw - 28px));max-height:calc(100vh - 28px);overflow:auto;background:#081a35f5;border:1px solid #00c6ff8c;border-radius:17px;color:#f5f4f1;box-shadow:0 18px 55px #000b;font:12px Inter,Arial,sans-serif;backdrop-filter:blur(16px)}",
 "#gg-visual-editor-v2 *{box-sizing:border-box}#gg-visual-editor-v2 header{padding:14px 15px;border-bottom:1px solid #ffffff18;display:flex;justify-content:space-between;align-items:center;gap:8px}#gg-visual-editor-v2 header b{font-size:12px;letter-spacing:.5px}#gg-visual-editor-v2 header small{display:block;color:#92949c;font-size:9px;margin-top:4px}",
 "#gg-visual-editor-v2 .ggve-body{padding:12px;display:grid;gap:10px}#gg-visual-editor-v2 button,#gg-visual-editor-v2 input{font:inherit}#gg-visual-editor-v2 button{cursor:pointer;border:1px solid #00c6ff55;border-radius:9px;padding:9px 10px;background:#00c6ff12;color:#7ce6ff;font-weight:750}#gg-visual-editor-v2 button.primary{background:linear-gradient(100deg,#00a9e8,#24efff);color:#041522;border:0}#gg-visual-editor-v2 button.ghost{border-color:#ffffff26;background:#ffffff08;color:#d4dfeb}#gg-visual-editor-v2 input[type=search]{width:100%;padding:10px;border-radius:9px;border:1px solid #ffffff25;background:#050b18;color:#fff;outline:none}",
 "#gg-visual-editor-v2 .ggve-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px}#gg-visual-editor-v2 .ggve-item{min-width:0;display:grid;gap:5px;align-content:center;justify-items:center;min-height:84px;padding:7px;background:#050f20;border:1px solid #ffffff19;color:#dce9f3;font-size:9px}#gg-visual-editor-v2 .ggve-item svg{width:55px;height:48px;overflow:visible}#gg-visual-editor-v2 .ggve-item span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}",
 "#gg-visual-editor-v2 .ggve-controls{display:grid;grid-template-columns:1fr 1fr;gap:8px}#gg-visual-editor-v2 label{display:grid;gap:5px;color:#aab8c8;font-size:10px}#gg-visual-editor-v2 input[type=range]{width:100%;accent-color:#00c6ff}#gg-visual-editor-v2 .ggve-actions{display:grid;grid-template-columns:1fr 1fr;gap:7px}#gg-visual-editor-v2 .ggve-note{font-size:10px;line-height:1.55;color:#92949c}#gg-visual-editor-v2 .ggve-danger{border-color:#ff667066;color:#ff9da8;background:#ff667010}",
 "#gg-visual-editor-v2 .ggve-tabs{display:flex;gap:6px;flex-wrap:wrap}#gg-visual-editor-v2 .ggve-tabs button{font-size:9px;padding:7px 9px}#gg-visual-editor-v2 .ggve-tabs button.active{background:#00c6ff;color:#061827}",
 "@media(max-width:600px){#gg-visual-editor-v2{top:auto;bottom:8px;right:8px;width:min(340px,calc(100vw - 16px));max-height:52vh}#gg-visual-editor-v2 .ggve-grid{grid-template-columns:repeat(4,minmax(0,1fr))}#gg-visual-editor-v2 .ggve-item{min-height:68px}#gg-visual-editor-v2 .ggve-item svg{width:43px;height:38px}}"
 ].join("");
 document.head.append(css);
 const panel=document.createElement("aside");panel.id="gg-visual-editor-v2";
 panel.innerHTML='<header><div><b>GAMERS GOLD · DECORAR</b><small>Editor sobre la página real · '+page+'</small></div><button class="ghost" data-action="exit">Salir</button></header><div class="ggve-body"><div class="ggve-note">Elige un recurso y aparecerá sobre esta misma página. Arrástralo al lugar exacto; puedes ajustar tamaño y giro.</div><input type="search" placeholder="Buscar: telaraña, luces, nieve..." aria-label="Buscar adornos"><div class="ggve-tabs"><button class="active" data-filter="all">Todos</button><button data-filter="season">Temporada</button><button data-filter="party">Celebración</button><button data-filter="web">Telarañas</button></div><div class="ggve-grid"></div><div class="ggve-controls"><label>Tamaño <input type="range" min="25" max="420" value="120" data-prop="w"></label><label>Rotación <input type="range" min="-180" max="180" value="0" data-prop="r"></label></div><div class="ggve-actions"><button data-action="delete" class="ggve-danger">Eliminar seleccionado</button><button data-action="save" class="primary">Guardar página</button></div><div class="ggve-actions"><button data-action="restore" class="ghost">Quitar decoración</button><button data-action="publish" class="ghost">Volver a Control Admin</button></div><div class="ggve-note">Guardar conserva el borrador en este navegador. Para que todos lo vean, vuelve a Control Admin y pulsa Publicar.</div></div>';
 document.body.append(panel);
 const assets=[
 {id:"gg-web-corner",name:"Telaraña de esquina",category:"web",view:"0 0 300 300"},
 {id:"gg-santa-hat",name:"Gorro navideño",category:"season",view:"0 0 300 240"},
 {id:"gg-light-garland",name:"Guirnalda de luces",category:"season",view:"0 0 420 180"},
 {id:"gg-snow-crystal",name:"Cristal de nieve",category:"season",view:"0 0 220 220"},
 {id:"gg-ornament-ball",name:"Esfera decorativa",category:"season",view:"0 0 220 260"},
 {id:"gg-wreath",name:"Corona festiva",category:"season",view:"0 0 300 300"},
 {id:"gg-gift-box",name:"Regalo premium",category:"season",view:"0 0 260 250"},
 {id:"gg-balloons",name:"Globos celebración",category:"party",view:"0 0 300 320"},
 {id:"gg-anniversary-ribbon",name:"Cinta aniversario",category:"party",view:"0 0 420 180"}
 ];
 let decorations=Array.isArray(initial)?initial.map(x=>({...x,uid:x.uid||("d"+Math.random().toString(36).slice(2,9))})):[];
 let selected=null,filter="all";const grid=panel.querySelector(".ggve-grid"),search=panel.querySelector('input[type="search"]');
 function render(){const q=search.value.trim().toLowerCase();grid.replaceChildren();assets.filter(a=>(filter==="all"||a.category===filter)&&(a.name.toLowerCase().includes(q)||a.id.includes(q))).forEach(a=>{const btn=document.createElement("button");btn.className="ggve-item";const svg=artwork(a.id);svg.setAttribute("viewBox",a.view);const span=document.createElement("span");span.textContent=a.name;btn.append(svg,span);btn.addEventListener("click",()=>{const size=docSize();const d={id:a.id,uid:"d"+Math.random().toString(36).slice(2,10),x:50,y:Math.max(6,Math.min(90,(scrollY+innerHeight*.32)/size.h*100)),w:120,r:0};decorations.push(d);selected=d.uid;draw();syncControls()});grid.append(btn)})}
 function draw(){document.getElementById(LAYER)?.remove();const size=docSize(),layer=document.createElement("div");layer.id=LAYER;Object.assign(layer.style,{position:"absolute",left:"0",top:"0",width:size.w+"px",height:size.h+"px",zIndex:"99990",pointerEvents:"none",overflow:"visible"});decorations.forEach(d=>{const el=artwork(d.id);el.dataset.uid=d.uid;Object.assign(el.style,{position:"absolute",left:d.x+"%",top:d.y+"%",width:d.w+"px",height:"auto",maxWidth:"none",transform:"translate(-50%,-50%) rotate("+d.r+"deg)",filter:"drop-shadow(0 7px 12px #0009)",pointerEvents:"auto",cursor:"grab",touchAction:"none",outline:d.uid===selected?"2px solid #24efff":"none",outlineOffset:"3px"});let start=null;el.addEventListener("pointerdown",ev=>{ev.preventDefault();ev.stopPropagation();selected=d.uid;syncControls(false);start={x:ev.clientX,y:ev.clientY,dx:d.x,dy:d.y};el.setPointerCapture?.(ev.pointerId)});el.addEventListener("pointermove",ev=>{if(!start||!el.hasPointerCapture?.(ev.pointerId))return;const now=docSize();d.x=Math.max(0,Math.min(100,start.dx+(ev.clientX-start.x)/now.w*100));d.y=Math.max(0,Math.min(100,start.dy+(ev.clientY-start.y)/now.h*100));el.style.left=d.x+"%";el.style.top=d.y+"%"});el.addEventListener("pointerup",()=>{start=null});el.addEventListener("pointercancel",()=>{start=null});layer.append(el)});document.body.append(layer)}
 function syncControls(redraw=true){const d=decorations.find(x=>x.uid===selected);panel.querySelector('[data-prop="w"]').value=d?.w||120;panel.querySelector('[data-prop="r"]').value=d?.r||0;if(redraw)draw();else document.querySelectorAll("#"+LAYER+" svg").forEach(el=>{el.style.outline=el.dataset.uid===selected?"2px solid #24efff":"none"})}
 panel.querySelectorAll("[data-filter]").forEach(b=>b.addEventListener("click",()=>{filter=b.dataset.filter;panel.querySelectorAll("[data-filter]").forEach(x=>x.classList.toggle("active",x===b));render()}));search.addEventListener("input",render);
 panel.querySelectorAll("[data-prop]").forEach(input=>input.addEventListener("input",()=>{const d=decorations.find(x=>x.uid===selected);if(!d)return;d[input.dataset.prop]=Number(input.value);draw()}));
 panel.querySelector('[data-action="delete"]').addEventListener("click",()=>{decorations=decorations.filter(x=>x.uid!==selected);selected=null;syncControls()});
 panel.querySelector('[data-action="save"]').addEventListener("click",()=>{const all=readDrafts();all[page]=decorations.map(({uid,...d})=>d);writeDrafts(all);notify("Borrador guardado para "+page+".")});
 panel.querySelector('[data-action="restore"]').addEventListener("click",()=>{if(!confirm("¿Quitar todos los adornos de esta página?"))return;decorations=[];selected=null;syncControls();const all=readDrafts();delete all[page];writeDrafts(all)});
 panel.querySelector('[data-action="publish"]').addEventListener("click",()=>{const all=readDrafts();all[page]=decorations.map(({uid,...d})=>d);writeDrafts(all);location.href="control-admin.html"});
 panel.querySelector('[data-action="exit"]').addEventListener("click",()=>{if(confirm("¿Salir del editor? Guarda primero si quieres conservar los cambios."))location.href="control-admin.html"});
 function notify(message){let t=document.getElementById("ggve-toast");if(!t){t=document.createElement("div");t.id="ggve-toast";Object.assign(t.style,{position:"fixed",zIndex:"100001",left:"50%",bottom:"18px",transform:"translateX(-50%)",padding:"11px 15px",borderRadius:"10px",background:"#081a35",border:"1px solid #00c6ff",color:"#eafaff",font:"12px Inter,Arial",boxShadow:"0 8px 30px #0008"});document.body.append(t)}t.textContent=message;setTimeout(()=>t.remove(),2600)}
 render();draw();
}
async function start(){
 let config={schema:2,enabled:false,pages:{}};try{const r=await fetch(CONFIG+"?v="+Date.now(),{cache:"no-store"});if(r.ok)config=await r.json()}catch(_){}
 if(params.get("ggDecorate")==="1"){if(!await isAdmin()){document.body.innerHTML='<main style="max-width:520px;margin:18vh auto;padding:24px;text-align:center;background:#081a35;color:#f5f4f1;border:1px solid #00c6ff66;border-radius:16px;font:14px Inter,Arial"><h2>Acceso restringido</h2><p>El editor visual solo está disponible para administradores.</p><a style="color:#24efff" href="control-admin.html">Volver a Control Admin</a></main>';return}const drafts=readDrafts();buildEditor(drafts[page]||(config.enabled&&config.pages?.[page])||[]);return}
 if(config.schema===2&&config.enabled&&Array.isArray(config.pages?.[page]))mount(config.pages[page]);
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",start,{once:true});else start();
})();