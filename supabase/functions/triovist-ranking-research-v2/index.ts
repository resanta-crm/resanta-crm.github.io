import { rankingWorker } from '../_shared/triovist-ranking/worker.mjs';

const worker = rankingWorker({
  url: Deno.env.get('SUPABASE_URL') ?? '',
  secretKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  cronKey: Deno.env.get('TRIOVIST_RANKING_CRON_KEY') ?? '',
  includeStrategy: true,
});

Deno.serve(worker);
