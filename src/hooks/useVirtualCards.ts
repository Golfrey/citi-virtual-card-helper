import { createSignal } from 'solid-js';
import {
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
  let detailSession = 0;
  let cacheReadStarted = false;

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

  async function loadCards(confirmedId?: string) {
    clearDetails();
    setIsLoading(true);
    setError(null);
    setRefreshStatus('Refreshing virtual cards…');
    try {
      const result = await fetchAllVirtualCards(({ cardsFetched, pagesFetched }) => {
        setRefreshStatus(`Fetched ${cardsFetched} cards from ${pagesFetched} API call${pagesFetched === 1 ? '' : 's'}…`);
      });
      if (confirmedId && result.cards.some(card => card.id === confirmedId && card.status === 'ACTIVATED')) {
        throw new Error('Citi still lists the deactivated card as active. Refresh again later.');
      }
      await publish({ ...result, savedAt: Date.now() });
      setRefreshStatus(`Updated ${result.cards.length} card${result.cards.length === 1 ? '' : 's'}.`);
    } catch (cause) {
      setRefreshStatus(confirmedId ? 'Card deactivated. List refresh failed.' : 'Refresh failed.');
      setError(cause instanceof Error ? cause.message : 'Unable to load cards');
    } finally {
      setIsLoading(false);
    }
  }

  async function handleDeactivateCard(card: SafeVirtualCard) {
    const current = snapshot();
    if (!current || busy() || card.status !== 'ACTIVATED') return;
    if (!window.confirm(`Deactivate virtual card ending in ${card.last4}? This cannot be undone.`)) return;

    setDeactivatingCardId(card.id);
    setError(null);
    setRefreshStatus(`Deactivating card ending in ${card.last4}…`);
    try {
      await deactivateVirtualCard(card);
      // Preserve the confirmed change even if the follow-up list request fails.
      clearDetails();
      await publish({
        ...current,
        cards: current.cards.map(item => item.id === card.id ? { ...item, status: 'DEACTIVATED' } : item),
      });
      await loadCards(card.id);
    } catch (cause) {
      setRefreshStatus('Deactivation not confirmed.');
      setError(cause instanceof Error ? cause.message : 'Unable to deactivate card');
    } finally {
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
      const details = await fetchVirtualCardDetails(card);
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
    clearDetails();
    if (!isLoading() && !deactivatingCardId()) setRefreshStatus('');
  }

  return {
    snapshot, isCached, busy, isLoading, error, refreshStatus, deactivatingCardId,
    loadingDetailsCardId, cardDetailsById, closeDashboard, restoreCache,
    refresh: () => loadCards(), handleDeactivateCard, handleFetchCardDetails,
  };
}
