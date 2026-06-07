# Using shadcn-style UI inside Shadow DOM

This project is a userscript that injects UI into Citi pages. Citi has its own global CSS, so shadcn/Tailwind classes can conflict with the page unless the helper UI is isolated.

The solution is to mount the Solid app into a **Shadow DOM** and inject the compiled Tailwind/shadcn CSS into that shadow root.

> Note: this is about **Shadow DOM**, not Virtual DOM. Solid already handles rendering. Shadow DOM is what isolates styles from Citi's page.

## 1. Mount the app into a Shadow DOM root

Instead of appending the Solid app directly to `document.body`, create a host element and attach a shadow root:

```ts
const HOST_ID = 'citi-virtual-card-helper-root';

const existingHost = document.getElementById(HOST_ID);
existingHost?.remove();

const host = document.createElement('div');
host.id = HOST_ID;
document.documentElement.append(host);

const shadowRoot = host.attachShadow({ mode: 'open' });
```

Why:

- prevents Citi CSS from styling our helper UI
- prevents our Tailwind/shadcn CSS from leaking into Citi's page
- makes the userscript safe to run on a complex banking page

## 2. Import CSS as inline text

In `src/index.tsx`, import the CSS with Vite's `?inline` suffix:

```ts
import cssText from './index.css?inline';
```

Then inject it into the shadow root:

```ts
const style = document.createElement('style');
style.textContent = cssText;
shadowRoot.append(style);
```

This is important because normal CSS imports are usually injected into the main document, not the shadow root.

## 3. Render Solid inside the shadow root

Create an app root inside the shadow root:

```ts
const appRoot = document.createElement('div');
shadowRoot.append(appRoot);

render(() => <App />, appRoot);
```

The full pattern is:

```ts
/* @refresh reload */
import { render } from 'solid-js/web';

import cssText from './index.css?inline';
import App from './App';

const HOST_ID = 'citi-virtual-card-helper-root';

const existingHost = document.getElementById(HOST_ID);
existingHost?.remove();

const host = document.createElement('div');
host.id = HOST_ID;
document.documentElement.append(host);

const shadowRoot = host.attachShadow({ mode: 'open' });

const style = document.createElement('style');
style.textContent = cssText;
shadowRoot.append(style);

const appRoot = document.createElement('div');
shadowRoot.append(appRoot);

render(() => <App />, appRoot);
```

## 4. Configure Tailwind v4 for shadcn-style tokens

In `src/index.css`, import Tailwind:

```css
@import "tailwindcss";
```

Then map shadcn-style semantic tokens:

```css
@theme inline {
  --color-background: var(--background);
  --color-foreground: var(--foreground);
  --color-primary: var(--primary);
  --color-primary-foreground: var(--primary-foreground);
  --color-secondary: var(--secondary);
  --color-secondary-foreground: var(--secondary-foreground);
  --color-accent: var(--accent);
  --color-accent-foreground: var(--accent-foreground);
  --color-border: var(--border);
  --color-ring: var(--ring);
}
```

This lets utility classes like these work:

```tsx
bg-primary
text-primary-foreground
border-border
focus-visible:ring-ring/50
```

## 5. Put theme variables on `:host`

Because the app lives in a shadow root, define theme variables on `:host`:

```css
:host {
  --background: oklch(1 0 0);
  --foreground: oklch(0.145 0 0);
  --primary: oklch(0.205 0 0);
  --primary-foreground: oklch(0.985 0 0);
  --secondary: oklch(0.97 0 0);
  --secondary-foreground: oklch(0.205 0 0);
  --accent: oklch(0.97 0 0);
  --accent-foreground: oklch(0.205 0 0);
  --border: oklch(0.922 0 0);
  --ring: oklch(0.708 0 0);
}
```

Why `:host`:

- it targets the shadow host from inside the shadow CSS
- variables are available to all elements inside the shadow tree
- Citi's document-level variables cannot override them easily

## 6. Reset inherited Citi styles

Add this to `:host`:

```css
:host {
  all: initial;
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 2147483647;
  color: var(--foreground);
  font-family:
    ui-sans-serif,
    system-ui,
    sans-serif,
    "Apple Color Emoji",
    "Segoe UI Emoji",
    "Segoe UI Symbol",
    "Noto Color Emoji";
}
```

Important parts:

- `all: initial` resets inherited Citi page styles
- `position: fixed; inset: 0` creates a viewport overlay
- `z-index: 2147483647` keeps the helper above Citi UI
- `pointer-events: none` prevents the overlay from blocking Citi's page

## 7. Re-enable pointer events only on helper UI

Since the host has `pointer-events: none`, interactive helper elements need:

```tsx
class="pointer-events-auto"
```

Example:

```tsx
<Button
  class="fixed pointer-events-auto touch-none active:scale-95 transition-none"
>
  Virtual Cards
</Button>
```

The dashboard also uses:

```tsx
<section class="pointer-events-auto fixed ...">
```

Without this, the helper UI would render but would not be clickable.

## 8. Add base styles inside the shadow CSS

Tailwind includes a reset, but we also keep a small local reset:

```css
*, ::before, ::after {
  box-sizing: border-box;
  border-color: var(--border);
}

button {
  font: inherit;
}
```

This keeps shadcn-style components predictable inside the shadow root.

## 9. Add the Tailwind Vite plugin

In `vite.config.ts`:

```ts
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [
    tailwindcss(),
    solidPlugin(),
    monkey({
      entry: 'src/index.tsx',
      userscript: {
        match: ['https://online.citi.com/US/ag/dashboard/summary'],
      },
    }),
  ],
});
```

Without `tailwindcss()`, Tailwind v4 directives may not compile correctly.

## 10. Build shadcn-style components locally

This project uses Solid, so React shadcn components cannot be copied directly without adaptation.

The local `Button` component mirrors shadcn styling but uses Solid JSX:

```tsx
export function Button(props: ButtonProps) {
  const [local, rest] = splitProps(props, ['variant', 'size', 'class']);

  const classes = createMemo(() =>
    cn(
      baseClasses,
      variantClasses[local.variant ?? 'default'],
      sizeClasses[local.size ?? 'default'],
      local.class,
    ),
  );

  return <button class={classes()} {...rest} />;
}
```

Important Solid detail:

- use `splitProps()` instead of destructuring props directly
- this preserves reactive props like `style`, `disabled`, and event handlers

## 11. Keep CSS class names statically discoverable

Tailwind scans source files for class names. Prefer static class strings:

```tsx
class="rounded-md border border-slate-300 bg-white px-3 text-sm"
```

For conditional classes, keep the possible class names written literally:

```tsx
class={`rounded px-3 py-1.5 transition ${
  isActive ? 'bg-slate-950 text-white' : 'text-slate-600 hover:bg-slate-100'
}`}
```

Avoid dynamically constructing class names like:

```ts
`bg-${color}-500`
```

Tailwind may not include those in the compiled CSS.

## 12. Do not rely on main-document styles

Inside Shadow DOM, external page styles do not apply. That is the point.

So everything needed by shadcn-style components must be injected into the shadow root:

- Tailwind utilities
- theme variables
- base reset
- fonts if custom fonts are used
- component-specific CSS

## 13. Security considerations for Citi pages

Because this is running on a banking page:

- do not log raw API responses
- do not persist full card numbers or CVVs
- show only masked card numbers unless absolutely needed
- keep sensitive values in memory only
- avoid writing sensitive fields to `localStorage`

Shadow DOM fixes style conflicts, not data-safety concerns.

## Checklist

To use shadcn-style UI safely in this userscript:

- [ ] Mount a host element into `document.documentElement`.
- [ ] Attach `host.attachShadow({ mode: 'open' })`.
- [ ] Import CSS with `?inline`.
- [ ] Inject CSS into the shadow root with a `<style>` tag.
- [ ] Render Solid into an element inside the shadow root.
- [ ] Add Tailwind v4 `@import "tailwindcss"`.
- [ ] Define shadcn-style tokens with `@theme inline`.
- [ ] Put token values on `:host`.
- [ ] Add `:host { all: initial; pointer-events: none; }`.
- [ ] Add `pointer-events-auto` to interactive helper elements.
- [ ] Register `@tailwindcss/vite` in `vite.config.ts`.
- [ ] Use Solid-compatible shadcn-style components.
- [ ] Use `splitProps()` to preserve reactive props.
- [ ] Keep Tailwind classes statically discoverable.
