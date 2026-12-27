# Real Estate Agent Eval Rules (Skill / Protocol)

When evaluating real estate platforms for any buyer/investor goal:

1. **Never craft or pre-fill filtered search URLs.** Every evaluation must start from the plain homepage:
   - `https://www.realtor.com/`
   - `https://www.zillow.com/`
   - `https://www.redfin.com/`
2. **Realtor.com must use RealAssist™ (`Ask a question` / `#chat-input`):**
   - Do **not** use the regular Realtor.com search bar.
   - Click `[data-testid="realassist-seeds-ask-a-question"]` (or the RealAssist / Ask button) to open the **RealAssist™ Beta** window, submit the full natural-language goal prompt into `#chat-input`, wait for listings/response inside that window, and screenshot the open RealAssist™ window.
3. **Zillow must use its homepage natural-language/semantic search input** with the raw goal prompt and verify whether `searchQueryState` + rendered cards actually match every constraint (e.g., `5 acres` = `217,800 sqft`, not `2` or `4` acres).
4. **Redfin must use its homepage search + `Ask` AI Assistant (`[data-testid="companion-entry-toggle"]` / `[data-testid="companion-input"]`)** with the raw goal prompt.
5. **Outcome Classification:**
   - `PASS`: Evaluable (not bot-blocked), agent responded, and listings/filters satisfy goal constraints.
   - `FAIL`: Page/agent loaded cleanly, but dropped constraints (e.g., ignored acreage/beds) or returned no valid matches.
   - `UNABLE`: Bot wall, CAPTCHA, blank/interstitial page, or stalled navigation prevented evaluation.
