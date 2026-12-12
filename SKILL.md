---
name: salesive-theme-builder
description: >-
  Build, scaffold, or modify a Salesive storefront THEME — a React + Vite +
  Tailwind SPA that renders a live merchant's store and is deployed with
  `salesive cook`. Use when creating or editing any salesive-* theme repo:
  wiring the Store API (products / categories / cart / orders / blogs / reviews),
  config-driven content via salesive-dev-tools, the salesive.config.json +
  salesive.form.json schemas, multi-mode (ecommerce / restaurant / business)
  storefronts, shopper login (Google + email OTP), the auto-injected chat
  widget, branding/theming, and verifying + deploying. Covers the canonical
  CLI/SDK workflow plus the non-obvious gotchas that bite every time.
---

# Building a Salesive storefront theme

A Salesive theme is a **React + Vite + Tailwind single-page app** that the
platform serves as a live merchant's storefront. You never ship data — you ship
a UI that, at runtime, reads the store's catalog/cart/orders from the Salesive
Store API and reads the store's branding/copy from injected config. The same
theme must work for *any* store of its declared type(s), so **nothing
store-specific is ever hardcoded** — names, copy, colors, currency, and catalog
all come from config + API at runtime.

**A Salesive store is not only an online shop.** It can be an **ecommerce** store
(products + variants), a **restaurant** (food menu + add-ons), or a **business /
services** store (services + add-ons, no shipping). You declare which you support
in `shopTypes`, and the catalog/cart/order endpoints return a `catalogType` +
per-item `itemType` so one theme can serve several types — write copy, labels,
and cart logic that adapt to the active type (see §5), never ecommerce-only
assumptions.

Two libraries do the heavy lifting:

| Concern | Package | What it gives you |
|---|---|---|
| **Data** (catalog, cart, orders, auth) | `salesive-api-axios` | Typed axios wrappers → `https://store.salesive.com/api/v1`, auto token + `x-shop-id` headers |
| **Content/branding** (copy, colors, logo) | `salesive-dev-tools` | Vite plugin that injects config as `window.SALESIVE_CONFIG`; `useSalesiveConfig()` hook; the `salesive` CLI (`init`/`dev`/`validate`/`cook`) |

> **Canonical docs — use either (both cover the full docs):**
> - **Full docs as one file:** https://docs.salesive.com/llms.txt (fetch it for
>   complete, LLM-friendly reference in a single request).
> - **Salesive Docs MCP:** https://docs.salesive.com/mcp — tools
>   `search_salesive_docs` + the read-only `query_docs_filesystem_salesive_docs`.
>
> Key pages: `/development.mdx`, `/quickstart.mdx`, `/routing.mdx`,
> `/widget.mdx`, `/form-builder/*`, `/api-reference/*`. The MCP is **read-only**
> — there's no tool to file doc-error reports; surface any doc errors to the user.

---

## 0. Before you build — orient

1. **Read the existing repo first** if one exists (`salesive.config.json`,
   `src/lib/`, `src/router.jsx`, any project memory). Match its conventions.
2. **Confirm the dev shop id is valid.** Scaffolds often ship a placeholder
   `VITE_SALESIVE_SHOP_ID` that returns 500. Point `.env` at a *real* shop you
   can read (the user's own store id works). Public reads need only the shop id.
3. **Reuse a running dev server; never broad-kill it.** `pkill -f vite` matches
   *every* Vite process including the user's — don't. Check the port
   (`curl -s localhost:5173`) and reuse it; if you must start your own, track
   its PID and kill only that.
4. Pick a **design direction** before writing components (see §10). Generic =
   bad. Decide on a point of view, a type system, a single accent.

---

## 1. Project setup

```bash
# Scaffold. Vite and React are the only supported build tool and framework, and
# init prompts for them when you leave the flags off, so pass both if scripting.
salesive init --name my-theme --build-tool vite --framework react
npm install salesive-api-axios salesive-dev-tools
```

Other flags: `--current` scaffolds into the current directory, `--force`
overwrites an existing one, `--package-manager npm|yarn|bun|pnpm`. There is no
`--template` flag.

**vite.config.js** — register the dev plugin (it's auto-disabled in prod builds):

```js
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { salesiveConfigPlugin } from "salesive-dev-tools";

export default defineConfig({
  plugins: [react(), salesiveConfigPlugin()],
});
```

**.env** (local dev only — the platform injects the real shop at runtime):

```
VITE_SALESIVE_SHOP_ID=<a real shop id you can read>
# VITE_SALESIVE_API_KEY is OPTIONAL — public reads work without it.
```

The SDK reads `VITE_SALESIVE_SHOP_ID` for the `x-shop-id` header and stores its
session token in `localStorage` under `SALESIVE_ACCESS_TOKEN` (mode in
`SALESIVE_AUTH_MODE` = `GHOST` | `USER`). Base URL: `https://store.salesive.com/api/v1`.

Typical file layout:

```
src/
  lib/salesive.js     # API wrapper (session, unwrap, data helpers)
  lib/config.js       # config merge + defaults + mode resolution
  context/            # CartContext, AuthContext
  components/         # Header, Footer, ProductCard, CartDrawer, modals, icons
  pages/              # Home, Shop, Product, Cart, Login, Blog, NotFound
  router.jsx  App.jsx  main.jsx  index.css
salesive.config.json  # variable DEFAULTS + metadata (required to deploy)
salesive.form.json    # the merchant-facing edit form (optional)
index.html            # boot loader, widget pre-theme, fonts
```

---

## 2. The data contract (`salesive-api-axios`)

**You do not create the guest session.** The Store API handles it: a visitor who
writes without a token (add to cart, save a wishlist item, post a review) is
given an anonymous guest session automatically, and a read without a token is
served without one. So there is no `createGhost()` call to make and no session
bootstrap to write.

Keep one `src/lib/salesive.js` that wraps the SDK, unwraps in one place, and
retries once on 401.

```js
import { auth, products, cart, orders, blogs } from "salesive-api-axios";

const unwrap = (res) => res?.data?.data ?? res?.data ?? null;

// Retry once on auth failure: the server may have rotated the session.
async function withSession(fn) {
  try { return await fn(); }
  catch (err) {
    const s = err?.response?.status;
    if (s === 401 || s === 403) return await fn();
    throw err;
  }
}

export const listProducts = (p = {}) => withSession(() => products.list(p).then(unwrap));
export const getProduct   = (idOrSlug) => withSession(() => products.getById(idOrSlug).then(unwrap));
export const listCategories = () => withSession(() => products.listCategories().then(unwrap))
  .then((d) => (Array.isArray(d) ? d : d?.categories || []).filter((c) => !c.deleted)); // hide soft-deleted
export const getCart = () => withSession(() => cart.get().then(unwrap));
// cart.addItem({ productId, variantId?, quantity }) | services: { serviceId, selectedAddons? }
// digital: { productId } only, and a digital item is read, not shipped
export const checkout = () => withSession(() => orders.createFromCart().then(unwrap));
```

**Sign-in detection is by `role`, never by token presence.** An anonymous guest
session is still a session, so "has a token" is not "is signed in". `GET
/auth/me` returns the shopper under `data.user` with a `role`. See §8.

**Shape notes (the API is loosely typed — always guard):**
- `products.list` → `{ products, pagination, statistics, catalogType }`.
- `products.listCategories()` → `GET /products/category`, returns an array that
  **includes soft-deleted** categories → filter `!c.deleted`.
- Product ids: `p._id || p.id`; images: `p.images?.length ? p.images : [p.image]`.
- **Dead image URLs are common.** Give every `<img>` an `onError` that swaps to
  a placeholder data-URI **once** (guard with a dataset flag to avoid loops).
- Money/currency is **per shopper** and already converted by the server: see §2a.
- Rate limited? `429` → retry with backoff.

---

## 2a. Money and shopper currency (Salesive is international)

Salesive stores sell worldwide. A naira store opened from the US shows dollars,
from the UK pounds, and the shopper pays in that currency. **The server does all
of it. The theme converts nothing**; it only formats the numbers it receives
with the currency it receives.

- **Store API answers in the shopper's currency.** `/products` (list, detail,
  category, add-ons), `/cart` and `/wishlist` come back already converted. Every
  item carries `currency` and `currencyCode` (e.g. `"USD"`, or the store code when
  nothing is converted), `shop.currency` and the cart `currency` are
  `{ code, symbol, name }`, and `data.priceCurrency` / `data.priceBase` plus the
  `X-Salesive-Price-Currency` header name the codes.
- **Page config is per visitor.** `window.SALESIVE_CONFIG.variables.currency` is the
  shopper's currency, `variables.storeCurrency` the store's own (set only when
  they differ), and `variables.shopperCurrency` has `current`, `base`, `source`
  (`override` | `auto` | `store`), `available`, `showSwitcher`, `serverConverted`.
- **Format with `Intl` and the code you were given**, letting the currency pick
  its decimals:

  ```js
  const fmt = (amount, code = window.SALESIVE_CONFIG?.variables?.currency?.code || "NGN") =>
    new Intl.NumberFormat(undefined, { style: "currency", currency: code }).format(amount);
  // per item: fmt(p.price, p.currencyCode)
  ```

- **Never** hardcode `₦`/`$`, fall back to `?? "NGN"` when a code is present,
  force `maximumFractionDigits: 0` (`$34.99` must not show `$35`; XOF/XAF must not
  show `.00`), or convert prices again (old `salesive-dev-tools/currency`
  `convert()`/`formatPrice` on API prices = double conversion).
- **Orders**: `POST /orders/from-cart` charges in the resolved shopper currency by
  itself; no currency param needed. Show order amounts as stored, in
  `order.currency` (foreign orders also carry `fx` and `base`). Optional guards:
  `expectedTotal` (items subtotal the cart showed) → `409 PRICE_CHANGED`;
  `currency` → `409 CURRENCY_CHANGED`. Foreign-currency orders pay by card only.
- **The currency button is the chat widget's**, bottom left in the chat colours,
  never on `/checkout`. Only hide it (`SalesiveWidget.currency.hide()` or
  `<html data-salesive-currency-switcher="off">`) if the theme ships its own
  switcher, built on `SalesiveWidget.currency.get()/set(code)/reset()` or
  `GET/PUT/DELETE /storefront/currency`. `SalesiveWidget.chat.hide()` no longer
  hides it.
- **Digital stores never convert.** Webhooks and the app API stay in store currency.
- **Safety net, not a licence:** the platform script redraws `Intl` formats that
  name the store code and lone `"₦"` text nodes for old themes. New work formats
  correctly. A theme that does its own currency handling must be added to
  `CURRENCY_AWARE_THEMES` in salesive-static-server `src/utils/serverCurrency.js`.
- **Test** with the button: pick USD and GBP, reload (choice sticks), and check a
  zero-decimal currency (XOF) and a price with cents.

Full docs: https://docs.salesive.com/shopper-currency

## 3. Content & branding (`salesive-dev-tools`)

`useSalesiveConfig()` returns `window.SALESIVE_CONFIG.variables`. In **dev** these
come from `salesive.config.json → variables` (injected by the Vite plugin). In
**production** the platform injects the live store's merged config: store
**identity at the top level** (`name`, `currency`, `logo`, `favicon`,
`description`, `socialMedia`, `location`, `type`, `app`) **and** the merchant's
edited theme variables. The plugin also auto-sets document title/description/
favicon from `app-name`/`app-description`/`app-favicon`.

**Golden rule: merge config over generic defaults; never hardcode shop copy.**
Build a single `useShop()` that layers: theme defaults ← merchant variables ←
live store identity. Empty strings must NOT wipe a default.

```js
// src/lib/config.js
import { useSalesiveConfig } from "salesive-dev-tools";

const BASE = {                       // generic, category-agnostic defaults
  name: "Your Store", description: "…",
  heroTitle: "…", heroSubtitle: "…", /* …all copy lives here… */
  instagram: "", contactEmail: "",
};

const injected = () => (typeof window !== "undefined" && window.SALESIVE_CONFIG) || {};
const isRealStore = (s) => Boolean(s && (s.type || s.currency || s.location || s.app));

function storeIdentity(s = injected()) {            // never hardcode identity
  if (!isRealStore(s)) return {};
  const out = {}; const set = (k, v) => { if (v != null && v !== "") out[k] = v; };
  set("name", s.name); set("logo", s.logo || s.app?.logo); set("favicon", s.favicon || s.app?.favicon);
  if (s.currency) out.currency = s.currency;
  set("instagram", s.socialMedia?.instagram);
  set("contactEmail", s.location?.email); set("contactPhone", s.location?.phone);
  return out;
}

const merge = (defaults, cfg) => {                  // skip empties so a blank field keeps the default
  const out = { ...defaults };
  for (const [k, v] of Object.entries(cfg)) if (v != null && v !== "") out[k] = v;
  return out;
};

export function useShop() {
  const variables = useSalesiveConfig() || {};
  const merged = merge(BASE, variables);
  Object.assign(merged, storeIdentity(injected()));
  return merged;
}
```

**Accent color**: read defensively (`color-primary || color-brand-primary ||
primary`), validate it's a hex, then set a CSS custom property once in an effect
so the whole stylesheet (`var(--color-accent)`) re-themes. Brand tokens are
conventionally **kebab-case** (`color-brand-primary`); content fields are
**camelCase** (`heroTitle`) because a form field `id` becomes the variable name.

---

## 4. `salesive.config.json` + `salesive.form.json`

**`salesive.config.json`** (required to deploy) — metadata + variable defaults.
`name` must be lowercase-with-hyphens; `version` semver. `shopTypes` gates which
stores can install the theme.

```json
{
  "name": "my-theme",
  "version": "1.0.0",
  "description": "…",
  "author": "You",
  "shopTypes": ["ecommerce", "restaurant", "business"],
  "routeOverrides": ["/cart", "/login", "/orders", "/account", "/blog"],
  "variables": { "color-primary": "#f5421e", "heroTitle": "…", "showBlog": true }
}
```

**`routeOverrides`** — declare the automatic routes your theme implements. The
platform owns a set of routes and serves its own page for each unless you claim
it:

```
/cart  /blog  /checkout  /account  /orders  /library  /payment  /invoice
/settings  /login  /logout  /privacy-policy  /terms  /about-us  /return-policy
```

Claiming one hands the **whole subtree** to your theme. Two rules that bite:

- **Only list a route you implement.** The platform stops falling back the
  moment you list it, so a claimed route with no page renders nothing.
- `/orders` also covers `/orders/:id`, and `/blog` covers `/blog/:slug`.

Minimum for a theme with the usual pages:

```json
"routeOverrides": ["/cart", "/login", "/orders", "/account", "/blog"]
```

Digital themes add `"/library"`. Only add `"/about-us"`, `"/terms"` or
`"/privacy-policy"` if you ship those pages.

**`salesive.form.json`** (optional) — the merchant-facing editor: `pages[] →
sections[] → fields[]`. **Every editable variable should have a matching field
here** (a field `id` *is* the variable name). Field types:

- `text` — `inputType`: `text|textarea|email|tel|url|number`, `placeholder`.
- `media` — `mediaType`: `image|video|file`; `multiple`, `minItems`, `maxItems`.
- `color` — hex default.
- `select` — `selectType`: `text|boolean|number`; `options:[{label,value}]`; `multiple`.
- `appBlocks` — a slot where the merchant places app widgets. See §7.

```json
{ "id": "heroTitle", "type": "text", "inputType": "text",
  "label": "Hero heading", "default": "…", "required": false }
```

Keep `config.json` variable defaults and `form.json` field defaults **in sync**.
Booleans: read them through a `truthy()` helper since they may arrive as
`"false"`/`"0"`/`""`.

---

## 5. Multi-mode themes (`shopTypes` / `catalogType`)

`shopTypes` declares what the theme supports; the catalog endpoints return a
`catalogType` + per-item `itemType` matching the active store:

| Store type | `catalogType` | Catalog shape |
|---|---|---|
| `ecommerce` | `product` | products + variants, shipping |
| `restaurant` | `food` | menu items + add-ons |
| `business` | `service` | services + add-ons, **no shipping/variants** |
| `digital` | `digital` | digital products (books, PDFs, courses), **no shipping**; the buyer reads or downloads what they bought |

`digital` is a real catalog type in the store API
(`normalizeCatalogType` returns it, and deliberately does not fall through to
`product`). It needs different copy and different flows, not a recoloured shop:

- **No shipping, ever.** No address step, no delivery estimate, no "track your
  order". A digital order is complete once it is paid.
- **`/library` is the buyer's shelf** of what they own, and it is an automatic
  route a digital theme usually claims (see §6 and §4 `routeOverrides`).
- **"Read" or "Download", never "Add to cart" language** for something already
  owned. Ownership is per buyer, so gate those screens on a signed-in shopper.
- A digital product still uses `productId` in the cart, with no `variantId`
  unless the store models editions that way.

Resolve mode **synchronously** to avoid a first-paint flash: explicit override
var → injected `type`/`catalogType` → default `ecommerce`. Keep per-mode COPY +
LABELS maps and branch the cart payload (`productId`+`variantId` vs `serviceId`+
`selectedAddons`) on `itemType`. As a last resort (auto mode, untyped dev shop),
detect once via a light `/products?limit=1` call and write it back with
`updateSalesiveConfig`.

A theme that only supports some types must say so in `shopTypes` rather than
pretending: a `digital` store installed on a shipping-first theme produces an
empty, confusing checkout.

---

## 6. Routing & pages

Use `react-router`. Cover the storefront surfaces (the platform treats some as
**automatic routes**): `/` (home), catalog (`/shop` or `/products`),
`/product/:slug`, `/cart`, `/login`, `/account`, `/orders`, `/blog` +
`/blog/:slug`, and a `*` NotFound. Add a `ScrollManager` that scrolls to top on
path change and to `#hash` anchors (retry once after content settles).

Declare what you implement in `routeOverrides` (§4). A route you render but do
not claim is dead code; a route you claim but do not render is a blank page.

---

## 7. Extensions — app blocks, embeds and scripts

Apps extend a theme without the merchant editing code. Three surfaces, and they
differ in **who places the app's code**:

| Surface | Who places it | Where |
|---|---|---|
| **App embed** | The merchant, one toggle | Head of every page |
| **App block** | The merchant, per slot, in the editor's **Apps** page | Wherever the theme put a slot |
| **Script** | The app, via the scripts API | Head, wherever its selector points |

A theme's job is the **app block slot**. An embed and a script need no theme
work at all: the platform injects them.

### The Apps page

A theme gets an **Apps** page in the merchant editor by declaring `appBlocks`
fields. Ship three, in a page of their own:

```json
{
  "page": "apps",
  "title": "App widgets",
  "sections": [{
    "id": "app-blocks",
    "title": "App widgets",
    "description": "Widgets from apps you installed, placed where shoppers will see them.",
    "fields": [
      { "id": "appBlocksProduct", "type": "appBlocks", "label": "Below the buy options on a product page" },
      { "id": "appBlocksCart", "type": "appBlocks", "label": "In the cart, under the checkout button" },
      { "id": "appBlocksOrderSuccess", "type": "appBlocks", "label": "After a finished order" }
    ]
  }]
}
```

The saved value is an **array** of placements, so the matching
`salesive.config.json` default is `[]`:

```json
"appBlocksProduct": [], "appBlocksCart": [], "appBlocksOrderSuccess": []
```

### The slot component

The storefront injects `window.SALESIVE_APPS.blocks` (the manifest) and
`window.SALESIVE_CONFIG.variables[name]` (the placements), **only when the store
has at least one block**. So the component must be safe before they exist, and
must render **nothing at all** when the slot is empty. An empty wrapper with
margins is the most common bug: it leaves a gap on every store with no apps.

```jsx
// src/components/AppBlockSlot.jsx
const manifest = () => (typeof window !== "undefined" && window.SALESIVE_APPS?.blocks) || {};
const placedList = (name) => (typeof window !== "undefined" && window.SALESIVE_CONFIG?.variables?.[name]) || [];
const json = (v) => { try { return JSON.stringify(v && typeof v === "object" ? v : {}); } catch { return "{}"; } };

export default function AppBlockSlot({ name, context = {}, className = "" }) {
  const raw = placedList(name);
  const placed = (Array.isArray(raw) ? raw : []).filter(
    (item) => item && typeof item.block === "string" && manifest()[item.block],
  );
  if (!placed.length) return null;

  return (
    <div className={`salesive-app-blocks ${className}`.trim()}>
      {placed.map((item, i) => (
        <div
          key={item.id || `${item.block}-${i}`}
          data-salesive-app-block={item.block}
          data-salesive-block-settings={json(item.settings)}
          data-salesive-block-context={json(context)}
        />
      ))}
    </div>
  );
}
```

Place it where the merchant's choice belongs:

```jsx
<AppBlockSlot name="appBlocksProduct" context={{ productId: item?._id }} className="mt-6" />
<AppBlockSlot name="appBlocksCart" className="mt-4" />
<AppBlockSlot name="appBlocksOrderSuccess" context={{ orderId }} />
```

`context` is how a block knows which product or order it is on. A block with no
context gets `{}` and must not assume one exists.

If the theme already depends on `salesive-dev-tools`, `<SalesiveAppBlocks
value={...} context={...} />` does the same thing; `hasAppBlock(key)` tells you
whether to reserve layout space. See the docs' **Theme extensions** page.

### Verify it

1. With no app installed, the slot renders nothing and leaves **no wrapper**.
2. Install an app with a block, place it in the editor's Apps page, reload: the
   placeholder carries `data-salesive-app-block="<slug>/<key>"`.
3. Uninstall: the slot disappears, again with no wrapper and no gap.

---

## 8. Shopper auth — Google + email OTP  ⚠️ read this carefully

The flows (all via `salesive-api-axios` `auth`):

- **Email OTP**: `auth.authenticate({ email })` → emails a **6-digit** code →
  `auth.verify({ email, otp })` (the SDK persists a `USER` token on success).
  `auth.resendOtp({ email })` to resend.
- **Google**: `GET /auth/google?redirect=false` (`auth.getGoogleAuth()`) returns
  `data.data.url` — the real consent URL carrying shop + callback **state**.
  Show a loading state, then `window.location = url`. The **callback completes
  on the server** (cookie-backed, `withCredentials`), so on return you just call
  `auth.me()` — there is no token to parse from the URL.
  (In *local* dev the callback redirects to the store's configured production
  URL from the OAuth state, so the full round-trip only completes on a deploy.)

### Detecting a signed-in shopper

Ask the server. `GET /auth/me` answers with the shopper and a `role`; a guest
session is `role: "guest"`. The presence of a token means nothing, because a
guest session has one from the first cart write.

```js
const GUEST_ROLES = new Set(["guest", "ghost"]);
const unwrapUser = (res) => res?.data?.data ?? res?.data;

export const isRealUser = (u) =>
  Boolean(u) && !!u.role && !GUEST_ROLES.has(String(u.role).toLowerCase());

export async function getCurrentUser() {
  try {
    const p = unwrapUser(await auth.me());
    const user = p?.user ?? p ?? null;
    return isRealUser(user) ? user : null;
  } catch {
    return null; // 401: no session at all
  }
}
export async function startGoogleLogin() {
  const res = await auth.getGoogleAuth();
  const url = res?.data?.data?.url || res?.data?.url;
  if (!url) throw new Error("Couldn't start Google sign-in.");
  return url; // redirect the browser here
}
export async function logout() {
  try { await auth.logout?.(); } catch { /* ignore */ }
  clearSession();
  // The next add-to-cart starts a fresh guest session on its own.
}
```

Do not gate UI on `localStorage.getItem(...)`. See
[Route Protection](https://docs.salesive.com/routing#route-protection) for the
same example.

Wrap this in an `AuthContext` that bootstraps `getCurrentUser()` once on mount,
exposes `{ user, isAuthed, openLogin, logout, completeLogin }`, and a shared
`AuthForm` used by both a login modal and the `/login` page. The real user
object has `name`, `email`, `avatar` (Google photo — render with
`referrerPolicy="no-referrer"` and an `onError` fallback to a user icon).

---

## 9. The chat widget

The Salesive chat bubble auto-injects from `salesive.shop/widget.js` at runtime —
**present in local dev too**, but it loads **asynchronously** and only on its
configured routes, so `window.SalesiveWidget` may be undefined for the first
moments after mount. Always guard calls with `?.` and **retry** (poll briefly)
rather than assuming it's ready. Theme it to the
accent by setting `window.SalesiveWidgetConfig = { theme: { primary, dark } }`
*before* the script loads (an inline `<script>` in `index.html` avoids a blue
flash) and calling `window.SalesiveWidget?.setTheme?.(...)` once mounted.
Control visibility with `SalesiveWidget.chat.hide()/show()/toggleVisibility()`
(these preserve chat state). E.g. hide it while a cart drawer/modal is open —
track whether *you* hid it so you only re-`show()` one you hid, and clear any
retry timer on cleanup.

---

## 10. Branding & boot

- `index.html`: inline a **boot loader** overlay (painted before the JS bundle),
  dismissed in `main.jsx` after React mounts. Its job is **functional, not just
  cosmetic** — it **holds the page during initial load so the injected
  `window.SALESIVE_CONFIG` is in place before first paint**, avoiding a flash of
  default/unstyled content (wrong name, colors, copy) while the platform injects
  the real store's config. This is a real, intentional delay — always ship a
  loader. Show the live store name via `window.SALESIVE_CONFIG.variables.name`.
  Note: an *infinite* loader/marquee animation traps headless
  `--virtual-time-budget` screenshots (see §12).
- A `ThemeVars` component sets `--color-accent` from config and re-themes the
  widget in one effect.
- Preconnect/​load fonts in `index.html`.

---

## 11. Design quality — don't ship generic

Themes are judged on craft. **Invoke a design skill before you start styling**,
not after you have already committed. Pick by what you need:

| Skill | Reach for it when |
|---|---|
| **impeccable** | You want one pass that designs, critiques and polishes: audit, simplify, harden, animate. The best default when starting a whole theme. |
| **frontend-design** | You are building the interface and want a distinctive, production-grade result rather than a template look. |
| **interaction-design** | The theme works but feels dead: microinteractions, transitions, hover and feedback states. |
| **ui-animation** | Motion specifically: springs, gestures, drag, clip-path reveals. Debug an animation that janks. |
| **landing-page-design** | The home page is the product. Hero formula, above-the-fold layout, CTA psychology. |
| **web-design-guidelines** | A review pass: accessibility, contrast, focus states, semantics. Run it on finished work. |
| **web-perf** | Measure real Core Web Vitals with Chrome DevTools before calling a theme fast. |
| **react-doctor** | Catch React mistakes before you commit: effect bugs, key misuse, stale closures. |

That list is a menu, not a checklist. Use the one or two that match the job; a
theme does not need all eight.

Principles that held up across every theme in the batch:

- **Commit to a point of view** (editorial, brutalist, luxe, playful) and carry
  it through type, spacing, borders, motion — not just color.
- **One signal accent**, everything else neutral; let the accent mean something.
- A real **type system** (display vs body vs mono), tight display leading,
  generous whitespace, intentional grid.
- Tasteful **motion**: reveal-on-scroll, hover transitions, a marquee — all
  respecting `prefers-reduced-motion`.
- Make **every state** good: empty cart, sold-out, loading skeletons, 404,
  broken images.
- Keep all copy **config-driven with generic defaults** so it reads well for any
  store in the category, never just your test shop.

**Derive tokens from config, and never let a colour helper throw.** A merchant
colour can be missing or malformed. Validate it before use and fall back to a
designed value: a helper called with `undefined` throws, and an uncaught throw in
a theme takes the whole storefront down to its error screen.

---

## 12. Content honesty (non-negotiable)

You're building for real merchants. **Never fabricate claims.** No invented
discount percentages, fake "free shipping over $X", or testimonials presented as
real. Marketing-flavored *placeholders* must be honest invitations ("Be first to
new drops"), and anything opt-in (promo popups) should default **off** so a
merchant opts in with their own real offer. **Every link must resolve** — no
nav/footer link that dead-ends or points somewhere unrelated; fix it or remove
it. (A promo/announcement modal pattern: content from config, a short on-load
delay, a `localStorage` throttle keyed by a hash of the content so editing the
message re-shows it, suppressed while other overlays are open.)

---

## 13. Verifying your work

You can't trust "it compiles." Run it.

- **Lint + build** every time: `npx eslint src/` and `npm run build`. (ESLint
  with no React plugin flags JSX-only components as unused — add
  `argsIgnorePattern: "^[A-Z_]"` / `varsIgnorePattern` for `<Icon/>`-style refs.)
- **Headless screenshots** for layout — use `--headless=new` (plain `--headless`
  hangs and never writes the file):
  ```bash
  timeout 40 google-chrome --headless=new --no-sandbox --disable-dev-shm-usage \
    --window-size=390,844 --virtual-time-budget=9000 \
    --screenshot=/tmp/x.png "http://localhost:5173/product/<slug>"
  ```
  `/shop` and `/product/:slug` capture reliably; pages with **infinite
  animations** (home marquee, boot loader) keep virtual-time busy → either wait
  in real time via CDP, or retry and accept the first good PNG.
- **Interactive flows via the Chrome DevTools Protocol** (Node 22 has a built-in
  `WebSocket`). Drive a real click/redirect and assert DOM — far stronger than a
  static shot. Two proven recipes:
  - *Mock the network* with the CDP `Fetch` domain to drive auth (email→OTP→
    authed→logout) **without sending real OTP emails**: fulfill `*/auth/*` with
    canned JSON (echo CORS headers + handle the `OPTIONS` preflight; match the
    **real** shapes — `me` returns `data.user` with `role`); `continueRequest`
    everything else (e.g. `/auth/ghost`).
  - *Real-token check*: seed a known `SALESIVE_ACCESS_TOKEN` via
    `Page.addScriptToEvaluateOnNewDocument`, then assert the logged-in UI.
  - For overflow/scroll, measure in-page: `el.scrollWidth > el.clientWidth`,
    `offsetHeight - clientHeight`. (Note: headless Linux uses overlay scrollbars
    that don't paint custom `::-webkit-scrollbar` in a static shot — verify the
    *measurement*, and have the user eyeball the visual.)
- **Custom scrollbars / PC-only UI**: headless reports no mouse, so
  `@media (hover:hover) and (pointer:fine)` rules won't trigger there — that's
  expected, not a bug.

Common layout fix: a flex/grid child that overflows instead of scrolling needs
**`min-w-0`** on itself and its constrained ancestors (the `min-width:auto`
default lets it expand past the container).

---

## Theme emails and backend functions (optional)

Two optional folders at the project root ship with the theme inside `.salesive/`.
They are checked by `salesive validate` and `salesive cook`, reviewed with the
theme, never served. Docs: "Email templates" and "Theme backend functions".

### `emails/` (Handlebars)

- `emails/<key>.hbs`, one per key: `order-confirmed`, `shipment-update`,
  `digital-purchase`, `digital-access-expiring`, `digital-access-expired`,
  `digital-renewal-upcoming`, `digital-renewal-failed`, `chat-message`,
  `login-code` (shopper OTP only). No file for a key = Salesive's own email.
- `emails/layout.hbs` wraps every email and workflow emails; it must contain
  `{{{body}}}` exactly once. `emails/partials/<name>.hbs` used as `{{> name}}`
  (max 30, static names only).
- Optional front matter on key files: `subject:` and `preheader:` only.
- Context: `store`, `customer` (may be null), `theme.settings`, `links`, `year`,
  plus per key (`order`, `shipment`, `item`, `access`, `renewal`, `message`,
  `code`). Money has a `...Formatted` twin. `login-code` must show `{{code}}`.
- Only allowed helpers (`if unless each with lookup eq ne gt gte lt lte and or
  not default upper lower capitalize truncate formatMoney formatDate join`).
  Unescaped `{{{ }}}` only for `body` (layout) and `message.html`. No dynamic or
  inline partials, no decorators. Limits: 100 KB a file, 1 MB total, 50 files.
- Inline styles and tables, as for any email. A render failure falls back to
  Salesive's email, so a theme can never drop a message.
- `salesive emails preview [key] [--open] [--out dir]` renders with sample data.
  Merchants turn theme emails on or off (all, or per email) and can take emails
  from another theme they own, in Settings > Emails, with preview and test send.

### `functions/` (backend routes at `/_fn/<route>`)

- `functions/hello.ts` is `/_fn/hello`; `ai/chat.ts` is `/_fn/ai/chat`;
  `index` is dropped; any path segment starting with `_` is shared code, not a
  route. Segments `[a-z0-9-]`, depth at most 4, at most 50 routes.
- `export default async function handler(req, res, ctx)`, or return a `Response`.
  `ctx`: `store`, `customer` (null for guests, check it), `theme`, `settings`,
  `preview`, `env` (developer secrets), `secrets.get(name)` (merchant secret,
  async), `storage` (KV shared by every store on the theme, so put
  `ctx.store.id` in keys), `api` (Salesive API as the store), `forward`.
- Declare permissions in `salesive.config.json` `backend`: `egress` (hosts
  `fetch` may call, https:443 only), `secrets` (developer secret names),
  `scopes` (API scopes for `ctx.api`), `routes` (forward routes to your own
  server, signed with `X-Salesive-Signature`). Merchant secrets are fields
  `{ "id": "...", "type": "secret" }` in `salesive.form.json`, no `default`.
- Web APIs only in production (no `fs`, no `process`, no Node built ins). Limits:
  2 s CPU, 150 MB, 2 MB a function, 1 MB request, 10 MB response, 20 fetches and
  200 bridge calls per call, 429 over the rate limits.
- Developer secrets: `salesive secrets set|list|unset NAME`, `salesive secrets
  forward-key [--rotate]`; values are never passed as arguments. Logs:
  `salesive logs [--route r] [--limit n] [--json]`.
- `salesive dev` serves `/_fn/*` locally. Merchants must consent to scopes,
  egress hosts and merchant secret keys when they activate the theme. A preview
  of a theme that is not active runs with no `ctx.api` and no customer. A new
  version runs on other stores only after admin approval.

---

## 14. Deploy

```bash
salesive validate            # required fields, name format, semver, variables
salesive auth set-token      # one-time, to talk to the Themes API
salesive cook                # packages + uploads (config.json required, form.json optional)
```

`cook` excludes `node_modules/`, `.git/`, `*.log`, etc. CI typically runs only
`salesive cook` (no lint/build gate) — so **lint and build locally** before
deploying. Commit/push and deploy only when the user asks.

---

## 15. Definition of done

- [ ] `npx eslint src/` and `npm run build` both clean.
- [ ] Prices formatted with `Intl` + the given currency code (no `₦`, no 0-decimal force, no client-side conversion); checked in USD, GBP and XOF
- [ ] No hardcoded store-specific text/colors/currency — all config-driven with
      generic defaults; identity from `storeIdentity`.
- [ ] Every nav/footer/CTA link resolves; no fabricated claims.
- [ ] Auth (if added) detects sign-in by **role**, not token presence; a guest
      session reads as logged out; avatar/name/email render for real users.
- [ ] Catalog, product, cart, search, empty/loading/404/broken-image states all
      look intentional.
- [ ] Verified in a real browser (screenshot/CDP), not just compiled.
- [ ] `salesive.config.json` ⇄ `salesive.form.json` defaults in sync.
- [ ] `routeOverrides` lists every automatic route you implement, and **nothing
      you do not** (`/orders` and `/blog` cover their `:id` subtrees).
- [ ] Three `appBlocks` fields exist with `[]` defaults, each slot renders
      nothing at all when empty, and no slot leaves a wrapper or a gap.
- [ ] You did **not** kill the user's dev server.

---

## Process notes (how to work on these)

- **Consult the advisor** before committing to an architecture and before
  declaring done; verify empirically and trust the screenshot over CSS theory.
- **Confirm before outward/irreversible actions** (deploy, push, deleting files
  you didn't create). Surface mismatches instead of plowing ahead.
- Prefer **reusing** the running dev server; pick sensible defaults and state
  them rather than over-asking.
- When the docs are wrong (they sometimes are — e.g. the auth Route Protection
  snippet), trust the **real API response** you can curl, and tell the user.
