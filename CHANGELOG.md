# Changelog

All notable changes of this fork. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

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
