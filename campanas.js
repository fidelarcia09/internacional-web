/* Gamers Gold TopUp · Capa pública de ambientación */
(()=>{"use strict";
const LIST="gg_campaigns_v1",ACTIVE="gg_active_campaign_v1",ROOT="gg-decoration-layer";
const scriptUrl=document.currentScript?.src||location.href;
const configUrl=new URL("campaign-config.json",scriptUrl).href;
const readLocal=()=>{try{const a=JSON.parse(localStorage.getItem(LIST)||"[]"),id=localStorage.getItem(ACTIVE)||"";return Array.isArray(a)?a.find(x=>x&&x.id===id):null}catch(_){return null}};
function mount(item){
 document.getElementById(ROOT)?.remove();
 if(!item||!Array.isArray(item.decorations))return;
 const page=location.pathname.split("/").pop()||"index.html";
 const layer=document.createElement("div");layer.id=ROOT;layer.setAttribute("aria-hidden","true");
 Object.assign(layer.style,{position:"fixed",inset:"0",zIndex:"8500",pointerEvents:"none",overflow:"hidden"});
 item.decorations.forEach(d=>{
  const scope=d.page??item.page??"*";if(!d.src||!(scope==="*"||scope===page))return;
  const img=document.createElement("img");img.src=d.src;img.alt="";img.decoding="async";
  Object.assign(img.style,{position:"absolute",left:d.x+"%",top:d.y+"%",width:d.w+"px",height:"auto",maxWidth:"none",transform:"translate(-50%,-50%) rotate("+d.r+"deg)",filter:"drop-shadow(0 5px 10px #0008)",pointerEvents:"none"});
  layer.appendChild(img);
 });
 if(layer.childElementCount)document.body.appendChild(layer);
}
async function render(){
 try{
  const response=await fetch(configUrl+"?v="+Date.now(),{cache:"no-store"});
  if(!response.ok)throw new Error("No hay configuración publicada");
  const config=await response.json();
  if(config.schema!==1||typeof config.enabled!=="boolean")throw new Error("Configuración inválida");
  mount(config.enabled?config.campaign:readLocal());
 }catch(_){mount(readLocal())}
}
function start(){render();addEventListener("storage",e=>{if(!e.key||e.key===LIST||e.key===ACTIVE)render()});addEventListener("gg:campaign-change",render)}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",start,{once:true});else start();
})();