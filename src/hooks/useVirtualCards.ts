import { createSignal, onCleanup } from 'solid-js';
import {
  clearCardSession,
  deactivateVirtualCard,
  fetchAllVirtualCards,
  fetchVirtualCardDetails,
  type SafeVirtualCard,
  type VirtualCardDetails,
} from '@/citiVanApi';
import {
  getCachedVirtualCards,
  saveCachedVirtualCards,
  type CachedVirtualCards,
} from '@/cardStorage';

export function useVirtualCards() {
  const [snapshot, setSnapshot] = createSignal<CachedVirtualCards>();
  const [isCached, setIsCached] = createSignal(false);
  const [isLoading, setIsLoading] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [refreshStatus, setRefreshStatus] = createSignal('');
  const [deactivatingCardId, setDeactivatingCardId] = createSignal<string | null>(null);
  const [loadingDetailsCardId, setLoadingDetailsCardId] = createSignal<string | null>(null);
  const [cardDetailsById, setCardDetailsById] = createSignal(new Map<string, VirtualCardDetails>());
  const busy = () => isLoading() || !!deactivatingCardId() || !!loadingDetailsCardId();
  const [batchResult, setBatchResult] = createSignal('');
  const [canStopBatch, setCanStopBatch] = createSignal(false);
  let detailSession = 0;
  let cacheReadStarted = false;
  const lifetime = new AbortController();

  onCleanup(() => {
    closeDashboard();
    lifetime.abort();
    clearCardSession();
  });

  function clearDetails() {
    detailSession++;
    setCardDetailsById(new Map());
  }

  async function restoreCache() {
    if (cacheReadStarted) return;
    cacheReadStarted = true;
    try {
      const cached = await getCachedVirtualCards();
      if (!cached || snapshot() || busy()) return;
      if (!Array.isArray(cached.cards) || !Number.isFinite(new Date(cached.savedAt).getTime())) {
        throw new Error('Invalid cache');
      }
      setSnapshot(cached);
      setIsCached(true);
    } catch {
      if (!snapshot() && !busy()) setError('Unable to read cached cards. Try Refresh.');
    }
  }

  async function publish(next: CachedVirtualCards) {
    setIsCached(false);
    setSnapshot(next);
    try {
      await saveCachedVirtualCards(next);
      setIsCached(true);
    } catch {
      setError('Could not update the local cache. Refresh after reopening the page.');
    }
  }

  async function loadCards(confirmed?: Set<string>) {
    clearDetails();
    setIsLoading(true);
    setError(null);
    setRefreshStatus('Refreshing virtual cards…');
    try {
      const result = await fetchAllVirtualCards(({ cardsFetched, pagesFetched }) => {
        setRefreshStatus(`Fetched ${cardsFetched} cards from ${pagesFetched} API call${pagesFetched === 1 ? '' : 's'}…`);
      }, lifetime.signal);
      if (lifetime.signal.aborted) return;
      if (confirmed && result.cards.some(card => confirmed.has(card.id) && card.status === 'ACTIVATED')) {
        throw new Error('Citi still lists the deactivated card as active. Refresh again later.');
      }
      await publish({ ...result, savedAt: Date.now() });
      setRefreshStatus(`Updated ${result.cards.length} card${result.cards.length === 1 ? '' : 's'}.`);
    } catch (cause) {
      setRefreshStatus(confirmed ? 'Card deactivated. List refresh failed.' : 'Refresh failed.');
      setError(cause instanceof Error ? cause.message : 'Unable to load cards');
    } finally {
      setIsLoading(false);
    }
  }

  function handleDeactivateCard(card: SafeVirtualCard) {
    if (window.confirm(`Deactivate virtual card ending in ${card.last4}? This cannot be undone.`)) {
      return deactivateCards([card]);
    }
  }

  async function deactivateCards(targets: SafeVirtualCard[]) {
    const current = snapshot();
    if (!current || busy() || !targets.length) return;
    const active = new Set(current.cards.filter(card => card.status === 'ACTIVATED'));
    if (targets.some(card => !active.has(card))) return;

    clearDetails();
    setCanStopBatch(targets.length > 1);
    setBatchResult('');
    setError(null);
    const confirmed = new Set<string>();
    let failure = '';
    try {
      for (const card of targets) {
        if (confirmed.size && !canStopBatch()) break;
        if (confirmed.size + 1 === targets.length) setCanStopBatch(false);
        setDeactivatingCardId(card.id);
        setRefreshStatus(`Deactivating ${confirmed.size + 1} of ${targets.length} · ending in ${card.last4}…`);
        try {
          await deactivateVirtualCard(card);
        } catch (cause) {
          failure = `Ending in ${card.last4} — ${cause instanceof Error ? cause.message : 'Unable to confirm deactivation.'}`;
          break;
        }
        confirmed.add(card.id);
        // Save each confirmed change before issuing the next irreversible request.
        await publish({
          ...current,
          cards: current.cards.map(item => confirmed.has(item.id) ? { ...item, status: 'DEACTIVATED' } : item),
        });
      }
      setCanStopBatch(false);
      if (confirmed.size && !lifetime.signal.aborted) await loadCards(confirmed);
      else setRefreshStatus('');
      if (targets.length > 1) {
        const skipped = targets.length - confirmed.size - (failure ? 1 : 0);
        setBatchResult(`${confirmed.size} of ${targets.length} deactivated. ${skipped} skipped. ${failure}`);
      } else if (failure) {
        setError(failure);
      }
    } finally {
      setCanStopBatch(false);
      setDeactivatingCardId(null);
    }
  }

  async function handleFetchCardDetails(card: SafeVirtualCard) {
    if (busy() || card.status !== 'ACTIVATED') return;
    const session = detailSession;
    setLoadingDetailsCardId(card.id);
    setError(null);
    setRefreshStatus(`Fetching details for card ending in ${card.last4}…`);
    try {
      const details = await fetchVirtualCardDetails(card, lifetime.signal);
      if (session !== detailSession) return;
      setCardDetailsById(current => new Map(current).set(card.id, details));
      setRefreshStatus(`Fetched details for card ending in ${card.last4}.`);
    } catch (cause) {
      if (session !== detailSession) return;
      setRefreshStatus('Card detail fetch failed.');
      setError(cause instanceof Error ? cause.message : 'Unable to fetch card details');
    } finally {
      setLoadingDetailsCardId(null);
    }
  }

  function closeDashboard() {
    setCanStopBatch(false);
    clearDetails();
    if (!isLoading() && !deactivatingCardId()) setRefreshStatus('');
  }

  return {
    snapshot, isCached, busy, isLoading, error, refreshStatus, deactivatingCardId,
    loadingDetailsCardId, cardDetailsById, closeDashboard, restoreCache,
    batchResult, deactivateCards, canStopBatch, stopBatch: () => setCanStopBatch(false),
    refresh: () => { setBatchResult(''); return loadCards(); },
    handleDeactivateCard, handleFetchCardDetails,
  };
}
