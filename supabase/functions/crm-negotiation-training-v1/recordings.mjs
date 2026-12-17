import { audioTypes, normalizeTranscript } from './scribe.mjs';
import { speakerCount } from './followup.mjs';

export const bucket = 'crm-negotiation-audio-v1';
export const partSize = 4 * 1024 * 1024;
const table = 'crm_negotiation_training_v1';
const closed = '1970-01-01T00:00:00.000Z';
const after = seconds => new Date(Date.now() + seconds * 1000).toISOString();
const checked = (response, code = 'audio_storage_unavailable') => {
  if (response.error) throw Error(code);
  return response.data;
};
const partsFor = size => Math.ceil(size / partSize);
export const prefix = row => [row.workspace, row.id, row.audio_storage_id].join('/');
export const pathFor = (row,index) => prefix(row) + '/' + index;

export async function verifyParts(storage,row) {
  const count = partsFor(row.upload_size);
  const files = checked(await storage.list(prefix(row),{limit:64}));
  const sizes = new Map(files.map(file => [file.name, file.metadata?.size]));
  for (let i=0;i<count;i++) {
    if (Number(sizes.get(String(i))) !== Math.min(partSize,row.upload_size-i*partSize)) {
      throw Error('audio_parts_missing');
    }
  }
  return count;
}

export async function signedParts(storage,row) {
  if (!row.audio_parts || !row.audio_storage_id || !audioTypes.has(row.audio_type)) return null;
  const paths = Array.from({length:row.audio_parts},(_,index) => pathFor(row,index));
  const files = checked(await storage.createSignedUrls(paths,300));
  const byPath = new Map(files.map(file => [file.path,file]));
  const urls = paths.map(path => byPath.get(path));
  if (urls.some(file => !file?.signedUrl || file.error)) throw Error('audio_storage_unavailable');
  return {type:row.audio_type, size:row.upload_size, urls:urls.map(file => file.signedUrl)};
}

async function providerPart(storage,row,index) {
  const start = index * row.upload_part_size;
  const end = Math.min(start+row.upload_part_size,row.upload_size);
  const first = Math.floor(start/partSize), last = Math.floor((end-1)/partSize);
  const blobs = [];
  for (let n=first;n<=last;n++) {
    const part = checked(await storage.download(pathFor(row,n)));
    blobs.push(part.slice(Math.max(0,start-n*partSize),Math.min(partSize,end-n*partSize)));
  }
  const result = new Blob(blobs);
  if (result.size !== end-start) throw Error('audio_parts_missing');
  return result;
}

export async function completeProvider(scribe,row) {
  const name = providerName(row);
  try {
    const job = await scribe.complete(row.upload_id);
    if (!/^[a-f0-9]{32}$/i.test(job.id ?? '')) throw Error('invalid_provider_job');
    return job.id;
  } catch (error) {
    const jobs = await scribe.jobs().catch(() => null);
    const job = jobs?.jobs?.find(one => one.name === name ||
      (row.speaker_retry!=='queued' && String(one.name).startsWith('crm-' + row.id + '.')));
    if (!/^[a-f0-9]{32}$/i.test(job?.id ?? '')) throw error;
    return job.id;
  }
}
const providerName = row => 'crm-' + row.id + (row.speaker_retry==='queued'?'-speakers':'') + '.' + audioTypes.get(row.audio_type);

async function preserveLegacy(storage,scribe,row) {
  const audio = await scribe.audio(row.job_id);
  if (!audio || !audioTypes.has(audio.type) || !Number.isFinite(audio.size) ||
      audio.size < 1 || audio.size > 20*1024*1024) return null;
  const backup = {...row,audio_storage_id:row.id};
  for (let i=0;i<partsFor(audio.size);i++) {
    checked(await storage.upload(pathFor(backup,i),audio.slice(i*partSize,(i+1)*partSize),{upsert:true}));
  }
  return {audio_storage_id:row.id,audio_type:audio.type,audio_parts:partsFor(audio.size),upload_size:audio.size};
}

async function advance(storage,scribe,row) {
  if (!row.job_id) {
    if (!row.audio_parts || !row.audio_storage_id) throw Error('audio_parts_missing');
    if (!row.upload_id) {
      const result = await scribe.start(providerName(row),row.upload_size,row.audio_type);
      if (!result.upload_id || !Number.isInteger(result.chunk_size) || result.chunk_size < 1 ||
          result.chunk_size > 5*1024*1024 || result.total_parts !== Math.ceil(row.upload_size/result.chunk_size)) {
        throw Error('invalid_provider_upload');
      }
      return {upload_id:result.upload_id,upload_part_size:result.chunk_size,scribe_next_part:0};
    }
    let index=row.scribe_next_part;
    const count=Math.ceil(row.upload_size/row.upload_part_size);
    if (index<count) {
      await scribe.part(row.upload_id,index,await providerPart(storage,row,index));
      return {scribe_next_part:index+1};
    }
    return {job_id:await completeProvider(scribe,row),upload_id:null};
  }
  if (row.audio_state === 'queued' || row.speaker_retry==='queued') {
    const status = (await scribe.status(row.job_id)).status;
    if (status === 'done' || status === 'completed') {
      const transcript = normalizeTranscript(await scribe.result(row.job_id));
      if (row.speaker_retry==='queued') {
        const previous = row.transcript || [];
        const improved = speakerCount(transcript) > Math.max(1,speakerCount(previous)) &&
          transcript.length >= Math.ceil(previous.length/2);
        return improved?{
          transcript,transcript_previous:row.transcript_previous || previous,speaker_retry:'improved',
          visit_followup:null,followup_state:'pending',processing_error:null,
          workbook_assessment:null,workbook_state:'pending',workbook_attempts:0,workbook_next_poll_at:closed,
        }:{speaker_retry:'unchanged'};
      }
      return {audio_state:transcript.length?'ready':'error',transcript,processing_error:transcript.length?null:'no_speech'};
    }
    if (status === 'error' || status === 'failed' || status === 'cancelled') {
      return row.speaker_retry==='queued'?{speaker_retry:'failed'}:{audio_state:'error',processing_error:'scribe_failed'};
    }
    return {};
  }
  if (!row.audio_parts) {
    if (row.audio_storage_id) return {next_poll_at:after(12*3600)};
    const backup=await preserveLegacy(storage,scribe,row);
    // The legacy copy is the only source for playback. Keep it if the provider
    // does not expose the audio via its API.
    return backup ?? {next_poll_at:after(12*3600)};
  }
  try { await scribe.remove(row.job_id); }
  catch (error) { if (error?.upstream !== 404) throw error; }
  return {job_id:null};
}

export async function processOne(svc,scribe,row) {
  if (row.archived_at || row.next_poll_at > after(0) || row.busy_until > after(0)) return;
  const version=row.version+1;
  const claimed=checked(await svc.from(table).update({version,busy_until:after(90),next_poll_at:after(12)})
    .eq('id',row.id).is('archived_at',null).eq('version',row.version).lte('busy_until',after(0)).lte('next_poll_at',after(0))
    .select('id').maybeSingle(),'processing_claim_failed');
  if (!claimed) return;
  let patch;
  try {
    patch={next_poll_at:after(12),scribe_failures:0,...await advance(svc.storage.from(bucket),scribe,row)};
  } catch (error) {
    const failures=row.scribe_failures+1;
    const gone=error?.upstream===404;
    const retrySeconds=Math.min(900,30*2**Math.min(failures,5));
    patch={scribe_failures:failures,next_poll_at:after(retrySeconds)};
    if (gone || failures>=8) {
      if (row.speaker_retry==='queued') patch.speaker_retry='failed';
      else if (row.audio_state==='queued') {
        patch.audio_state='error';
        patch.processing_error=gone?'scribe_job_missing':'scribe_unavailable';
      }
      if (gone) patch.job_id=null;
    }
  }
  checked(await svc.from(table).update({...patch,busy_until:closed})
    .eq('id',row.id).eq('version',version),'processing_save_failed');
}

export async function processQueue(svc,scribe) {
  const rows=checked(await svc.from(table).select('*').is('archived_at',null)
    .or('audio_state.eq.queued,speaker_retry.eq.queued,and(audio_state.in.(ready,error),job_id.not.is.null)')
    .lte('next_poll_at',after(0)).lte('busy_until',after(0))
    .order('next_poll_at').order('created_at').limit(8),'processing_list_failed');
  const results=await Promise.allSettled(rows.map(row=>processOne(svc,scribe,row)));
  return {handled:results.length,failed:results.filter(item=>item.status==='rejected').length};
}
