// Read only the seller's active cards. The CRM records a link only after matching
// both the approved price and product model to the pending unit.
(async()=>{
  for(let n=0;n<60;n++){
    const articles=[...document.querySelectorAll('article')];
    const tabs=[...document.querySelectorAll('[role="tab"]')];
    const active=tabs.find(tab=>/Активные/.test(tab.textContent||''));
    const expected=Number((active?.textContent||'').match(/\d+/)?.[0]||0);
    if(active && articles.length>=expected){
      const ads=articles.map(article=>{
        const link=article.querySelector('a[href*="/item/"]:has(h3)');
        const url=link?.getAttribute('href')||'';
        const price=(link?.querySelector('p:last-of-type')?.textContent||'').replace(/\s/g,'').replace(',','.');
        return {url:url.replace(/^http:/,'https:'),title:link?.querySelector('h3')?.textContent?.trim()||'',price:Number.parseFloat(price)};
      }).filter(ad=>/^https:\/\/www\.kufar\.by\/item\/[0-9]+$/.test(ad.url)&&ad.title&&Number.isFinite(ad.price));
      chrome.runtime.sendMessage({type:'profile',ads}).catch(()=>{});
      return;
    }
    await new Promise(resolve=>setTimeout(resolve,250));
  }
  chrome.runtime.sendMessage({type:'profile',ads:[]}).catch(()=>{});
})();
