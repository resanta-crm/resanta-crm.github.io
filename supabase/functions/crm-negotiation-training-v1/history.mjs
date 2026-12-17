import { speakerCount } from './followup.mjs';

const retryWindow = 5 * 60_000;

function pointKey(row) {
  const normalized = value => String(value || '').trim().toLowerCase().replace(/\s+/g,' ');
  return JSON.stringify([!!row.archived_at, row.owner_id, row.client_id || normalized(row.prospect_name), normalized(row.city), normalized(row.address)]);
}

function classify(row, now) {
  if (row.review) return row.review.cases.some(item => item.score === null) ? 'work' : 'done';
  if (row.audio_state === 'ready') return 'work';
  if (row.audio_state === 'queued' || (row.audio_state === 'uploading' && now - Date.parse(row.created_at) < 60 * 60_000)) return 'processing';
  return 'problem';
}

export function historyRows(rows, view, page, now = Date.now()) {
  const entries = rows.map(row => {
    const {audio_parts, review, transcript, workbook_assessment, ...fields} = row;
    const workbook = workbook_assessment ?? review?.workbook;
    return {...fields, audio_available: !!audio_parts,
      voice_count: row.audio_state === 'ready' ? speakerCount(Array.isArray(transcript) ? transcript : []) : null,
      review: review ? {cases: review.cases.map(item => ({score:item.score}))} : null,
      workbook_grade: workbook ? {overall:workbook.overall,scored:workbook.scored,role_source:workbook.role_source} : null,
      queue:classify(row,now)};
  });
  const groups = new Map();
  const visible = [];
  // Every valid conversation keeps its own card. Nearby failed attempts remain available
  // inside the corresponding card, including if they themselves contain recoverable audio.
  for (const item of entries.filter(row => row.queue !== 'problem')) {
    visible.push(item);
    if (item.audio_state !== 'ready') continue;
    const key = pointKey(item);
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(item);
  }
  for (const item of entries.filter(row => row.queue === 'problem')) {
    const key = pointKey(item);
    const nearby = (groups.get(key) || []).filter(other =>
      (!item.visit_id || !other.visit_id || item.visit_id === other.visit_id) &&
      Math.abs(Date.parse(item.created_at)-Date.parse(other.created_at)) <= retryWindow);
    const parent = nearby.sort((a,b) => Number(b.audio_state === 'ready')-Number(a.audio_state === 'ready') ||
      Math.abs(Date.parse(item.created_at)-Date.parse(a.created_at))-Math.abs(Date.parse(item.created_at)-Date.parse(b.created_at)))[0];
    if (parent) (parent.attempts ||= []).push(item);
    else {
      visible.push(item);
      if (!groups.has(key)) groups.set(key,[]);
      groups.get(key).push(item);
    }
  }
  visible.sort((a,b) => Date.parse(b.created_at)-Date.parse(a.created_at) || a.id.localeCompare(b.id));
  const counts = {work:0,processing:0,problem:0,done:0,archive:0,all:0};
  for (const item of visible) {
    if (item.archived_at) item.queue = 'archive';
    else counts.all++;
    counts[item.queue]++;
  }
  const selected = view === 'all' ? visible.filter(item => !item.archived_at) : visible.filter(item => item.queue === view);
  const offset = page * 30;
  return {rows:selected.slice(offset,offset+30),more:selected.length>offset+30,counts};
}
