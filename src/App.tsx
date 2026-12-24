import { For, Show, createEffect, createMemo, createSignal } from 'solid-js';
import type { Component } from 'solid-js';

import { NumberReview } from '@/components/NumberReview';
import { Button } from '@/components/ui/button';
import type { SafeVirtualCard } from '@/citiVanApi';
import { useVirtualCards } from '@/hooks/useVirtualCards';
import { CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useDraggable } from '@/hooks/useDraggable';
import { cn } from '@/lib/utils';

type SortDirection = 'newest' | 'oldest';
type StatusFilter = 'ALL' | 'ACTIVATED' | 'DEACTIVATED';

const fieldClass = 'h-9 w-full min-w-0 rounded-md border bg-background px-3 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-ring';

const dateFormatter = new Intl.DateTimeFormat('en-US', {
  day: '2-digit', month: '2-digit', year: 'numeric',
});
const limitFormatter = new Intl.NumberFormat('en-US', {
  currency: 'USD', maximumFractionDigits: 0, style: 'currency',
});

function formatDate(timestamp: number | null) {
  return timestamp ? dateFormatter.format(timestamp) : '—';
}

function formatLimit(amount: number) {
  return amount > 0 ? limitFormatter.format(amount) : 'None';
}

function getCardSearchText(card: SafeVirtualCard) {
  return [
    card.nickname,
    card.parentCardName,
    card.last4,
    card.expiry,
    formatDate(card.createdAtMs),
    formatLimit(card.dailyLimit),
  ]
    .join(' ')
    .toLowerCase();
}

const App: Component = () => {
  let launcherButton!: HTMLButtonElement;
  let dialog!: HTMLDialogElement;
  let confirmBatch!: HTMLDialogElement;
  const [selected, setSelected] = createSignal(new Set<string>());
  const [review, setReview] = createSignal<SafeVirtualCard[]>([]);
  const launcher = useDraggable('citi-virtual-card-helper-position-v2', { x: 16, y: 16 }, () => ({
    left: 8, top: 8, right: window.innerWidth - launcherButton.offsetWidth - 8,
    bottom: window.innerHeight - launcherButton.offsetHeight - 8,
  }));
  const panel = useDraggable('citi-virtual-card-helper-dialog-offset', { x: 0, y: 0 }, () => {
    const x = Math.max(0, (window.innerWidth - dialog.offsetWidth) / 2 - 8);
    const y = Math.max(0, (window.innerHeight - dialog.offsetHeight) / 2 - 8);
    return { left: -x, right: x, top: -y, bottom: y };
  });

  const [isDashboardOpen, setIsDashboardOpen] = createSignal(false);
  const {
    snapshot, isCached, busy, isLoading, error, refreshStatus, deactivatingCardId,
    loadingDetailsCardId, cardDetailsById, closeDashboard, restoreCache,
    batchResult, deactivateCards, canStopBatch, stopBatch, refresh, handleDeactivateCard, handleFetchCardDetails,
  } = useVirtualCards();
  const cards = createMemo(() => snapshot()?.cards ?? []);
  const [parentFilter, setParentFilter] = createSignal('ALL');
  const [statusFilter, setStatusFilter] = createSignal<StatusFilter>('ALL');
  const [sortDirection, setSortDirection] = createSignal<SortDirection>('newest');
  const [searchTerm, setSearchTerm] = createSignal('');

  const parentCards = createMemo(() => {
    const parentCardMap = new Map<string, string>();

    for (const card of cards()) {
      parentCardMap.set(card.parentCardId, card.parentCardName);
    }

    return Array.from(parentCardMap, ([id, name]) => ({ id, name })).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
  });

  createEffect(() => {
    if (parentFilter() !== 'ALL' && !parentCards().some(parent => parent.id === parentFilter())) {
      setParentFilter('ALL');
    }
  });

  const selectionCards = createMemo(() => {
    const query = searchTerm().trim().toLowerCase();
    const status = query === 'active' || query === 'activated' ? 'ACTIVATED'
      : query === 'inactive' || query === 'deactivated' ? 'DEACTIVATED' : null;

    return cards()
      .filter((card) => parentFilter() === 'ALL' || card.parentCardId === parentFilter())
      .filter((card) => !query || (status ? card.status === status :
        getCardSearchText(card).includes(query) || card.status.toLowerCase().includes(query)));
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

  const activeCards = createMemo(() => filteredCards().filter(card => card.status === 'ACTIVATED'));
  const checkedCards = createMemo(() => activeCards().filter(card => selected().has(card.id)));

  // Discard hidden selections so clearing a filter cannot silently reselect cards.
  createEffect(() => {
    const visible = checkedCards();
    if (visible.length !== selected().size) setSelected(new Set(visible.map(card => card.id)));
  });

  function toggleCard(id: string, checked: boolean) {
    const next = new Set(selected());
    if (checked) next.add(id);
    else next.delete(id);
    setSelected(next);
  }

  const cacheStatus = createMemo(() => {
    const current = snapshot();
    if (!current) return 'No cached cards yet.';
    const timestamp = new Intl.DateTimeFormat('en-US', {
      hour: 'numeric', minute: '2-digit', month: 'short', day: 'numeric',
    }).format(current.savedAt);
    const calls = current.pagesFetched;
    const count = current.cards.length;
    return `${isCached() ? 'Cached' : 'Loaded'} ${count} card${count === 1 ? '' : 's'} at ${timestamp} · ${calls} API call${calls === 1 ? '' : 's'}`;
  });

  function openDashboard() {
    dialog.showModal();
    panel.reposition();
    setIsDashboardOpen(true);
    void restoreCache();
  }

  return (
    <>
      <Button
        ref={launcherButton}
        type="button"
        aria-label="Open Citi Virtual Card Helper"
        title="Citi Virtual Card Helper"
        class="pointer-events-auto fixed top-0 left-0 h-14 w-14 cursor-move touch-none select-none rounded-full p-0 text-lg shadow-2xl"
        style={{ transform: launcher.transform(), opacity: isDashboardOpen() ? 0 : 1 }}
        {...launcher.handlers}
        onClick={(event) => {
          if (!event.detail || !launcher.didDrag()) openDashboard();
        }}
      >
        ✦
      </Button>

      <dialog
        ref={dialog}
        aria-labelledby="citi-title"
        class="pointer-events-auto fixed inset-0 m-auto h-[100dvh] max-h-none w-screen max-w-none flex-col overflow-hidden border bg-background text-foreground shadow-2xl backdrop:bg-black/50 open:flex sm:h-[calc(100dvh-72px)] sm:w-[1180px] sm:max-w-[calc(100vw-48px)] sm:rounded-xl"
        style={{ transform: panel.transform() }}
        onClose={() => {
          setIsDashboardOpen(false);
          setSelected(new Set<string>());
          closeDashboard();
        }}
        onClick={(event) => {
          if (event.target !== dialog) return;
          const rect = dialog.getBoundingClientRect();
          if (event.clientX < rect.left || event.clientX > rect.right ||
              event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
        }}
      >
        <CardHeader class="border-b p-3 sm:p-6 sm:pb-3">
          <div class="flex items-start justify-between gap-3">
            <div class="flex-1 touch-none select-none space-y-1 sm:cursor-move" {...panel.handlers}>
              <CardTitle id="citi-title">Citi Virtual Card Helper</CardTitle>
              <CardDescription>{cacheStatus()}</CardDescription>
            </div>
            <Button variant="outline" onClick={() => dialog.close()}>Close ✕</Button>
          </div>
        </CardHeader>
        <CardContent class="min-h-0 flex-1 space-y-4 overflow-auto overscroll-contain p-3 pt-0 pb-[calc(env(safe-area-inset-bottom)+1rem)] sm:p-6 sm:pt-0 sm:pb-8">
          <div role="group" aria-label="Card status" class="grid h-9 grid-cols-3 rounded-lg bg-muted p-1 text-muted-foreground">
            <For each={['ALL', 'ACTIVATED', 'DEACTIVATED'] as const}>
              {(value) => (
                <button
                  type="button"
                  aria-pressed={statusFilter() === value}
                  class={cn(
                    'rounded-md text-xs font-medium transition-colors hover:text-foreground sm:text-sm',
                    statusFilter() === value && 'bg-background text-foreground shadow-sm',
                  )}
                  onClick={() => setStatusFilter(value)}
                >
                  {value === 'ALL' ? `All (${selectionCounts().all})`
                    : value === 'ACTIVATED' ? `Active (${selectionCounts().active})`
                    : `Inactive (${selectionCounts().inactive})`}
                </button>
              )}
            </For>
          </div>

          <div class="grid grid-cols-2 items-end gap-2 md:grid-cols-[2fr_1fr_1fr_auto]">
            <label class="col-span-2 space-y-1 text-xs text-muted-foreground md:col-span-1">
              <span class="block">Search</span>
              <input
                class={fieldClass}
                type="search"
                placeholder="Name, last 4 digits, date, or limit"
                value={searchTerm()}
                onInput={(event) => setSearchTerm(event.currentTarget.value)}
              />
            </label>
            <label class="min-w-0 space-y-1 text-xs text-muted-foreground">
              <span class="block">Parent card</span>
              <select class={fieldClass} value={parentFilter()} onChange={(event) => setParentFilter(event.currentTarget.value)}>
                <option value="ALL">All parent cards</option>
                <For each={parentCards()}>
                  {(parent) => <option value={parent.id} selected={parent.id === parentFilter()}>{parent.name}</option>}
                </For>
              </select>
            </label>
            <label class="min-w-0 space-y-1 text-xs text-muted-foreground">
              <span class="block">Created date</span>
              <select class={fieldClass} value={sortDirection()} onChange={(event) => setSortDirection(event.currentTarget.value as SortDirection)}>
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
              </select>
            </label>
            <Button class="col-span-2 md:col-span-1" disabled={busy()} onClick={() => { setSelected(new Set<string>()); void refresh(); }}>
              {isLoading() ? 'Refreshing…' : 'Refresh'}
            </Button>
          </div>

          <Show when={cards().length}>
            <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
              <label class="flex items-center gap-2 font-medium">
                <input type="checkbox" class="size-4 accent-primary"
                  disabled={busy() || !activeCards().length}
                  checked={!!activeCards().length && checkedCards().length === activeCards().length}
                  ref={input => createEffect(() => { input.indeterminate = checkedCards().length > 0 && checkedCards().length < activeCards().length; })}
                  onChange={event => setSelected(new Set(event.currentTarget.checked ? activeCards().map(card => card.id) : []))} />
                Select all active ({activeCards().length})
              </label>
              <div class="flex flex-wrap gap-2">
                <NumberReview cards={filteredCards()} disabled={busy()} />
                <Button size="sm" variant="outline" class="text-destructive hover:text-destructive"
                  disabled={busy() || !checkedCards().length}
                  onClick={() => { setReview(checkedCards()); confirmBatch.showModal(); }}>
                  Deactivate selected ({checkedCards().length})
                </Button>
              </div>
            </div>
          </Show>
          <dialog ref={confirmBatch} aria-labelledby="batch-title" onClose={() => setReview([])}
            class="fixed inset-0 m-auto max-h-[90dvh] w-[min(500px,94vw)] flex-col gap-3 rounded-xl border bg-background p-4 text-foreground shadow-2xl backdrop:bg-black/50 open:flex">
            <h2 id="batch-title" class="font-semibold">Deactivate {review().length} selected {review().length === 1 ? 'card' : 'cards'}?</h2>
            <p class="text-sm">This cannot be undone. Check each card before confirming. The batch stops if Citi cannot confirm a deactivation.</p>
            <ul class="min-h-0 space-y-2 overflow-auto overscroll-contain text-sm">
              <For each={review()}>{card => (
                <li class="wrap-anywhere rounded-md bg-muted p-2">
                  <strong>{card.nickname}</strong> · •••• {card.last4}
                  <p class="text-xs text-muted-foreground">{card.parentCardName} · Created {formatDate(card.createdAtMs)}</p>
                </li>
              )}</For>
            </ul>
            <div class="flex flex-wrap justify-end gap-2">
              <Button variant="outline" onClick={() => confirmBatch.close()}>Cancel</Button>
              <Button class="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                onClick={() => {
                  const targets = review();
                  confirmBatch.close();
                  setSelected(new Set<string>());
                  void deactivateCards(targets);
                }}>Confirm deactivation ({review().length})</Button>
            </div>
          </dialog>
          <Show when={canStopBatch()}>
            <Button size="sm" variant="outline" onClick={stopBatch}>Stop after current card</Button>
          </Show>
          <Show when={batchResult()}>
            <p role="status" class="rounded-md bg-muted p-2 text-sm">{batchResult()}</p>
          </Show>
          <Show when={refreshStatus()}>
            <p role="status" class="text-xs text-muted-foreground">{refreshStatus()}</p>
          </Show>
          <Show when={error()}>
            <div role="alert" class="rounded-md border border-destructive/50 bg-destructive/10 p-2 text-xs text-destructive">
              {error()}
            </div>
          </Show>
          <section aria-label="Virtual cards" class="space-y-3 rounded-md border p-2 text-xs">
            <Show when={!filteredCards().length}>
              <p class="py-8 text-center text-sm text-muted-foreground">
                {isLoading() ? 'Loading virtual cards…' : cards().length ? 'No cards match your filters.'
                  : snapshot() ? 'No virtual cards found.' : 'Select Refresh to load your virtual cards.'}
              </p>
            </Show>
            <For each={filteredCards()}>
              {(card) => {
                const details = () => cardDetailsById().get(card.id);
                return (
                  <article class="flex flex-col gap-3 rounded-md bg-muted p-3 lg:flex-row lg:items-center lg:justify-between">
                    <div class="flex min-w-0 flex-1 gap-3">
                      <Show when={card.status === 'ACTIVATED'}>
                        <input type="checkbox" class="mt-1 size-4 shrink-0 accent-primary"
                          aria-label={`Select ${card.nickname} ending in ${card.last4}`}
                          checked={selected().has(card.id)} disabled={busy()}
                          onChange={event => toggleCard(card.id, event.currentTarget.checked)} />
                      </Show>
                      <Show when={card.parentCardArtUrl}>
                        {(url) => <img class="h-[38px] w-[60px] shrink-0 rounded-sm object-cover" src={url()} alt="" />}
                      </Show>
                      <div class="min-w-0 flex-1 space-y-1">
                        <div class="flex flex-wrap items-center gap-2">
                          <h2 class="wrap-anywhere text-sm font-medium">{card.nickname}</h2>
                          <span class="inline-flex items-center gap-1 rounded-full border bg-background px-2 py-0.5 text-[11px]">
                            <span class={cn('size-1.5 rounded-full', card.status === 'ACTIVATED' ? 'bg-emerald-600' : 'bg-muted-foreground')} />
                            {card.status === 'ACTIVATED' ? 'Active' : card.status === 'DEACTIVATED' ? 'Inactive' : card.status}
                          </span>
                        </div>
                        <p class="wrap-anywhere text-muted-foreground">{card.parentCardName} · v{card.vanVersion || '—'}</p>
                        <div class="flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
                          <span class="font-mono">{details()?.cardNumber ?? `•••• •••• •••• ${card.last4}`}</span>
                          <span>CVV {details()?.cvv ?? '•••'}</span>
                          <span>Exp {details()?.expiry ?? card.expiry}</span>
                          <span>Daily limit {formatLimit(card.dailyLimit)}</span>
                          <span>Created {formatDate(card.createdAtMs)}</span>
                        </div>
                      </div>
                    </div>
                    <Show when={card.status === 'ACTIVATED'}>
                      <div class="flex flex-wrap gap-2 sm:justify-end">
                        <Button variant="outline" size="sm" disabled={busy()} onClick={() => handleFetchCardDetails(card)}>
                          {loadingDetailsCardId() === card.id ? 'Fetching…' : details() ? 'Refresh details' : 'Show number/CVV'}
                        </Button>
                        <Button variant="outline" size="sm" class="text-destructive hover:text-destructive"
                          disabled={busy()} onClick={() => handleDeactivateCard(card)}>
                          {deactivatingCardId() === card.id ? 'Deactivating…' : 'Deactivate card'}
                        </Button>
                      </div>
                    </Show>
                  </article>
                );
              }}
            </For>
          </section>
        </CardContent>
      </dialog>
    </>
  );
};

export default App;
