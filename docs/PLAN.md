# Review of the local changes and improvement plan

Review date: 2026-12-10. Scope: the owner's locally adapted `config_node.js`, `graph.js`,
`weather.js`, `dataregister.json` and nibepi `models/VVM500.json`, compared with branch 1.2.1.

## Fixed in 1.2.2 (this commit)

| # | Finding | Severity | Fix |
|---|---------|----------|-----|
| 1 | A weather API key was hard-coded in `config_node.js` and logged. | Security | Removed. Open-Meteo needs no key. Treat the old key as exposed and revoke it at the provider. |
| 2 | `checkWindMeteo()` was called but never defined: `ReferenceError` as soon as `weather.wind_enable` is on with Open-Meteo. | Bug | Implemented. |
| 3 | `lockFreq()` compared constants (75/76/90) instead of register objects: `.data` was `undefined`, so the three band registers were rewritten on every cycle (needless writes to the pump). | Bug | Rewritten: reads all band registers, writes only on change; band limits are options (`price.lock_band1_max`, `lock_band2_min`, `lock_band2_max`, `lock_freq_lowest`, `lock_freq_highest`). Fixed the `dMaddstart` else branch and a missing `dM` guard. |
| 4 | Price source `nibe`: `EXPENSIVE` silently set `heat_adjust = -1`. | Behaviour | Removed; a separate lock signal (-1 at EXPENSIVE/VERY_EXPENSIVE) drives `lockFreq`/`blockAdditive` only. |
| 5 | PV integration used a hard-coded LAN host and fixed thresholds. | Robustness | Options `price.pv_enable`, `pv_host`, `pv_port`, `pv_path`, `pv_levels`; off by default. |
| 6 | Hourly price timestamps used fixed offsets (+01:00 Tibber, +02:00 PriceAI): wrong for half the year. elprisetjustnu.se used the UTC date: wrong between 00:00 and 01:00/02:00 local time. | Bug | Real local UTC offset and local date. |
| 7 | Diagnostic efficiency was counted twice per compressor run and whole objects were saved to the `cpr_efficiency` graph. | Bug | Counted once at stop; only numbers are saved. |
| 8 | `dataregister.json`: the `fSeries` map was changed to VVM500 register numbers, which breaks every other F-series model. | Bug | `fSeries` restored; the VVM500 numbers live in a new `models.VVM500` override block, merged by `loadRegisterMap()` for that pump only. |
| 9 | About 1300 lines of dead code (`runPrice_old`, `notUsedAnyLongerrunPrice`, `olderlockFreq`, `oldlockFreq`, `runFanOrginal`, `NOTUSEDrunDiagnostic`). | Maintenance | Removed. |
| 10 | Full Open-Meteo responses and request URLs were logged at info level. | Noise | Logged at debug level. |

## Open points (need confirmation on the pump)

1. **Frequency band 1 registers.** `models.VVM500` uses 48666 (activate) with 49413/49429
   (start/stop). The numbering of band 2 (48665, 48667, 48669) suggests band 1 could be
   48666/48668/48670 or that 49397 is the matching activation register. Check on the VVM500 menu
   (blocked frequencies) which values change before relying on it.
2. **Energy counters.** `cpr_tot_kwh`/`cpr_hw_kwh` now point to 42395/42393, which are heat
   meter values (heat delivered), not compressor electricity. Graphs and the COP calculation
   then show heat, not consumption.
3. **Minimum frequency.** The price options allow `min_freq` 20, but `lockFreq` clamps to
   `lock_freq_lowest` (default 25).
4. **Duplicate titles in `VVM500.json`.** Two register pairs (48665/49389 and 48666/49397) had
   the same title; titles were made unique (register number appended), because Home Assistant
   derives entity ids from them.

## Next steps

- Add unit tests for `loadRegisterMap()`, `lockFreq()` and the price time helpers (needs the
  functions moved out of the node closure into a module).
- Split `config_node.js` (3600 lines) into modules: price, weather, fan, diagnostic, register map.
- Validate the configuration on load (types, ranges) and report errors in the editor.
