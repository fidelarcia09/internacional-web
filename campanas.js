/* Gamers Gold TopUp — capa visual local de campañas. No modifica la paleta ni el contenido base. */
(() => {
 "use strict";
 const LIST_KEY="gg_campaigns_v1",ACTIVE_KEY="gg_active_campaign_v1",ROOT_ID="gg-campaign-ambient",STYLE_ID="gg-campaign-ambient-style";
 const read=()=>{try{const v=JSON.parse(localStorage.getItem(LIST_KEY)||"[]");return Array.isArray(v)?v:[]}catch(_){return[]}};
 const activeId=()=>{try{return localStorage.getItem(ACTIVE_KEY)||""}catch(_){return""}};
 function styles(){
  if(document.getElementById(STYLE_ID))return;
  const s=document.createElement("style");s.id=STYLE_ID;s.textContent=`
   #${ROOT_ID}{position:fixed;right:16px;bottom:18px;z-index:9998;width:min(310px,calc(100vw - 32px));pointer-events:none;isolation:isolate}
   #${ROOT_ID} .gg-campaign-card{position:relative;overflow:hidden;padding:12px 15px 13px 17px;border:1px solid #00c6ff70;border-radius:14px;background:linear-gradient(135deg,#081a35f5,#050b18f7);color:#f5f4f1;box-shadow:0 10px 34px #0007,0 0 22px #00c6ff18;backdrop-filter:blur(12px)}
   #${ROOT_ID} .gg-campaign-card:before{content:"";position:absolute;inset:0 auto 0 0;width:3px;background:linear-gradient(180deg,#24efff,#007bff)}
   #${ROOT_ID} .gg-campaign-kicker{display:flex;align-items:center;gap:7px;margin-bottom:5px;color:#24efff;font:800 9px/1.2 Inter,Arial,sans-serif;letter-spacing:1.5px;text-transform:uppercase}
   #${ROOT_ID} .gg-campaign-kicker:before{content:"";width:6px;height:6px;border-radius:50%;background:#24efff;box-shadow:0 0 10px #24efff}
   #${ROOT_ID} .gg-campaign-title{display:block;font:800 17px/1.15 Inter,Arial,sans-serif}
   #${ROOT_ID} .gg-campaign-message{display:block;margin-top:4px;color:#b9c9dc;font:500 11px/1.4 Inter,Arial,sans-serif}
   #${ROOT_ID} .gg-campaign-spark{position:absolute;color:#24efff;opacity:.72;font-size:12px;animation:gg-campaign-float 3.8s ease-in-out infinite}
   #${ROOT_ID} .gg-campaign-spark:nth-last-child(3){top:9px;right:13px}
   #${ROOT_ID} .gg-campaign-spark:nth-last-child(2){bottom:9px;right:27px;animation-delay:-1.5s;color:#007bff}
   #${ROOT_ID} .gg-campaign-spark:last-child{top:26px;right:8px;font-size:8px;animation-delay:-2.3s}
   #${ROOT_ID}[data-effect="confetti"] .gg-campaign-spark{transform:rotate(35deg)}
   #${ROOT_ID}[data-effect="snow"] .gg-campaign-spark{font-size:13px}
   #${ROOT_ID}[data-effect="orbit"] .gg-campaign-spark{font-size:16px}
   @keyframes gg-campaign-float{0%,100%{translate:0 0;opacity:.45}50%{translate:0 -5px;opacity:1}}
   @media(max-width:620px){#${ROOT_ID}{right:10px;bottom:82px;width:min(270px,calc(100vw - 20px))}#${ROOT_ID} .gg-campaign-card{padding:10px 13px 11px 15px}#${ROOT_ID} .gg-campaign-title{font-size:15px}}
   @media(prefers-reduced-motion:reduce){#${ROOT_ID} .gg-campaign-spark{animation:none!important}}
  `;document.head.appendChild(s);
 }
 function render(){
  const id=activeId(),item=read().find(x=>x&&x.id===id);let root=document.getElementById(ROOT_ID);
  if(!item){root?.remove();return}
  styles();if(!root){root=document.createElement("aside");root.id=ROOT_ID;root.setAttribute("aria-label","Campaña visual activa");root.setAttribute("aria-live","polite");document.body.appendChild(root)}
  root.dataset.effect=["sparkles","confetti","snow","orbit"].includes(item.effect)?item.effect:"sparkles";root.replaceChildren();
  const card=document.createElement("div");card.className="gg-campaign-card";
  const kicker=document.createElement("span");kicker.className="gg-campaign-kicker";kicker.textContent=item.typeLabel||"CAMPAÑA ESPECIAL";
  const title=document.createElement("strong");title.className="gg-campaign-title";title.textContent=item.name||"Campaña especial";card.append(kicker,title);
  if(item.message){const msg=document.createElement("span");msg.className="gg-campaign-message";msg.textContent=item.message;card.appendChild(msg)}
  ["✦","·","✧"].forEach(symbol=>{const el=document.createElement("span");el.className="gg-campaign-spark";el.setAttribute("aria-hidden","true");el.textContent=symbol;card.appendChild(el)});
  root.appendChild(card);
 }
 function start(){render();window.addEventListener("storage",e=>{if(!e.key||e.key===LIST_KEY||e.key===ACTIVE_KEY)render()});window.addEventListener("gg:campaign-change",render)}
 if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",start,{once:true});else start();
})();