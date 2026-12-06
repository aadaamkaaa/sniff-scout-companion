# Terrier roadmap

- [x] Network inventory + evidence-based connections + automatic wifi fingerprint places; optional place names, local persistence, 39 tests, v0.3.0 Windows/Mac downloads
- [ ] On-site network-map verification on Windows/Mac (blocked: needs owner's theatre network; OS outputs were simulated in automated checks)

- [x] Installable prototype (Windows, Mac Apple chip, Mac Intel) with tray puppy, chat chips, network sniffing
- [x] Auto wake on theatre wifi / router, goodbye after leaving, manual "Vége a műszaknak"
- [x] Szimat-napló export file to send back for the next version
- [x] Download page
- [ ] P0 audit of the desktop app (working / partial / visual-only)
- [x] P1 TERRIER CORE in Lovable Cloud: agent registration + token auth, heartbeat, tasks, priority, events, verification
- [x] P2 Live AI: real model calls, role-based model routing, usage/latency log, AI Center in the app
- [x] P3 Agent roles (Planning, Network, Verification) running real notebook tasks
- [x] Füzet (notebook) inside the app: owner writes anything, agents plan/think/answer, offline queue + sync
- [x] Autonomous tasks from heartbeat anomalies (rule-based INSTINCT diagnosis + rate-limited AI)
- [ ] Breed evolution: shift workers -> pitbull (always), network nomads -> greyhound (agár), else terrier
- [x] Update check: Füzet shows a notice + download button when CORE reports a newer version (in next packaged build)
- [ ] Silent self-update (needs signed update bundles; next step)
- [x] Füzet auto-sorting: kind/topic/person per line ("Kati: nem nyomtat"), sent to CORE
- [ ] Real-machine cable unplug test (blocked: needs owner on site; agent cannot touch cables)
- [x] Analyse first Szimat-napló (v0.1.0, 2026-11-14)
- [x] Log fixes: sleep/wake events, watchdog + hard command timeouts, DHCP server tracking (second-router alert)
- [ ] Skip first reading after wake, double-check wifi_lost
- [ ] Publish the app so the desktop Terrier can reach CORE (blocked: owner must press Publish)
- [ ] Show times from Füzet -> automatic quiet mode; later look up the theatre programme online
- [ ] One-click network repair (suggest-only for now)
- [x] Auto-save: keep every napló locally and send it to CORE automatically when Élő AI is on
- [x] Repackage v0.2.0 ZIPs and update download page
- [ ] Later: P4 memory consolidation, P6 self-correction, P7 multi-device sync, P8 full digital server room (basic network map shipped in v0.3.0), P9 Android

- [ ] Learned repair: "ipconfig /release + /renew" fixed internet once — add as approved one-click repair action (renew_ip), CORE suggests it when DHCP/gateway mismatch; blocked on Publish (desktop cannot reach CORE until published).
- [x] Cable → switch port: ask a smart switch (LLDP/CDP, one admin prompt) or "Keressük meg kihúzással" unplug hunt; learned answers saved per cable (v0.2.1)
- [ ] Owner: tell which switch models are in the server room (decides whether the smart-switch answer can work)
