(function () {
 'use strict';
 const esc=value=>String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
 const hintFor=target=>target?.closest?.('.crm-workspace-help');
 window.crmWorkspaceHelp=(label,content,{floating=false,question=false}={})=>'<details class="crm-workspace-help"'+(floating?' data-floating':'')+'><summary aria-label="'+esc(label)+'">'+(question?'?':'✦')+'</summary>'+
  '<div class="crm-workspace-help-body"><strong>'+esc(label)+'</strong><div>'+content+'</div></div></details>';

 function position(hint){
  const body=hint.lastElementChild;
  const anchor=hint.getBoundingClientRect();
  const left=Math.max(12,Math.min(anchor.left,window.innerWidth-body.offsetWidth-12));
  if(hint.hasAttribute('data-floating')){
   body.style.left=left+'px';
   body.style.top=(anchor.bottom+body.offsetHeight<=window.innerHeight-12
    ?anchor.bottom:Math.max(12,anchor.top-body.offsetHeight))+'px';
  }else body.style.left=(left-anchor.left)+'px';
 }
 document.addEventListener('pointerover',event=>{
  const hint=hintFor(event.target);
  if(event.pointerType!=='mouse'||!hint||hint.open||hint.contains(event.relatedTarget))return;
  hint.dataset.hoverOpen='1';
  hint.open=true;
  position(hint);
 });
 document.addEventListener('pointerout',event=>{
  const hint=hintFor(event.target);
  if(!hint?.dataset.hoverOpen||hint.contains(event.relatedTarget))return;
  hint.open=false;
  delete hint.dataset.hoverOpen;
 });
 document.addEventListener('click',event=>{
  const hint=hintFor(event.target);
  if(!hint||event.target.closest?.('summary')!==hint.firstElementChild)return;
  if(hint.dataset.hoverOpen){event.preventDefault();delete hint.dataset.hoverOpen;}
 });
 document.addEventListener('toggle',event=>{
  if(event.target.matches?.('.crm-workspace-help[open]'))position(event.target);
 },true);
 function positionOpenRows(){
  document.querySelectorAll('.crm-workspace-help[data-floating][open]').forEach(hint=>{
   const rect=hint.getBoundingClientRect();
   if(rect.bottom<0||rect.top>window.innerHeight){hint.open=false;delete hint.dataset.hoverOpen;}
   else position(hint);
  });
 }
 window.addEventListener('scroll',positionOpenRows,{capture:true,passive:true});
 window.addEventListener('resize',positionOpenRows,{passive:true});
 document.addEventListener('keydown',event=>{
  const hint=hintFor(event.target);
  if(event.key!=='Escape'||!hint?.open)return;
  delete hint.dataset.hoverOpen;
  hint.open=false;
  hint.firstElementChild.focus();
 });
})();
