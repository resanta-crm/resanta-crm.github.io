const root = 'https://trans.hd-resanta.ru/api/v1';
export const fileLimit = 160 * 1024 * 1024;
export const audioTypes = new Map([
  ['audio/mpeg', 'mp3'], ['audio/mp4', 'm4a'], ['audio/x-m4a', 'm4a'],
  ['video/mp4', 'mp4'], ['audio/aac', 'aac'], ['audio/ogg', 'ogg'],
  ['audio/webm', 'webm'], ['video/webm', 'webm'], ['audio/wav', 'wav'],
  ['audio/x-wav', 'wav'], ['audio/flac', 'flac'],
]);

export const brandPrompt = 'Торговые марки инструмента и техники: Ресанта, Хутер, Вихрь, Евролюкс. В русской расшифровке пиши эти названия именно так.';

export function normalizeBrandText(text) {
  const explicitBrands = /(?:бренд(?:ы|ов)?|торговые марки)/iu.test(text);
  const token = (variants) => new RegExp('(?<![\\p{L}\\p{N}])(?:' + variants + ')(?![\\p{L}\\p{N}])', 'giu');
  const canonical = text
    .replace(token('Resanta|Ресанто|Рисанта|Ресанта'), 'Ресанта')
    .replace(token('Huter|Хутер'), 'Хутер')
    .replace(token('Eurolux|Euro[ -]lux|Евро[ -]люкс|Евролюкс'), 'Евролюкс');
  const otherBrands = ['Ресанта', 'Евролюкс', 'Вихрь'].filter(name => token(name).test(canonical));
  return explicitBrands && otherBrands.length >= 2 ? canonical.replace(token('Фитер'), 'Хутер') : canonical;
}

export function createScribe(key, request = fetch) {
  async function call(method, path, options = {}) {
    if (!key) throw Object.assign(Error('scribe_not_configured'), {status: 503});
    const response = await request(root + path, {
      method, redirect: 'error', signal: AbortSignal.timeout(24_000),
      headers: {Authorization: 'Bearer ' + key, Accept: 'application/json', ...options.headers},
      body: options.body,
    }).catch(() => { throw Object.assign(Error('scribe_unavailable'), {status: 503}); });
    if (!response.ok) {
      const status = response.status;
      const code = status === 429 ? 'scribe_queue_full' : status === 409 ? 'scribe_busy' : 'scribe_unavailable';
      throw Object.assign(Error(code), {status: status === 429 ? 429 : status === 409 ? 409 : 503, upstream: status});
    }
    return response.json();
  }

  const pathFor = (base, id) => base + '/' + encodeURIComponent(id);
  const form = (name, field, filename) => {
    const body = new FormData();
    if (filename) body.set(name, field, filename);
    else body.set(name, field);
    return {body};
  };
  return {
    start: (name, size, type) => call('POST', '/uploads', {
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({name, size_bytes: size, content_type: type, language: 'ru', diarize: true, prompt: brandPrompt}),
    }),
    part: (id, index, blob) => call('POST', pathFor('/uploads', id) + '/parts/' + index, form('chunk', blob, 'part')),
    complete: id => call('POST', pathFor('/uploads', id) + '/complete', form('done', '1')),
    jobs: () => call('GET', '/jobs'),
    status: id => call('GET', pathFor('/jobs', id)),
    result: id => call('GET', pathFor('/jobs', id) + '/result?format=json'),
    audio: async id => {
      for (const url of [root + '/jobs/' + encodeURIComponent(id) + '/audio',
        new URL(root).origin + '/api/checks/' + encodeURIComponent(id) + '/audio']) {
        const result = await request(url,{
          method:'GET', redirect:'error', signal:AbortSignal.timeout(15_000),
          headers:{Authorization:'Bearer '+key,Accept:'audio/*,video/mp4'},
        });
        if (!result.ok) {
          if ([401,403,404,405].includes(result.status)) {
            console.info('negotiation_legacy_audio_endpoint',new URL(url).pathname.includes('/checks/')?'checks':'jobs',result.status);
            continue;
          }
          throw Error('provider_audio_unavailable');
        }
        const type = result.headers.get('Content-Type')?.split(';')[0];
        const maxBytes=20*1024*1024;
        if (!audioTypes.has(type) || Number(result.headers.get('Content-Length')) > maxBytes || !result.body) {
          console.info('negotiation_legacy_audio_response',audioTypes.has(type)?'oversize_or_empty':'unsupported_content');
          continue;
        }
        const reader=result.body.getReader();
        const chunks=[];
        let size=0;
        while (true) {
          const {value,done}=await reader.read();
          if (done) break;
          size+=value.length;
          if (size>maxBytes) {await reader.cancel(); return null;}
          chunks.push(value);
        }
        return new Blob(chunks,{type});
      }
      return null;
    },
    remove: id => call('DELETE', pathFor('/jobs', id)),
  };
}

export function normalizeTranscript(value) {
  const segments = (Array.isArray(value?.segments) ? value.segments : []).flatMap(segment => {
    const text = typeof segment?.text === 'string' ? segment.text.trim() : '';
    if (!text || !Number.isFinite(segment.start) || segment.start < 0) return [];
    const rawSpeaker = segment.speaker ?? segment.speaker_id;
    const speaker = typeof rawSpeaker === 'string' || Number.isSafeInteger(rawSpeaker)
      ? String(rawSpeaker).trim().slice(0,50) || null : null;
    return [{time: segment.start, speaker, text: normalizeBrandText(text)}];
  });
  return segments;
}
