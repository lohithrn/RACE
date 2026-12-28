# Real Estate Agent Eval Rules (AI-Agent Evaluator Protocol)

This evaluation is executed by an **AI agent** using live accessibility elements, visual page inspection, and **reference screenshots** (`eval-scripts/reference-shots/`) rather than brittle CSS selectors alone (because site UIs change frequently).

## Core Principles

1. **AI-Agent Adaptability (No Brittle Selectors Only):**
   - Treat CSS selectors below as **hints**, not hard requirements. If a button or drawer moves or is renamed, inspect the live page elements and reference screenshots to find the AI chat/search control visually.
2. **Single Persistent Browser Session:**
   - Reuse one persistent browser session across goals (using reset/delete/new-chat inside the UI, e.g. RealAssist™ Delete/Trash button) rather than spawning a fresh browser window per goal. Only create a fresh session if a site blocks or stalls.
3. **Never craft or pre-fill filtered search URLs.** Every evaluation must start from the plain homepage:
   - `https://www.realtor.com/`
   - `https://www.zillow.com/`
   - `https://www.redfin.com/`

## Platform-Specific Flows

4. **Realtor.com — Mandatory RealAssist™ Flow (see `reference-shots/realtor-realassist-reference.png`):**
   - Do **not** use the regular Realtor.com search bar.
   - Click the **RealAssist™** / **Ask a question** button (hint: `[data-testid="realassist-seeds-ask-a-question"]`) to open the **RealAssist™ Beta** chat drawer.
   - Submit the full natural-language buyer goal into the RealAssist™ input (hint: `#chat-input`), wait for the AI response + listing cards inside the drawer, and reset with the Trash/Delete button between goals.
5. **Zillow — Semantic / Natural-Language Search:**
   - Submit the full natural-language buyer goal in Zillow's homepage semantic search bar.
   - Verify whether `searchQueryState` and rendered cards actually obey every numeric constraint (e.g., `5 acres` = `217,800 sqft`, not silently downgraded to `4 acres` / `87,120 sqft`).
6. **Redfin — Two-Step City + `✦ Ask` AI Flow (see `reference-shots/redfin-ask-reference.png`):**
   - **Step 1:** Type **only the city/place name** (e.g. `Austin, TX`) in Redfin's search box to land on the city search view where the **`✦ Ask`** button appears in the top bar.
   - **Step 2:** Click **`✦ Ask`** (hint: `[data-testid="companion-entry-toggle"]`) to open the **Ask Redfin** AI drawer, type the full natural-language buyer goal into `textarea[data-testid="companion-input"]` (not the outer `DIV` wrapper), and click `[data-testid="companion-send-button"]`.
   - **Step 3:** Wait 6–8s for `Ask Redfin` to auto-update the URL & map results in place (do **not** click `companion-show-on-map` `target="_blank"` in single-webview Preview — it spawns `about:blank`). Also check whether filters from a prior query (e.g. `max-price`) bled into the next turn since `Ask Redfin` has no chat-reset button.

## Classification & Ranking Eligibility

7. **3-Way Outcome Taxonomy:**
   - `PASS`: Evaluable (not blocked), AI responded, and filters/listings satisfy all goal constraints.
   - `FAIL`: Evaluable (page & AI loaded cleanly), but dropped/relaxed constraints (e.g. `5 acres` → `4 acres`) or returned invalid matches.
   - `UNABLE`: Bot wall, CAPTCHA, blank interstitial, or stalled navigation prevented evaluation.
8. **Ranking Eligibility Rule:**
   - Only platforms with **`Evaluable Rate > 0%`** (`PASS` or `FAIL` runs) are **eligible** for capability ranking (`#1`, `#2`, ...).
   - Platforms with `0%` evaluable runs (`100% UNABLE`) must be shown explicitly as **`INELIGIBLE FOR RANKING (UNABLE)`** — never assigned a `#3` rank or fake composite score.
9. **Grounded Screenshots & HAR Network Logs:**
   - Never save or keep a screenshot taken over a blank box (`< 30KB`), loading spinner, or `"Press & Hold"` CAPTCHA next to a `PASS`/`FAIL` badge. Ground that results (`listings > 0` or final AI reply) finished rendering first.
   - Always record a `.har` network trace (`<platform>-trial-<n>.har`) alongside each screenshot so network behavior can be audited from `queries.html`.
