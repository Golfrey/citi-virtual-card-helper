# Dragging the Citi helper

[useDraggable](src/hooks/useDraggable.ts) manages one position per instance.
[App](src/App.tsx) supplies the bounds and storage keys.

- The launcher starts 16 pixels from the upper-left corner. Its bounds use
  the rendered button dimensions so the page's root font size can change.
- The native dialog starts centered. Its saved position is an offset from
  center. Opening the dialog recalculates the bounds after it becomes visible.
  A full-screen dialog has zero room to move.
- Primary pointer presses capture the pointer on the launcher or title area.
  Movement below five pixels counts as a click. Keyboard activation also opens
  the panel after a drag.
- Pointer moves are coalesced with `requestAnimationFrame`. Pointer release,
  cancellation, and lost capture flush the final position before saving it.
- Resizing constrains both positions to the viewport. If local storage is
  unavailable, the helper keeps positions in memory for the current page.

Run `pnpm test` to check launcher bounds and click suppression in Chromium.
