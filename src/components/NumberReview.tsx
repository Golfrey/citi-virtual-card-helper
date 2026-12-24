import { For, Show, createSignal, onCleanup } from 'solid-js';
import { CardNumberUnavailable, fetchVirtualCardNumber, type SafeVirtualCard } from '@/citiVanApi';
import { Button } from './ui/button';

function csvCell(value: string) {
  const safe = /^[\s]*[=+@-]/.test(value) ? "'" + value : value;
  return '"' + safe.replace(/"/g, '""') + '"';
}

function downloadNumbers(cards: SafeVirtualCard[], numbers: Map<string, string>) {
  if (!window.confirm(`Save ${numbers.size} full card numbers in an unencrypted CSV file? Keep the file private. CVVs are excluded.`)) return;
  const rows = [['Nickname', 'Parent card', 'Status', 'Card number']];
  for (const card of cards) {
    const number = numbers.get(card.id);
    if (!number) continue;
    // Group digits so spreadsheets do not round long numbers or drop leading zeros.
    const grouped = number.replace(/\s/g, '').replace(/(\d{4})(?=\d)/g, '$1 ');
    rows.push([card.nickname, card.parentCardName, card.status, grouped]);
  }
  const csv = rows.map(row => row.map(csvCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'citi-virtual-cards.csv';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function NumberReview(props: { cards: SafeVirtualCard[]; disabled: boolean }) {
  let dialog!: HTMLDialogElement;
  const [cards, setCards] = createSignal<SafeVirtualCard[]>([]);
  const [numbers, setNumbers] = createSignal(new Map<string, string>());
  const [unavailable, setUnavailable] = createSignal(new Set<string>());
  const [message, setMessage] = createSignal('');
  const [running, setRunning] = createSignal(false);
  let controller: AbortController | undefined;
  onCleanup(() => controller?.abort());

  function clear() {
    controller?.abort();
    setNumbers(new Map());
    setUnavailable(new Set<string>());
    setCards([]);
    setMessage('');
  }

  async function reveal() {
    if (running()) return;
    const request = new AbortController();
    controller = request;
    setRunning(true);
    try {
      for (const [index, card] of cards().entries()) {
        if (numbers().has(card.id)) continue;
        setMessage(`Requesting number ${index + 1} of ${cards().length}…`);
        try {
          const number = await fetchVirtualCardNumber(card, request.signal);
          if (request.signal.aborted || !dialog.open) return;
          setNumbers(current => new Map(current).set(card.id, number));
        } catch (cause) {
          if (request.signal.aborted || !dialog.open) return;
          if (!(cause instanceof CardNumberUnavailable)) {
            setMessage(cause instanceof Error ? cause.message : 'Could not retrieve card numbers.');
            return;
          }
          setUnavailable(current => new Set(current).add(card.id));
        }
      }
      setMessage(`${numbers().size} of ${cards().length} available. Only revealed numbers are included in the CSV.`);
    } finally {
      setRunning(false);
    }
  }

  return (
    <>
      <Button size="sm" variant="outline" disabled={props.disabled || running() || !props.cards.length}
        onClick={() => { setCards(props.cards); dialog.showModal(); }}>
        Review numbers ({props.cards.length})
      </Button>
      <dialog ref={dialog} aria-labelledby="review-title" onClose={clear}
        class="fixed inset-0 m-auto max-h-[90dvh] w-[min(640px,94vw)] flex-col gap-3 rounded-xl border bg-background p-4 text-foreground shadow-2xl backdrop:bg-black/50 open:flex">
        <div class="flex items-center justify-between gap-2">
          <h2 id="review-title" class="text-base font-semibold">Review card numbers</h2>
          <Button size="sm" variant="outline" onClick={() => dialog.close()}>Close</Button>
        </div>
        <p class="text-sm text-muted-foreground">
          Includes all {cards().length} cards matching your filters. Citi may require verification or withhold inactive numbers. Closing this view clears the numbers.
        </p>
        <div class="min-h-0 space-y-2 overflow-auto overscroll-contain">
          <For each={cards()}>{card => (
            <div class="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted p-3 text-xs">
              <div class="wrap-anywhere">
                <p class="font-medium">{card.nickname}</p>
                <p class="text-muted-foreground">{card.parentCardName} · {card.status === 'ACTIVATED' ? 'Active' : card.status === 'DEACTIVATED' ? 'Inactive' : card.status}</p>
              </div>
              <span class="font-mono text-sm">{numbers().get(card.id) ??
                (unavailable().has(card.id) ? `Unavailable · ${card.last4}` : `•••• ${card.last4}`)}</span>
            </div>
          )}</For>
        </div>
        <p role="status" class="text-xs text-muted-foreground">{message()}</p>
        <div class="flex flex-wrap justify-end gap-2">
          <Show when={running()} fallback={
            <Show when={numbers().size < cards().length}>
              <Button size="sm" onClick={reveal}>{numbers().size ? 'Reveal remaining' : 'Reveal all numbers'}</Button>
            </Show>
          }>
            <Button size="sm" variant="outline" onClick={() => { controller?.abort(); setMessage('Stopped.'); }}>Stop</Button>
          </Show>
          <Button size="sm" variant="outline" disabled={running() || !numbers().size}
            onClick={() => downloadNumbers(cards(), numbers())}>Export CSV ({numbers().size})</Button>
        </div>
      </dialog>
    </>
  );
}
