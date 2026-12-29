const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const feedPath = new RegExp('/markdown-kufar/feed/(' + UUID + ')\\.xml$', 'i');
const photoPath = new RegExp('/markdown-kufar/photo/(' + UUID + ')/(' + UUID + ')\\.jpg$', 'i');

function clean(value) {
  return String(value).replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '')
}

function xml(value) {
  return clean(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function buildFeed(data, base) {
  const records = data.items.map(item => {
    const fields = {
      unid: item.id, region: 6, area: 18, category: 14010, type: 'sell',
      repair_tools: item.tool, condition: item.condition, remuneration_type: 1,
      subject: item.title, body: item.description, phone: data.phone, contact_person: 'Менеджер',
      price: Number(item.price).toFixed(2), currency: 'BYN'
    };
    const tags = Object.entries(fields).map(([name, value]) => {
      const content = ['subject','body','phone'].includes(name)
        ? '<![CDATA[' + clean(value).replaceAll(']]>', ']]]]><![CDATA[>') + ']]>'
        : xml(value);
      return '<' + name + '>' + content + '</' + name + '>';
    });
    const photos = item.photos.map(photo => {
      const url = base + '/photo/' + item.media_key + '/' + photo.id + '.jpg?v=' + encodeURIComponent(photo.version);
      return '<photo picture="' + xml(url) + '"/>';
    });
    return '<record>' + tags.join('') + '<photos>' + photos.join('') + '</photos></record>';
  });
  return '<?xml version="1.0" encoding="UTF-8"?>\n<uedb><records>' + records.join('\n') + '</records></uedb>';
}

export function createHandler({url, key, fetcher = fetch}) {
  const base = url.replace(/\/$/, '');
  const serverHeaders = { apikey: key, Authorization: 'Bearer ' + key };
  const safeHeaders = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
  const reply = (status, body = null, headers = {}) => new Response(body, {status, headers: {...safeHeaders, ...headers}});

  async function rpc(name, args) {
    const result = await fetcher(base + '/rest/v1/rpc/' + name, {
      method: 'POST', headers: {...serverHeaders, 'Content-Type': 'application/json'}, body: JSON.stringify(args)
    });
    if (!result.ok) throw new Error('RPC unavailable');
    return await result.json();
  }

  return async request => {
    if (!['GET','HEAD'].includes(request.method)) return reply(405, null, {Allow:'GET, HEAD'});
    const path = new URL(request.url).pathname;
    const matchFeed = feedPath.exec(path);
    const matchPhoto = photoPath.exec(path);
    try {
      if (matchFeed) {
        const data = await rpc('markdown_kufar_export_v1', {p_key: matchFeed[1]});
        if (!data) return reply(404);
        const body = buildFeed(data, base + '/functions/v1/markdown-kufar');
        return reply(200, request.method === 'HEAD' ? null : body, {'Content-Type':'application/xml; charset=utf-8'});
      }
      if (!matchPhoto) return reply(404);
      const object = await rpc('markdown_kufar_asset_v1', {p_key:matchPhoto[1], p_photo:matchPhoto[2]});
      if (!object) return reply(404);
      const file = await fetcher(base + '/storage/v1/object/authenticated/markdown-photos/' + object.split('/').map(encodeURIComponent).join('/'), {
        method:request.method, headers:serverHeaders
      });
      if (!file.ok) return reply(file.status === 404 ? 404 : 503);
      const type = (file.headers.get('Content-Type') || '').split(';')[0];
      if (!['image/jpeg','image/webp','image/png'].includes(type)) return reply(503);
      const headers = {'Content-Type': type};
      if (file.headers.has('Content-Length')) headers['Content-Length'] = file.headers.get('Content-Length');
      return reply(200, request.method === 'HEAD' ? null : file.body, headers);
    } catch {
      return reply(503, null, {'Retry-After':'60'});
    }
  };
}
