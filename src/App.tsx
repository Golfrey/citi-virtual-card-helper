import { createSignal, onCleanup, onMount } from 'solid-js';
import type { Component } from 'solid-js';

import { Button } from '@/components/ui/button';

type Position = {
  x: number;
  y: number;
};

const STORAGE_KEY = 'citi-virtual-card-helper-position';
const BUTTON_WIDTH = 164;
const BUTTON_HEIGHT = 40;
const EDGE_PADDING = 16;

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function getInitialPosition(): Position {
  const fallback = {
    x: Math.max(window.innerWidth - BUTTON_WIDTH - EDGE_PADDING, EDGE_PADDING),
    y: Math.max(window.innerHeight - BUTTON_HEIGHT - EDGE_PADDING, EDGE_PADDING),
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

const App: Component = () => {
  const [position, setPosition] = createSignal<Position>(getInitialPosition());
  const [isDragging, setIsDragging] = createSignal(false);

  let buttonRef: HTMLButtonElement | undefined;
  let dragStart: Position | undefined;
  let startPosition: Position | undefined;

  const savePosition = (nextPosition: Position) => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(nextPosition));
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

  const handlePointerMove = (event: PointerEvent) => {
    if (!dragStart || !startPosition) return;

    const nextPosition = boundPosition({
      x: startPosition.x + event.clientX - dragStart.x,
      y: startPosition.y + event.clientY - dragStart.y,
    });

    setPosition(nextPosition);
  };

  const endDrag = () => {
    if (!dragStart) return;

    savePosition(position());
    setIsDragging(false);
    dragStart = undefined;
    startPosition = undefined;
  };

  const startDrag = (event: PointerEvent) => {
    event.preventDefault();
    event.stopPropagation();

    dragStart = { x: event.clientX, y: event.clientY };
    startPosition = position();
    setIsDragging(true);

    buttonRef?.setPointerCapture(event.pointerId);
  };

  const handleResize = () => {
    const nextPosition = boundPosition(position());
    setPosition(nextPosition);
    savePosition(nextPosition);
  };

  const handleClick = () => {
    if (isDragging()) return;

    // Placeholder action for the helper. Replace with the Citi virtual-card flow.
    console.info('Citi Virtual Card Helper button clicked');
  };

  onMount(() => {
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('resize', handleResize);
  });

  onCleanup(() => {
    window.removeEventListener('pointermove', handlePointerMove);
    window.removeEventListener('pointerup', endDrag);
    window.removeEventListener('resize', handleResize);
  });

  return (
    <Button
      ref={buttonRef}
      type="button"
      aria-label="Open Citi Virtual Card Helper"
      class="fixed pointer-events-auto touch-none active:scale-95"
      style={{
        left: `${position().x}px`,
        top: `${position().y}px`,
        cursor: isDragging() ? 'grabbing' : 'grab',
      }}
      onPointerDown={startDrag}
      onClick={handleClick}
    >
      Virtual Card
    </Button>
  );
};

export default App;
