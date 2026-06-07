# Making the Citi Helper UI Draggable

This project uses a userscript UI mounted inside a Shadow DOM. To make the floating button and dashboard draggable, the implementation needs a few pieces working together.

## 1. Store an element position

Keep the current position in Solid signals:

```ts
const [position, setPosition] = createSignal<Position>(getInitialPosition());
const [dashboardPosition, setDashboardPosition] = createSignal<Position>(
  getInitialDashboardPosition(),
);
```

Each position is:

```ts
type Position = {
  x: number;
  y: number;
};
```

## 2. Choose a default position

The helper button defaults to the upper-left corner:

```ts
const fallback = {
  x: EDGE_PADDING,
  y: EDGE_PADDING,
};
```

Saved positions are restored from `localStorage` so the UI stays where the user left it.

## 3. Clamp the position to the viewport

Before applying a position, clamp it so the element cannot be dragged off-screen:

```ts
const boundPosition = (nextPosition: Position) => ({
  x: clamp(
    nextPosition.x,
    EDGE_PADDING,
    window.innerWidth - elementWidth - EDGE_PADDING,
  ),
  y: clamp(
    nextPosition.y,
    EDGE_PADDING,
    window.innerHeight - elementHeight - EDGE_PADDING,
  ),
});
```

The dashboard uses the same idea, but with dashboard width and height.

## 4. Track pointer drag state

On pointer down, record:

- where the pointer started
- where the element started
- whether the drag is active

```ts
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
```

For the dashboard, the drag starts from the header/title area:

```ts
const startDashboardDrag = (event: PointerEvent) => {
  event.preventDefault();
  event.stopPropagation();

  dashboardDragStart = { x: event.clientX, y: event.clientY };
  dashboardStartPosition = dashboardPosition();
  setIsDashboardDragging(true);

  dashboardRef?.setPointerCapture(event.pointerId);
};
```

## 5. Update position on pointer move

During pointer movement:

1. Calculate pointer delta.
2. Add delta to the original element position.
3. Clamp the result.
4. Apply it visually.
5. Save it to Solid state.

```ts
const deltaX = event.clientX - dragStart.x;
const deltaY = event.clientY - dragStart.y;

const nextPosition = boundPosition({
  x: startPosition.x + deltaX,
  y: startPosition.y + deltaY,
});

setPosition(nextPosition);
```

## 6. Use `transform`, not `left/top`, for smoothness

For smooth dragging, avoid changing `left` and `top` on every frame. Those can force layout recalculation.

Use GPU-friendly transforms instead:

```ts
const buttonStyle = createMemo(() => ({
  cursor: isDragging() ? 'grabbing' : 'grab',
  left: '0px',
  top: '0px',
  transform: `translate3d(${position().x}px, ${position().y}px, 0)`,
  'will-change': 'transform',
}));
```

And apply it:

```tsx
<Button
  class="fixed pointer-events-auto touch-none active:scale-95 transition-none"
  style={buttonStyle()}
/>
```

The dashboard uses the same pattern:

```ts
const dashboardStyle = createMemo(() => ({
  height: `${getDashboardSize().height}px`,
  left: '0px',
  top: '0px',
  transform: `translate3d(${dashboardPosition().x}px, ${dashboardPosition().y}px, 0)`,
  'will-change': 'transform',
}));
```

## 7. Batch visual updates with `requestAnimationFrame`

To avoid too many DOM writes during fast pointer movement, queue drag updates into animation frames:

```ts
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
```

This makes dragging feel smoother than updating layout properties directly.

## 8. End drag and persist position

On pointer up:

- save the final position to `localStorage`
- clear drag state
- clear pending animation data

```ts
const endDrag = () => {
  if (dragStart) {
    savePosition(position());
    setIsDragging(false);
    dragStart = undefined;
    startPosition = undefined;
    pendingButtonPosition = undefined;
  }
};
```

## 9. Avoid accidental clicks after dragging

Dragging the floating button can trigger a click when the pointer is released. Track drag distance and suppress the next click if the movement was significant:

```ts
suppressNextClick = dragDistance > 6;
```

Then:

```ts
const handleClick = () => {
  if (suppressNextClick) {
    suppressNextClick = false;
    return;
  }

  openDashboard();
};
```

## 10. Make the component forward reactive props correctly

The shadcn-style `Button` component must not destructure props in a way that breaks Solid reactivity. Use `splitProps`:

```ts
export function Button(props: ButtonProps) {
  const [local, rest] = splitProps(props, ['variant', 'size', 'class']);

  const classes = createMemo(() =>
    cn(baseClasses, variantClasses[local.variant ?? 'default'], local.class),
  );

  return <button class={classes()} {...rest} />;
}
```

This keeps dynamic props like `style`, event handlers, and `disabled` working correctly.

## 11. Shadow DOM pointer-events setup

Because the whole app is mounted as an overlay, the Shadow DOM host uses:

```css
:host {
  pointer-events: none;
}
```

Only interactive children opt back in:

```tsx
class="pointer-events-auto"
```

Without this, the overlay would block Citi's page. Without `pointer-events-auto`, the helper UI itself would not be clickable/draggable.

## Checklist

To make a new helper surface draggable:

- [ ] Add position signal.
- [ ] Add default + localStorage restore.
- [ ] Add viewport clamping.
- [ ] Add pointer-down handler.
- [ ] Listen to global `pointermove` and `pointerup`.
- [ ] Use `translate3d(...)` for movement.
- [ ] Add `will-change: transform`.
- [ ] Add `transition-none` while dragging.
- [ ] Batch DOM writes with `requestAnimationFrame`.
- [ ] Save final position on pointer up.
- [ ] Suppress accidental click after drag.
- [ ] Ensure Shadow DOM overlay uses `pointer-events: none` and draggable children use `pointer-events-auto`.
