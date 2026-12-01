// Dispatchers share one fail-closed switch. Bot links and on-demand replies are separate.
export async function leraTelegramEnabled(service) {
  try {
    const result = await service.from('crm_telegram_runtime')
      .select('value').eq('key', 'lera_telegram_notifications').maybeSingle();
    return !result.error && result.data?.value?.enabled === true;
  } catch {
    return false;
  }
}
