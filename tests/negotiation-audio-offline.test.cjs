const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');

const source = readFileSync('assets/298-crm-negotiations-v1.js', 'utf8');
const fields = ['page-negotiations','nav-sales','modal-add-client','modal-quick-visit','qv-title','qv-addr','nt-quick-notice'];
const fixture = '<!doctype html><meta charset="utf-8"><div id="app">' +
  fields.map(id => '<div id="' + id + '"></div>').join('') +
  '<input id="qv-client-id" value="11111111-1111-4111-a111-111111111111"><dialog id="neg-training-dialog"></dialog></div>';

test('Offline recording survives reload, stays with its account and retries one server upload', {timeout:30000}, async () => {
  const {chromium} = require(process.env.CRM_PLAYWRIGHT_MODULE || 'playwright');
  const browser = await chromium.launch({executablePath:process.env.CRM_CHROMIUM_PATH});
  try {
    const page = await browser.newPage();
    const calls = [];
    let completed = false;
    await page.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname === '/') return route.fulfill({contentType:'text/html',body:fixture});
      if (url.pathname === '/local-audio.m4a') return route.fulfill({body:'offline-audio',contentType:'audio/mp4'});
      if (!url.pathname.includes('crm-negotiation-training')) return route.abort();
      const part = url.searchParams.has('part');
      const body = part ? Object.fromEntries(url.searchParams) : request.postDataJSON();
      const action = part ? 'part' : body.action;
      calls.push({action,id:body.id});
      if (part) assert.equal(request.postDataBuffer().toString(),'offline-audio');
      if (action === 'complete' && !completed) {
        completed = true;
        // The server received the recording but the client lost the reply.
        return route.abort();
      }
      return route.fulfill({json:{row:{audio_state:completed ? 'queued':'draft',id:body.id},rows:[],managers:[],partSize:65536}});
    });
    const open = async (id, online, kind) => {
      await page.goto('http://localhost:19171/');
      await page.evaluate(({id,online,kind}) => {
        const actor = {id,role:'manager',access_scope:'standard',region:'Витебск'};
        Object.assign(window,{
          currentUser:actor,currentProfile:actor,qvRoutePlanId:null,allVisits:[],
          goPage:() => document.getElementById('page-negotiations').classList.add('active'),
          SUPABASE_URL:location.origin,SUPABASE_KEY:'test',
          db:{auth:{getSession:async () => ({data:{session:{user:actor,access_token:'test'}}})}},
        });
        Object.defineProperty(navigator,'onLine',{value:online});
        document.getElementById('qv-title').textContent = 'Тестовая точка';
        if (kind === 'native') {
          window.Capacitor = {
            getPlatform:() => 'android',isPluginAvailable:() => true,convertFileSrc:() => '/local-audio.m4a',
            Plugins:{NegotiationAudio:{
              async start({session}) { localStorage.setItem('test-native-session',session); },
              async stop({session}) {
                if (session !== localStorage.getItem('test-native-session')) throw {code:'recording_ended'};
                return {path:'file:///private.m4a'};
              },
              async discardRecording() {
                localStorage.removeItem('test-native-session');
                localStorage.setItem('test-native-discard','yes');
              },
            }},
          };
        } else {
          Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:async () => ({getTracks:() => [{stop(){}}]})}});
          window.MediaRecorder = class {
            static isTypeSupported() { return true; }
            constructor() { this.mimeType = 'audio/webm'; }
            start(ms) {
              if (!ms) throw Error('Expected periodic chunks');
              this.state = 'recording';
              this.ondataavailable({data:new Blob(['fragment'],{type:'audio/webm'})});
            }
            stop() { this.state = 'inactive'; this.onstop?.(); }
          };
        }
      }, {id,online,kind});
      await page.addScriptTag({content:source});
    };
    const dialog = page.locator('#neg-training-dialog');
    const button = (label,scope=page) => scope.getByRole('button',{name:label,exact:true});
    const startRecording = async () => {
      await page.evaluate(() => crmNegotiations.recordVisit('quick'));
      await dialog.locator('input[type=checkbox]').check();
      await button('Начать запись',dialog).click();
      await dialog.getByText('Идёт запись',{exact:true}).waitFor();
    };
    await open('owner',false,'native');
    await startRecording();
    await button('Остановить и отправить',dialog).click();
    await dialog.getByText(/После подключения её можно отправить/).waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem('test-native-discard')),'yes');
    assert.equal(calls.length,0);

    await open('another-account',true,'native');
    await page.evaluate(() => crmNegotiations.open());
    await page.getByText('Переговоры',{exact:true}).waitFor();
    assert.equal(await button('Открыть запись').count(),0);

    const sendDraft = async (owner,kind) => {
      await open(owner,true,kind);
      await page.evaluate(() => crmNegotiations.open());
      await button('Открыть запись').click();
      await dialog.getByText('Запись восстановлена с этого устройства.').waitFor();
      await button('Отправить на расшифровку',dialog).click();
    };
    await sendDraft('owner','native');
    await dialog.getByText(/Запись осталась на устройстве/).waitFor();
    await sendDraft('owner','native');
    await dialog.waitFor({state:'hidden'});
    const uploads=calls.filter(call=>['create','start','part','complete'].includes(call.action));
    assert.deepEqual(uploads.map(call=>call.action),['create','start','part','complete','create','complete']);
    assert(uploads.every(call=>call.id===uploads[0].id));

    await open('browser-owner',false,'browser');
    await startRecording();
    await page.waitForFunction(() => new Promise(resolve => {
      const db = indexedDB.open('resanta-negotiation-audio', 1);
      db.onsuccess = () => {
        const read = db.result.transaction('chunks').objectStore('chunks').getAll();
        read.onsuccess = () => { db.result.close(); resolve(read.result.some(chunk => chunk.owner==='browser-owner')); };
      };
      db.onerror = () => resolve(false);
    }));
    await open('browser-owner',true,'browser');
    await page.evaluate(() => crmNegotiations.open());
    await button('Открыть запись').click();
    await dialog.getByText('Запись восстановлена с этого устройства.').waitFor();
  } finally { await browser.close(); }
});
