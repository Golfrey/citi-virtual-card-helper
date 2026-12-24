# Citi Virtual Card Helper

A Tampermonkey/Violentmonkey userscript that adds a draggable virtual-card dashboard to the Citi account summary page.

The userscript loads on top-level pages under `https://online.citi.com/*` so it can detect navigation after sign-in without a reload. The launcher supports both routes below, including URLs with a trailing slash, query, or fragment. Leaving these routes removes the dashboard, clears revealed details and stops queued deactivations. A request already sent to Citi can still complete.

```text
https://online.citi.com/US/ag/dashboard/summary
https://online.citi.com/US/nga/repcard/*
```

It is built with Solid, Vite, Tailwind v4, vite-plugin-monkey, and local shadcn-style UI components mounted inside a Shadow DOM.

## Features

- Floating draggable **✦** button
- Centered, draggable dashboard with a full-screen mobile layout
- Fetches all Citi virtual account number pages
- Shows total, active, inactive, and API-call counts
- Filter by parent/physical card
- Filter by status:
  - all
  - active
  - inactive
- Sort by created date:
  - newest first
  - oldest first
- Search by card name, parent card, last 4, expiry, created date, limit, or status
- Deactivate active virtual cards from the dashboard with confirmation
- Refresh progress/status updates while fetching pages
- Shadow DOM style isolation to avoid Citi page CSS conflicts

## Batch deactivation

Refresh the list and check the active cards you want to deactivate. **Select all active** includes only cards matching the current filters. Filtering out a card removes it from the selection.

Choose **Deactivate selected** and review the names, parent cards, creation dates, and last four digits. Confirmation is irreversible. The helper sends one request at a time and stops if Citi cannot confirm a change. **Stop after current card** or closing the dashboard prevents further requests once the current card finishes. Check the summary and refresh before retrying an uncertain result.

## Review and export numbers

Choose **All**, clear the search, and select **All parent cards** to review the entire list. **Review numbers** uses the current filters, independently of the deactivation checkboxes. Choose **Reveal all numbers** to request each number from Citi. Citi may require verification or withhold some numbers.

**Export CSV** downloads the revealed numbers, nicknames, parent card names, and statuses after confirmation. The count on the button excludes unavailable numbers. Numbers use spaces between digit groups to preserve precision in spreadsheets. The file is **unencrypted** and contains no CVVs. Keep it private and remove it when finished. Closing the review clears its numbers from the helper, but does not remove downloaded files.

## Security and privacy

This userscript runs on a logged-in banking page. Treat it carefully.

The dashboard intentionally:

- keeps full numbers out of browser storage and saves them only on explicit CSV export
- does **not** persist CVVs
- masks card numbers and CVVs until you choose **Show number/CVV** or explicitly reveal numbers in the review
- clears revealed details when you close the dashboard and caches masked card records in IndexedDB
- stores only UI positions in `localStorage`

The masked cache is shared by the Citi site in this browser profile. Refresh after changing accounts. Use separate browser profiles on shared devices.

Do not add logging of raw Citi API responses. Those responses can include sensitive payment data.

## Install from GitHub release

1. Install a userscript manager:
   - [Tampermonkey](https://www.tampermonkey.net/)
   - [Violentmonkey](https://violentmonkey.github.io/)
2. Open the latest userscript release asset:

   ```text
   https://github.com/Golfrey/citi-virtual-card-helper/releases/latest/download/citi-virtual-card-helper.user.js
   ```

3. Your userscript manager should prompt you to install or update the script.
4. Visit Citi's account summary page:

   ```text
   https://online.citi.com/US/ag/dashboard/summary
   ```

5. Click the **✦** button.

## Development

Install dependencies:

```bash
pnpm install
```

Install the Chromium test browser once and run the checks.

```bash
pnpm exec playwright install chromium
pnpm test
```

The test command checks TypeScript, builds the userscript, and exercises it in an isolated browser with synthetic responses. It does not need a Citi account.

Run the dev server:

```bash
pnpm run dev
```

Build the userscript:

```bash
pnpm build
```

The built userscript is written to:

```text
dist/citi-virtual-card-helper.user.js
```

## Release

Release builds are attached to GitHub releases as:

```text
citi-virtual-card-helper.user.js
```

The userscript metadata includes the GitHub release download/update URLs, so userscript managers can check for updates when the version changes.

## Documentation

Additional implementation notes:

- [`DRAGGABLE.md`](./DRAGGABLE.md) — how dragging works
- [`SHADCN_SHADOW_DOM.md`](./SHADCN_SHADOW_DOM.md) — how shadcn-style UI is isolated inside Shadow DOM

## Tech stack

- Solid
- Vite
- vite-plugin-monkey
- Tailwind CSS v4
- Local shadcn-style components
- Shadow DOM
