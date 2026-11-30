/* RESANTA CRM v23.6.126 · PROMOTIONS CONTROL ASSESSMENT SYNC
 * UI-only consistency layer:
 * The control block gives one specific action instead of a second assessment.
 * No data writes. No polling. No MutationObserver.
 */
(function(){
'use strict';
if(window.RESANTA_PROMOTIONS_CONTROL_ASSESSMENT_SYNC_V236126)return;
const V='v23.6.126';
const safe=v=>String(v??'');
function actionFrom(root){
  return root?.querySelector?.('.promo-control-action-v236125')||null;
}
function paintCard(card){
  const action=actionFrom(card),badges=card.querySelectorAll('.promo-badge');
  if(badges.length<2)return;
  const badge=badges[1];
  // The separate control block already shows the next action and its owner.
  if(action)badge.hidden=true;
}
function paintCards(){document.querySelectorAll('#promo-list .promo-card').forEach(paintCard)}
function paintDetail(){
  const root=document.getElementById('promotion-detail-body');if(!root)return;
  const assessment=[...root.querySelectorAll('.card')].find(x=>/^Оценка:/i.test(safe(x.textContent).trim()));
  if(assessment)assessment.hidden=true;
}
function repaint(){try{paintCards()}catch(e){console.warn(V+' cards',e)}try{paintDetail()}catch(e){console.warn(V+' detail',e)}}
function patch(){
  const rr=window.renderPromotions;
  if(typeof rr==='function'&&!rr.__promoControlAssessmentV236126){
    const base=rr;const wrapped=function(){const out=base.apply(this,arguments);repaint();return out};
    wrapped.__promoControlAssessmentV236126=true;wrapped.__base=base;window.renderPromotions=wrapped;try{renderPromotions=wrapped}catch(_){}
  }
  const od=window.openPromotionDetail;
  if(typeof od==='function'&&!od.__promoControlAssessmentV236126){
    const base=od;const wrapped=function(){const out=base.apply(this,arguments);repaint();return out};
    wrapped.__promoControlAssessmentV236126=true;wrapped.__base=base;window.openPromotionDetail=wrapped;try{openPromotionDetail=wrapped}catch(_){}
  }
  repaint();
}
patch();
window.RESANTA_PROMOTIONS_CONTROL_ASSESSMENT_SYNC_V236126=Object.freeze({version:V,uiOnly:true,noDataWrites:true,repaint});
})();
