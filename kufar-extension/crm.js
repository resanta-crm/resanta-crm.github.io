window.addEventListener('message', async event => {
  if (event.source !== window || event.origin !== location.origin ||
      event.data?.type !== 'resanta-kufar-fill') return;
  const {requestId, payload} = event.data;
  if (!requestId || !payload || !Array.isArray(payload.photos)) return;
  try {
    const response = await chrome.runtime.sendMessage({type: 'prepare', payload});
    if (!response?.ok) throw Error(response?.error || 'Не удалось открыть Kufar');
    window.postMessage({type: 'resanta-kufar-ready', requestId}, location.origin);
  } catch (error) {
    window.postMessage({type: 'resanta-kufar-error', requestId, message: error.message}, location.origin);
  }
});
