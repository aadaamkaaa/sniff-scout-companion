<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Project rules

- The installable Terrier app lives in `desktop/` as a dependency-free Electron app (plain CommonJS + static HTML UI); keep it build-step free so it can be cross-packaged from Linux with `@electron/packager` run outside the project.
- Terrier's work/sleep rules live in `desktop/lib/area.js` and OS-output parsers in `desktop/lib/parse.js` as pure functions; they are covered by `src/test/terrier-*.test.ts`, so change rules there, not in `main.js`.
- Packaged ZIPs are uploaded as Lovable Assets (`src/assets/*.zip.asset.json`) and linked from the download page at `/`; never commit the ZIP binaries.
- Terrier only observes network state (internet, router, wifi, cables, DHCP servers) and the owner's own notes; local files are the source of truth and `desktop/lib/core-client.js` syncs them to TERRIER CORE (`/api/public/core/*`) via an offline outbox, because shows and offline periods must never lose data.
- TERRIER CORE (cloud brain) lives in `src/lib/core/`: deterministic INSTINCT/verification/priority are pure modules, AI calls only go through `ai.server.ts`, so AI conclusions are always checked against measurements.
- The desktop enrollment key is injected only at packaging time (`desktop/enroll.key`, gitignored); only its sha256 lives in `src/lib/core/config.ts`.
- Every OS command in the sniffer has a hard kill deadline and main.js runs a watchdog that restarts the loops, because a hung Windows command froze v0.1 for 8 hours.
- Self-repair rules (when to flush DNS / renew IP, learning from outcomes) live in `desktop/lib/repair.js` as pure functions tested by `src/test/terrier-repair.test.ts`; main.js only runs the commands, so the decision logic stays testable.
- Switch-port finding lives in `desktop/lib/port.js` (LLDP/CDP parsers, tested by `src/test/terrier-port.test.ts`) and the unplug hunt in `desktop/lib/cablehunt.js`; the capture itself needs one admin prompt (pktmon / tcpdump) and only runs when the owner asks, because dumb switches send nothing and we never guess a port.
- Network discovery uses bounded private IPv4 ping/ARP probes in `desktop/lib/discovery.js` (source-bound on Mac/Linux, interface-tagged ARP only for overlapping Windows subnets); pure evidence and wifi-place clustering live in `network-map.js`, because subnet proximity must never invent cables, rooms, names or device roles. The desktop map view stays in `desktop/ui/network-ui.js` and persists in local JSON before CORE sync.
- CORE validates bounded network-map summaries in `src/lib/core/network-summary.ts` and exposes provenance/timestamps as AI evidence, so remote reasoning preserves uncertainty without requiring a new database table.
- TP-Link vendor recognition uses the offline IEEE prefix snapshot in `desktop/lib/tplink-oui.json`, because DNS names alone cannot establish manufacturer and shows may run offline.
- Füzet free-text sorting (kind, topic, person per "Name: ..." line) lives in `desktop/lib/categorize.js` as pure functions tested by `src/test/terrier-categorize.test.ts`, so it works offline before CORE.
