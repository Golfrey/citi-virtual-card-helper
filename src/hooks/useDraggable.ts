import { createSignal, onCleanup, onMount } from 'solid-js';

type Position = { x: number; y: number };
type Bounds = { left: number; top: number; right: number; bottom: number };

export function useDraggable(key: string, initial: Position, bounds: () => Bounds) {
  const [position, setPosition] = createSignal(initial);
  let drag: { id: number; x: number; y: number; origin: Position } | undefined;
  let moved = false;
  let pending: Position | undefined;
  let frame: number | undefined;

  function flush() {
    frame = undefined;
    if (pending) constrain(pending);
    pending = undefined;
  }

  function constrain({ x, y }: Position) {
    const { left, top, right, bottom } = bounds();
    setPosition({
      x: Math.max(left, Math.min(x, right)),
      y: Math.max(top, Math.min(y, bottom)),
    });
  }

  onMount(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
      if (Number.isFinite(saved?.x) && Number.isFinite(saved?.y)) setPosition(saved);
    } catch {
      // Position persistence is optional on pages with restricted storage.
    }
    const resize = () => constrain(position());
    resize();
    window.addEventListener('resize', resize);
    onCleanup(() => {
      window.removeEventListener('resize', resize);
      if (frame !== undefined) cancelAnimationFrame(frame);
    });
  });

  function end(event: PointerEvent) {
    if (drag?.id !== event.pointerId) return;
    drag = undefined;
    if (frame !== undefined) cancelAnimationFrame(frame);
    flush();
    if (moved) {
      try {
        localStorage.setItem(key, JSON.stringify(position()));
      } catch {
        // Keep the in-memory position.
      }
    }
  }

  return {
    reposition: () => constrain(position()),
    transform: () => `translate3d(${position().x}px, ${position().y}px, 0)`,
    didDrag: () => moved,
    handlers: {
      onPointerDown(event: PointerEvent) {
        if (event.button !== 0 || !event.isPrimary) return;
        moved = false;
        drag = { id: event.pointerId, x: event.clientX, y: event.clientY, origin: position() };
        (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
      },
      onPointerMove(event: PointerEvent) {
        if (!drag || drag.id !== event.pointerId) return;
        const dx = event.clientX - drag.x;
        const dy = event.clientY - drag.y;
        if (!moved && Math.hypot(dx, dy) < 5) return;
        moved = true;
        pending = { x: drag.origin.x + dx, y: drag.origin.y + dy };
        frame ??= requestAnimationFrame(flush);
      },
      onPointerUp: end,
      onPointerCancel: end,
      onLostPointerCapture: end,
    },
  };
}
