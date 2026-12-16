import { strategyWorker } from '../_shared/triovist-ranking/strategy-worker.mjs';

Deno.serve(strategyWorker({
  url: Deno.env.get('SUPABASE_URL') ?? '',
  secretKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  cronKey: Deno.env.get('TRIOVIST_STRATEGY_CRON_KEY') ?? '',
}));
