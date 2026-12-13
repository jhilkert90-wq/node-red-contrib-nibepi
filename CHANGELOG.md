# Changelog

All notable changes of this fork. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Security
- `node-red-dashboard` range `~3.1.5` → `^3.6.6`: the old range pulled in a second, outdated
  dashboard with vulnerable `socket.io-parser`, `ws` and `cookie` (`npm audit`: 3 high).
  node-red-dashboard 3.x is no longer maintained upstream.

### Added
- VVM500 register overrides (`models.VVM500` in `dataregister.json`), merged only for that pump.
- Options: `weather.provider` (`openmeteo` default, `smhi`); `price.pv_enable`, `pv_host`,
  `pv_port`, `pv_path`, `pv_levels`; `price.lock_band1_max`, `lock_band2_min`,
  `lock_band2_max`, `lock_freq_lowest`, `lock_freq_highest`.
- VVM500 in the diagnostic and efficiency graphs. Review and plan: `docs/PLAN.md`.

### Fixed
- Wind forecast with Open-Meteo crashed (`checkWindMeteo` was missing).
- `lockFreq` rewrote the frequency band registers on every cycle.
- Hourly price timestamps and the elprisetjustnu.se date now follow the local time zone.
- Diagnostic efficiency counted twice per run.

### Changed
- Price source `nibe` no longer lowers the curve at EXPENSIVE; it only locks frequency and
  blocks additive heat.

### Removed
- Dead code (about 1300 lines).

### Security
- Removed a hard-coded weather API key.

## [1.2.2] - 2026-12-10

### Changed
- Uses nibepi from the fork `jhilkert90-wq/nibepi#1.2.2` (reliable alarm-251 reset, fixed Home
  Assistant MQTT discovery and more; see that repository's `docs/FORK.md`).

### Security
- `GET /config` (Node-RED admin API) now requires the `nibe-config.read` permission. Before,
  it returned the whole configuration, including the MQTT password and the price token, without
  authentication even when the editor was protected by `adminAuth`.

### Fixed
- A broken stored `adjust_s1`/`adjust_s2` value no longer turns the curve adjustment into `NaN`.
