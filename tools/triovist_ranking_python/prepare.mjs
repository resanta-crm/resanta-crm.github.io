import {readFileSync} from 'node:fs';
import {prepareRankingInput} from '../../supabase/functions/_shared/triovist-ranking/research.mjs';

// This subprocess receives no credentials and never accesses the network.
try {
  const {snapshot,group_id,source_at}=JSON.parse(readFileSync(0,'utf8'));
  process.stdout.write(JSON.stringify(prepareRankingInput(snapshot,group_id,source_at)));
} catch {
  process.exitCode=2;
}
