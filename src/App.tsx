import { For, Show, createMemo, createSignal, onCleanup, onMount } from 'solid-js';
import type { Component } from 'solid-js';

import { Button } from '@/components/ui/button';
import {
  deactivateVirtualCard,
  fetchAllVirtualCards,
  fetchVirtualCardDetails,
} from '@/citiVanApi';
import type { SafeVirtualCard, VirtualCardDetails } from '@/citiVanApi';
import { getCachedVirtualCards, saveCachedVirtualCards } from '@/cardStorage';

type Position = {
  x: number;
  y: number;
};

type SortDirection = 'newest' | 'oldest';
type StatusFilter = 'ALL' | 'ACTIVATED' | 'DEACTIVATED';

const STORAGE_KEY = 'citi-virtual-card-helper-position-v2';
const DASHBOARD_STORAGE_KEY = 'citi-virtual-card-helper-dashboard-position';
const BUTTON_WIDTH = 164;
const BUTTON_HEIGHT = 40;
const DASHBOARD_WIDTH = 760;
const DASHBOARD_HEIGHT_OFFSET = 32;
const EDGE_PADDING = 16;

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function getInitialPosition(): Position {
  const fallback = {
    x: EDGE_PADDING,
    y: EDGE_PADDING,
  };

  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (!saved) return fallback;

    const parsed = JSON.parse(saved) as Partial<Position>;
    if (typeof parsed.x !== 'number' || typeof parsed.y !== 'number') {
      return fallback;
    }

    return {
      x: clamp(parsed.x, EDGE_PADDING, window.innerWidth - BUTTON_WIDTH - EDGE_PADDING),
      y: clamp(parsed.y, EDGE_PADDING, window.innerHeight - BUTTON_HEIGHT - EDGE_PADDING),
    };
  } catch {
    return fallback;
  }
}

function formatDate(timestamp: number | null) {
  if (!timestamp) return '—';

  return new Intl.DateTimeFormat('en-US', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(timestamp));
}

function formatLimit(amount: number) {
  return amount > 0
    ? new Intl.NumberFormat('en-US', {
        currency: 'USD',
        maximumFractionDigits: 0,
        style: 'currency',
      }).format(amount)
    : 'None';
}

function getCardSearchText(card: SafeVirtualCard) {
  return [
    card.nickname,
    card.parentCardName,
    card.last4,
    card.expiry,
    card.status,
    formatDate(card.createdAtMs),
    formatLimit(card.dailyLimit),
  ]
    .join(' ')
    .toLowerCase();
}

function getDashboardSize() {
  return {
    height: Math.max(window.innerHeight - DASHBOARD_HEIGHT_OFFSET, 320),
    width: Math.min(DASHBOARD_WIDTH, window.innerWidth - EDGE_PADDING * 2),
  };
}

function getInitialDashboardPosition(): Position {
  const size = getDashboardSize();
  const fallback = {
    x: EDGE_PADDING,
    y: EDGE_PADDING,
  };

  try {
    const saved = localStorage.getItem(DASHBOARD_STORAGE_KEY);
    if (!saved) return fallback;

    const parsed = JSON.parse(saved) as Partial<Position>;
    if (typeof parsed.x !== 'number' || typeof parsed.y !== 'number') {
      return fallback;
    }

    return {
      x: clamp(parsed.x, EDGE_PADDING, window.innerWidth - size.width - EDGE_PADDING),
      y: clamp(parsed.y, EDGE_PADDING, window.innerHeight - size.height - EDGE_PADDING),
    };
  } catch {
    return fallback;
  }
}

const App: Component = () => {
  const [position, setPosition] = createSignal<Position>(getInitialPosition());
  const [dashboardPosition, setDashboardPosition] = createSignal<Position>(
    getInitialDashboardPosition(),
  );
  const [isDragging, setIsDragging] = createSignal(false);
  const [isDashboardDragging, setIsDashboardDragging] = createSignal(false);
  const [isDashboardOpen, setIsDashboardOpen] = createSignal(false);
  const [cards, setCards] = createSignal<SafeVirtualCard[]>([]);
  const [isLoading, setIsLoading] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [cacheSavedAt, setCacheSavedAt] = createSignal<number | null>(null);
  const [parentFilter, setParentFilter] = createSignal('ALL');
  const [statusFilter, setStatusFilter] = createSignal<StatusFilter>('ALL');
  const [sortDirection, setSortDirection] = createSignal<SortDirection>('newest');
  const [searchTerm, setSearchTerm] = createSignal('');
  const [refreshStatus, setRefreshStatus] = createSignal('');
  const [deactivatingCardId, setDeactivatingCardId] = createSignal<string | null>(null);
  const [loadingDetailsCardId, setLoadingDetailsCardId] = createSignal<string | null>(null);
  const [cardDetailsById, setCardDetailsById] = createSignal(
    new Map<string, VirtualCardDetails>(),
  );

  let buttonRef: HTMLButtonElement | undefined;
  let dashboardRef: HTMLElement | undefined;
  let dragStart: Position | undefined;
  let startPosition: Position | undefined;
  let dashboardDragStart: Position | undefined;
  let dashboardStartPosition: Position | undefined;
  let pendingButtonPosition: Position | undefined;
  let pendingDashboardPosition: Position | undefined;
  let animationFrameId = 0;
  let dragDistance = 0;
  let suppressNextClick = false;

  const parentCards = createMemo(() => {
    const parentCardMap = new Map<string, string>();

    for (const card of cards()) {
      parentCardMap.set(card.parentCardId, card.parentCardName);
    }

    return Array.from(parentCardMap, ([id, name]) => ({ id, name })).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
  });

  const selectionCards = createMemo(() => {
    const query = searchTerm().trim().toLowerCase();

    return cards()
      .filter((card) => parentFilter() === 'ALL' || card.parentCardId === parentFilter())
      .filter((card) => !query || getCardSearchText(card).includes(query));
  });

  const selectionCounts = createMemo(() => {
    const selectedCards = selectionCards();

    return {
      active: selectedCards.filter((card) => card.status === 'ACTIVATED').length,
      all: selectedCards.length,
      inactive: selectedCards.filter((card) => card.status === 'DEACTIVATED').length,
    };
  });

  const filteredCards = createMemo(() => {
    return selectionCards()
      .filter((card) => statusFilter() === 'ALL' || card.status === statusFilter())
      .sort((a, b) =>
        sortDirection() === 'newest'
          ? b.createdAtMs - a.createdAtMs
          : a.createdAtMs - b.createdAtMs,
      );
  });

  const buttonStyle = createMemo(() => ({
    cursor: isDragging() ? 'grabbing' : 'grab',
    left: '0px',
    top: '0px',
    transform: `translate3d(${position().x}px, ${position().y}px, 0)`,
    'will-change': 'transform',
  }));

  const dashboardStyle = createMemo(() => ({
    height: `${getDashboardSize().height}px`,
    left: '0px',
    top: '0px',
    transform: `translate3d(${dashboardPosition().x}px, ${dashboardPosition().y}px, 0)`,
    'will-change': 'transform',
  }));

  const cacheStatus = createMemo(() => {
    const savedAt = cacheSavedAt();
    if (!savedAt) return cards().length ? 'Loaded from this session.' : 'No cached cards yet.';

    return `Cached ${cards().length} cards at ${new Intl.DateTimeFormat('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      month: 'short',
      day: 'numeric',
    }).format(new Date(savedAt))}.`;
  });

  const savePosition = (nextPosition: Position) => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(nextPosition));
  };

  const saveDashboardPosition = (nextPosition: Position) => {
    localStorage.setItem(DASHBOARD_STORAGE_KEY, JSON.stringify(nextPosition));
  };

  const boundPosition = (nextPosition: Position) => ({
    x: clamp(
      nextPosition.x,
      EDGE_PADDING,
      window.innerWidth - (buttonRef?.offsetWidth ?? BUTTON_WIDTH) - EDGE_PADDING,
    ),
    y: clamp(
      nextPosition.y,
      EDGE_PADDING,
      window.innerHeight - (buttonRef?.offsetHeight ?? BUTTON_HEIGHT) - EDGE_PADDING,
    ),
  });

  const boundDashboardPosition = (nextPosition: Position) => {
    const size = {
      height: dashboardRef?.offsetHeight ?? getDashboardSize().height,
      width: dashboardRef?.offsetWidth ?? getDashboardSize().width,
    };

    return {
      x: clamp(nextPosition.x, EDGE_PADDING, window.innerWidth - size.width - EDGE_PADDING),
      y: clamp(nextPosition.y, EDGE_PADDING, window.innerHeight - size.height - EDGE_PADDING),
    };
  };

  const scheduleDragFrame = () => {
    if (animationFrameId) return;

    animationFrameId = window.requestAnimationFrame(() => {
      animationFrameId = 0;

      if (pendingButtonPosition && buttonRef) {
        buttonRef.style.transform = `translate3d(${pendingButtonPosition.x}px, ${pendingButtonPosition.y}px, 0)`;
      }

      if (pendingDashboardPosition && dashboardRef) {
        dashboardRef.style.transform = `translate3d(${pendingDashboardPosition.x}px, ${pendingDashboardPosition.y}px, 0)`;
      }
    });
  };

  const loadCards = async () => {
    setIsLoading(true);
    setError(null);
    setRefreshStatus('Refreshing virtual cards…');

    try {
      const result = await fetchAllVirtualCards((progress) => {
        setRefreshStatus(
          `Fetched ${progress.cardsFetched} cards from ${progress.pagesFetched} API call${
            progress.pagesFetched === 1 ? '' : 's'
          }…`,
        );
      });
      const savedAt = Date.now();

      setCards(result.cards);
      setCacheSavedAt(savedAt);
      setCardDetailsById(new Map());
      await saveCachedVirtualCards({
        cards: result.cards,
        pagesFetched: result.pagesFetched,
        savedAt,
      });
      setRefreshStatus(
        `Updated ${result.cards.length} cards from ${result.pagesFetched} API call${
          result.pagesFetched === 1 ? '' : 's'
        }.`,
      );
    } catch (loadError) {
      setRefreshStatus('Refresh failed.');
      setError(loadError instanceof Error ? loadError.message : 'Unable to load cards');
    } finally {
      setIsLoading(false);
    }
  };

  const loadCachedCards = async () => {
    setError(null);
    const cached = await getCachedVirtualCards();

    if (cached) {
      setCards(cached.cards);
      setCacheSavedAt(cached.savedAt);
      setRefreshStatus('Loaded cached cards. Use Refresh to fetch latest data.');
      return;
    }

    setRefreshStatus('No cache found. Click Refresh to fetch virtual cards.');
  };

  const openDashboard = () => {
    setIsDashboardOpen(true);

    if (!cards().length && !isLoading()) {
      void loadCachedCards();
    }
  };

  const handlePointerMove = (event: PointerEvent) => {
    if (dragStart && startPosition) {
      const deltaX = event.clientX - dragStart.x;
      const deltaY = event.clientY - dragStart.y;
      dragDistance = Math.max(dragDistance, Math.hypot(deltaX, deltaY));

      const nextPosition = boundPosition({
        x: startPosition.x + deltaX,
        y: startPosition.y + deltaY,
      });

      pendingButtonPosition = nextPosition;
      scheduleDragFrame();
      setPosition(nextPosition);
      return;
    }

    if (dashboardDragStart && dashboardStartPosition) {
      const nextPosition = boundDashboardPosition({
        x: dashboardStartPosition.x + event.clientX - dashboardDragStart.x,
        y: dashboardStartPosition.y + event.clientY - dashboardDragStart.y,
      });

      pendingDashboardPosition = nextPosition;
      scheduleDragFrame();
      setDashboardPosition(nextPosition);
    }
  };

  const endDrag = () => {
    if (dragStart) {
      suppressNextClick = dragDistance > 6;
      savePosition(position());
      setIsDragging(false);
      dragStart = undefined;
      startPosition = undefined;
      pendingButtonPosition = undefined;
    }

    if (dashboardDragStart) {
      saveDashboardPosition(dashboardPosition());
      setIsDashboardDragging(false);
      dashboardDragStart = undefined;
      dashboardStartPosition = undefined;
      pendingDashboardPosition = undefined;
    }
  };

  const startDrag = (event: PointerEvent) => {
    event.preventDefault();
    event.stopPropagation();

    dragStart = { x: event.clientX, y: event.clientY };
    startPosition = position();
    dragDistance = 0;
    suppressNextClick = false;
    setIsDragging(true);

    buttonRef?.setPointerCapture(event.pointerId);
  };

  const startDashboardDrag = (event: PointerEvent) => {
    event.preventDefault();
    event.stopPropagation();

    dashboardDragStart = { x: event.clientX, y: event.clientY };
    dashboardStartPosition = dashboardPosition();
    setIsDashboardDragging(true);

    dashboardRef?.setPointerCapture(event.pointerId);
  };

  const handleResize = () => {
    const nextPosition = boundPosition(position());
    const nextDashboardPosition = boundDashboardPosition(dashboardPosition());

    setPosition(nextPosition);
    setDashboardPosition(nextDashboardPosition);
    savePosition(nextPosition);
    saveDashboardPosition(nextDashboardPosition);
  };

  const handleClick = () => {
    if (suppressNextClick) {
      suppressNextClick = false;
      return;
    }

    openDashboard();
  };

  const handleDeactivateCard = async (card: SafeVirtualCard) => {
    const confirmed = window.confirm(
      `Deactivate virtual card ending in ${card.last4}? This cannot be undone.`,
    );

    if (!confirmed) return;

    setDeactivatingCardId(card.id);
    setError(null);
    setRefreshStatus(`Deactivating card ending in ${card.last4}…`);

    try {
      await deactivateVirtualCard(card);
      setRefreshStatus(`Card ending in ${card.last4} deactivated. Refreshing list…`);
      await loadCards();
    } catch (deactivateError) {
      setRefreshStatus('Deactivate failed.');
      setError(
        deactivateError instanceof Error
          ? deactivateError.message
          : 'Unable to deactivate card',
      );
    } finally {
      setDeactivatingCardId(null);
    }
  };

  const handleFetchCardDetails = async (card: SafeVirtualCard) => {
    setLoadingDetailsCardId(card.id);
    setError(null);
    setRefreshStatus(`Fetching details for card ending in ${card.last4}…`);

    try {
      const details = await fetchVirtualCardDetails(card);
      setCardDetailsById((currentDetails) => {
        const nextDetails = new Map(currentDetails);
        nextDetails.set(card.id, details);
        return nextDetails;
      });
      setRefreshStatus(`Fetched details for card ending in ${card.last4}.`);
    } catch (detailsError) {
      setRefreshStatus('Card detail fetch failed.');
      setError(
        detailsError instanceof Error ? detailsError.message : 'Unable to fetch card details',
      );
    } finally {
      setLoadingDetailsCardId(null);
    }
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      setIsDashboardOpen(false);
    }
  };

  onMount(() => {
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('resize', handleResize);
    window.addEventListener('keydown', handleKeyDown);
  });

  onCleanup(() => {
    if (animationFrameId) {
      window.cancelAnimationFrame(animationFrameId);
    }

    window.removeEventListener('pointermove', handlePointerMove);
    window.removeEventListener('pointerup', endDrag);
    window.removeEventListener('resize', handleResize);
    window.removeEventListener('keydown', handleKeyDown);
  });

  return (
    <>
      <Button
        ref={buttonRef}
        type="button"
        aria-label="Open Citi Virtual Card Helper"
        class="fixed pointer-events-auto touch-none active:scale-95 transition-none"
        style={buttonStyle()}
        onPointerDown={startDrag}
        onClick={handleClick}
      >
        Virtual Cards
      </Button>

      <Show when={isDashboardOpen()}>
        <section
          ref={dashboardRef}
          class="pointer-events-auto fixed z-50 flex w-[min(760px,calc(100vw-32px))] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white text-slate-950 shadow-2xl transition-none"
          style={dashboardStyle()}
        >
          <header class="border-b border-slate-200 bg-slate-950 px-5 py-4 text-white">
            <div
              class="flex touch-none select-none items-start justify-between gap-4"
              style={{ cursor: isDashboardDragging() ? 'grabbing' : 'grab' }}
              onPointerDown={startDashboardDrag}
            >
              <div>
                <p class="text-xs font-semibold uppercase tracking-[0.2em] text-cyan-300">
                  Citi VAN helper
                </p>
                <h2 class="mt-1 text-2xl font-semibold tracking-tight">
                  Virtual cards
                </h2>
                <p class="mt-1 text-sm text-slate-300">{cacheStatus()}</p>
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                class="shrink-0 bg-white/10 text-white hover:bg-white/20"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => setIsDashboardOpen(false)}
              >
                Close
              </Button>
            </div>

          </header>

          <div class="border-b border-slate-200 bg-slate-50 p-4">
            <div class="grid grid-cols-1 gap-3 md:grid-cols-4">
              <label class="md:col-span-2">
                <span class="mb-1 block text-xs font-medium uppercase tracking-wide text-slate-500">
                  Search
                </span>
                <input
                  class="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm outline-none transition focus:border-slate-950 focus:ring-2 focus:ring-slate-950/10"
                  type="search"
                  placeholder="Card name, last 4, date, limit..."
                  value={searchTerm()}
                  onInput={(event) => setSearchTerm(event.currentTarget.value)}
                />
              </label>

              <label>
                <span class="mb-1 block text-xs font-medium uppercase tracking-wide text-slate-500">
                  Parent card
                </span>
                <select
                  class="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm outline-none transition focus:border-slate-950 focus:ring-2 focus:ring-slate-950/10"
                  value={parentFilter()}
                  onChange={(event) => setParentFilter(event.currentTarget.value)}
                >
                  <option value="ALL">All parent cards</option>
                  <For each={parentCards()}>
                    {(parentCard) => <option value={parentCard.id}>{parentCard.name}</option>}
                  </For>
                </select>
              </label>

              <label>
                <span class="mb-1 block text-xs font-medium uppercase tracking-wide text-slate-500">
                  Sort created
                </span>
                <select
                  class="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm outline-none transition focus:border-slate-950 focus:ring-2 focus:ring-slate-950/10"
                  value={sortDirection()}
                  onChange={(event) => setSortDirection(event.currentTarget.value as SortDirection)}
                >
                  <option value="newest">Newest first</option>
                  <option value="oldest">Oldest first</option>
                </select>
              </label>
            </div>

            <div class="mt-3 flex flex-wrap items-center justify-between gap-3">
              <div class="inline-flex rounded-md border border-slate-300 bg-white p-1 text-sm">
                <For
                  each={[
                    ['ALL', 'All', selectionCounts().all],
                    ['ACTIVATED', 'Active', selectionCounts().active],
                    ['DEACTIVATED', 'Inactive', selectionCounts().inactive],
                  ] as const}
                >
                  {([value, label, count]) => (
                    <button
                      type="button"
                      class={`flex items-center gap-2 rounded px-3 py-1.5 transition ${
                        statusFilter() === value
                          ? 'bg-slate-950 text-white'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                      onClick={() => setStatusFilter(value)}
                    >
                      <span>{label}</span>
                      <span
                        class={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                          statusFilter() === value
                            ? 'bg-white/20 text-white'
                            : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {count}
                      </span>
                    </button>
                  )}
                </For>
              </div>

              <div class="flex items-center gap-2">
                <p class="text-sm text-slate-500" aria-live="polite">
                  <Show
                    when={refreshStatus()}
                    fallback={<>Showing {filteredCards().length} of {cards().length}</>}
                  >
                    {refreshStatus()}
                  </Show>
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  class="border-slate-300 bg-white text-slate-950 hover:bg-slate-100"
                  disabled={isLoading()}
                  onClick={() => void loadCards()}
                >
                  {isLoading() ? 'Refreshing…' : 'Refresh'}
                </Button>
              </div>
            </div>
          </div>

          <div class="min-h-0 flex-1 overflow-auto bg-white">
            <Show when={error()}>
              <div class="m-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
                {error()}
              </div>
            </Show>

            <Show when={isLoading() && !cards().length}>
              <div class="flex h-64 items-center justify-center text-sm text-slate-500">
                Loading every virtual card page…
              </div>
            </Show>

            <Show when={!isLoading() && !error() && !filteredCards().length}>
              <div class="flex h-64 items-center justify-center text-sm text-slate-500">
                No cards match your filters.
              </div>
            </Show>

            <div class="divide-y divide-slate-100">
              <For each={filteredCards()}>
                {(card) => (
                  <article class="grid grid-cols-[56px_1fr_auto] gap-3 px-4 py-3 transition hover:bg-slate-50">
                    <div class="flex h-10 w-14 items-center justify-center overflow-hidden rounded-md bg-slate-100">
                      <Show when={card.parentCardArtUrl} fallback={<span class="text-xs">Card</span>}>
                        <img
                          class="h-full w-full object-cover"
                          src={card.parentCardArtUrl ?? ''}
                          alt=""
                        />
                      </Show>
                    </div>

                    <div class="min-w-0">
                      <div class="flex flex-wrap items-center gap-2">
                        <p class="truncate text-sm font-semibold text-slate-950">
                          {card.nickname}
                        </p>
                        <span
                          class={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                            card.status === 'ACTIVATED'
                              ? 'bg-emerald-100 text-emerald-700'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {card.status === 'ACTIVATED' ? 'Active' : 'Inactive'}
                        </span>
                      </div>
                      <p class="mt-0.5 truncate text-xs text-slate-500">{card.parentCardName}</p>
                      <div class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-700">
                        <Show
                          when={cardDetailsById().get(card.id)}
                          keyed
                          fallback={<span class="font-mono">•••• •••• •••• {card.last4}</span>}
                        >
                          {(details) => <span class="font-mono">{details.cardNumber}</span>}
                        </Show>
                        <Show
                          when={cardDetailsById().get(card.id)}
                          keyed
                          fallback={<span>CVV •••</span>}
                        >
                          {(details) => <span>CVV {details.cvv}</span>}
                        </Show>
                        <span>Limit {formatLimit(card.dailyLimit)}</span>
                        <Show
                          when={cardDetailsById().get(card.id)}
                          keyed
                          fallback={<span>Exp {card.expiry}</span>}
                        >
                          {(details) => <span>Exp {details.expiry}</span>}
                        </Show>
                        <span>Created {formatDate(card.createdAtMs)}</span>
                      </div>
                    </div>

                    <div class="flex min-w-36 flex-col items-end gap-2 text-right text-xs text-slate-400">
                      <span>v{card.vanVersion || '—'}</span>
                      <Show when={card.status === 'ACTIVATED'}>
                        <div class="flex flex-col items-stretch gap-1.5">
                          <Button
                            type="button"
                            variant={cardDetailsById().has(card.id) ? 'secondary' : 'default'}
                            size="sm"
                            class={
                              cardDetailsById().has(card.id)
                                ? 'h-8 justify-start bg-cyan-50 px-2 text-xs text-cyan-700 hover:bg-cyan-100'
                                : 'h-8 justify-start bg-cyan-600 px-2 text-xs text-white hover:bg-cyan-700'
                            }
                            disabled={loadingDetailsCardId() === card.id}
                            onClick={() => void handleFetchCardDetails(card)}
                          >
                            <span aria-hidden="true">👁</span>
                            {loadingDetailsCardId() === card.id
                              ? 'Fetching…'
                              : cardDetailsById().has(card.id)
                                ? 'Refresh details'
                                : 'Show number/CVV'}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            class="h-8 justify-start border-red-300 bg-red-50 px-2 text-xs font-semibold text-red-700 hover:bg-red-100 hover:text-red-800"
                            disabled={deactivatingCardId() === card.id}
                            onClick={() => void handleDeactivateCard(card)}
                          >
                            <span aria-hidden="true">✕</span>
                            {deactivatingCardId() === card.id ? 'Deactivating…' : 'Deactivate card'}
                          </Button>
                        </div>
                      </Show>
                    </div>
                  </article>
                )}
              </For>
            </div>
          </div>
        </section>
      </Show>
    </>
  );
};

export default App;
