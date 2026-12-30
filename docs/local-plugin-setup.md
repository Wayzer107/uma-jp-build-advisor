# ChatGPT online and local setup

The primary online workflow is a remote advisor plugin in ChatGPT web through OpenAI Secure MCP Tunnel. The MCP server and repository checkouts stay on a host you control; that host can be Windows or a 64-bit Raspberry Pi Linux server. The installed Japanese game remains on Windows for catalog refreshes. The tunnel client opens an outbound connection to OpenAI and forwards tool calls to the local MCP process; it does not require a public MCP endpoint or inbound firewall rule. Register the tunnel-backed MCP connection in ChatGPT, then attach its verified app ID to the advisor package through `.app.json`. A bundled `mcp.json` and a healthy tunnel alone do not prove that ordinary ChatGPT has registered the tools.

The source package's `mcp.json` declares a local `stdio` server for compatible local hosts. That declaration alone does not connect a server to ChatGPT. The packaging script replaces it with a remote tunnel-bound MCP config for the account plugin.

The MCP App view remains responsive, and every MCP recommendation must include complete chat text. Verify connection, tool calls, and rendering separately in ordinary ChatGPT web and the target native mobile client, using current official developer documentation and direct observations. Write actions such as GameTora import, catalog refresh, inventory sync, and catalog publication also require an account and workspace that allow those tools. See [mobile and web setup](mobile-chatgpt-setup.md) for the separate optional Custom GPT Actions integration.

## Requirements

- Windows 10 or newer for local Japanese game-data refresh, or 64-bit ARM Linux for a persistent MCP/tunnel host
- Node.js 22 or newer, available as `node`
- Python 3.10 or newer, available as `python` on Windows or `python3` on Linux
- Git available as `git`
- A local clone of `Wayzer107/uma-jp-build-advisor`
- A local clone of the private `Wayzer107/uma-jp-build-advisor-private` repository when inventory sync is desired
- An OpenAI Platform tunnel associated with the ChatGPT workspace, plus a runtime API key with Tunnels Read and Use permissions
- The official `tunnel-client` binary from Platform tunnel settings or the latest OpenAI release

## Prepare the local repositories

1. Clone the public repository to `%USERPROFILE%\Documents\Codex\uma-jp-build-advisor-public` and the private repository to `%USERPROFILE%\Documents\Codex\uma-jp-build-advisor-private`, or set the corresponding paths in `%LOCALAPPDATA%\UmaBuildAdvisor\config.json`.
2. Build the server bundle from the public repository's `mcp-server` directory:

   ```powershell
   corepack pnpm install --frozen-lockfile
   corepack pnpm build
   ```

3. Install the plugin package folder at `C:\UmaBuildAdvisorPlugin` by copying `plugin-package\uma-build-advisor` there. This path avoids spaces in the tunnel's `stdio` command. From the public repository root, run:

   ```powershell
   Copy-Item -LiteralPath .\plugin-package\uma-build-advisor -Destination C:\UmaBuildAdvisorPlugin -Recurse -Force
   ```

   The package contains a prebuilt server bundle. For a fresh release, run the [Build View release checks](build-view-testing.md) with `corepack pnpm release:stage` before copying the package.
4. Configure the data and game roots in `%LOCALAPPDATA%\UmaBuildAdvisor\config.json` if the defaults do not match your machine:

   ```json
   {
     "publicRepoRoot": "C:\\Users\\<user>\\Documents\\Codex\\uma-jp-build-advisor-public",
     "privateRepoRoot": "C:\\Users\\<user>\\Documents\\Codex\\uma-jp-build-advisor-private",
     "gameRoot": "C:\\Steam\\steamapps\\common\\UmamusumePrettyDerby_Jpn",
     "pythonPath": "python",
     "autoSyncInventory": false
   }
   ```

   Environment variables `UMABUILD_PUBLIC_REPO_ROOT`, `UMABUILD_PRIVATE_REPO_ROOT`, `UMAMUSUME_GAME_ROOT`, `UMABUILD_PYTHON`, and `UMABUILD_AUTO_SYNC_INVENTORY` override the file. The local config is not included in the public repository or plugin package.

## Connect ChatGPT with Secure MCP Tunnel

1. In OpenAI Platform, create or reuse a Secure MCP Tunnel and associate it with the ChatGPT workspace you use. Creating or editing a tunnel requires Tunnels Read and Manage. Running the tunnel client and selecting the tunnel in ChatGPT requires Tunnels Read and Use.
2. Download the official latest `tunnel-client` release and make `tunnel-client.exe` available on `PATH`.
3. In PowerShell, create a local tunnel profile. Replace the ID with the tunnel ID shown by Platform:

   ```powershell
   .\scripts\setup-chatgpt-tunnel.ps1 -TunnelId "tunnel_..."
   ```

   The script points the profile at `C:\UmaBuildAdvisorPlugin\mcp-server\dist\index.js`. If the package is installed elsewhere, pass `-InstallRoot` with a path that has no spaces.
4. Start the tunnel client while registering and using the connection:

   ```powershell
   .\scripts\start-chatgpt-tunnel.ps1
   ```

   The script prompts for the runtime API key using a hidden prompt. Keep the foreground process online, or use the documented persistent service on the Pi. It does not save the key in the repository or package.
5. In ChatGPT web, open **Plugins → + → Add custom MCP server**. Choose **Connection: Tunnel**, select the existing tunnel, configure the intended authentication, review the risk warning, and create the private connection. For this private server, workspace/tunnel access controls protect the connection; MCP-level authentication is set to none. Confirm discovery includes `build.get_context`, `build.compare_decks`, deck comparisons and the `variants` input on `build.present_recommendation`. Reuse an existing matching connection instead of creating another one.
6. Obtain the connection's verified underlying app ID from its `.app.json` using Plugin Creator. The browser's `plugin_asdk_app...` URL identifies the registered connection; it is not the raw `asdk_app_...` value required in the package. Copy the actual app ID from the returned source rather than deriving or inventing it. Generate the account plugin archive with both verified identifiers:

   ```powershell
   python .\scripts\package_chatgpt_web_plugin.py --tunnel-id "tunnel_..." --app-id "asdk_app_..."
   ```

   The default archive is `%LOCALAPPDATA%\UmaBuildAdvisor\uma-build-advisor-chatgpt-plugin.zip`. It contains the registered `.app.json` connection, a remote `streamable-http` tunnel binding, and instructions. It contains no catalog, inventory, runtime key, or MCP server executable. Keep it private.
7. Use Plugin Creator to update the existing private advisor plugin with the archive, preserving its identity and audience. Create a new advisor plugin only for an initial installation. Confirm the saved root manifest references `.app.json`, and verify the raw app ID matches the registered connection. A successful ZIP upload does not prove tool invocation.
8. Refresh the existing registered MCP connection after server tool/schema updates, then start a new ordinary ChatGPT web conversation with the advisor enabled. Call `build.get_context` for `ja` and `global` separately. Confirm that discovery exposes `build.present_lineup`. For a multi-trainee prompt compare the returned Widget roster, the names in chat and the switcher buttons. Verify each button changes the heading and the six-card deck. Check switching builds, opening a card and asking a follow-up. Test native ChatGPT mobile separately. The local `stdio` configuration remains for compatible local hosts.

Use the official [Secure MCP Tunnel guide](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels), [connection and testing guide](https://developers.openai.com/plugins/deploy/connect-chatgpt), and [registered connection packaging guide](https://developers.openai.com/plugins/build/plugins). For a running service, `tunnel-client doctor --profile uma-build-advisor --health.listen-addr 127.0.0.1:0 --explain` checks configuration without conflicting with the daemon's existing health listener. Check the live daemon separately with `tunnel-client health --port 8080 --require-control-plane-poll`.

## Raspberry Pi host (64-bit Linux)

The Pi can host the MCP server and Secure MCP Tunnel client for ChatGPT web. The read-only Actions API is a separate optional route for text-only mobile access through a Custom GPT if the native ChatGPT mobile client does not expose the MCP app. Use 64-bit Raspberry Pi OS or another Debian-based ARM64 distribution. The installed Japanese game stays on Windows; the Pi can refresh the Japanese catalog from downloaded CDN files (see "Automatic asset updates" below). The requested public checkout path is ~/Sources/uma; keep private inventory in a separate sibling checkout.

1. Install Node.js 22 ARM64, Python 3.10 or newer, Git, and the official Linux ARM64 tunnel-client. Install Tailscale only if you choose to expose the optional Actions API through Funnel. Verify node --version, python3 --version, git --version, and tunnel-client --version.
2. Inspect ~/Sources/uma before writing there. If the directory is absent or empty, clone the public repository from https://github.com/Wayzer107/uma-jp-build-advisor.git into ~/Sources/uma. Clone the private Wayzer107/uma-jp-build-advisor-private repository separately into ~/Sources/uma-private only after configuring private-repository authentication on the Pi. Never put profiles under the public checkout.
3. Linux defaults point to ~/Sources/uma and ~/Sources/uma-private. Set UMABUILD_PUBLIC_REPO_ROOT and UMABUILD_PRIVATE_REPO_ROOT in local service environments if those paths differ. Leave gameRoot unset on the Pi unless it runs the automatic asset updates below; without it, the Pi serves published catalogs and private profiles only.
4. Build or refresh the server bundle from ~/Sources/uma/mcp-server:

   ~~~sh
   corepack pnpm install --frozen-lockfile
   corepack pnpm build
   ~~~

   The build creates the MCP bundle and the optional Actions API bundle. To update the packaged files used by the tunnel, run the [Build View release checks](build-view-testing.md) with `corepack pnpm release:stage` before restarting the service.
5. Set up ChatGPT web using the Secure MCP Tunnel, then assess native mobile support separately:

   ~~~sh
   cd ~/Sources/uma
   bash scripts/setup-chatgpt-tunnel.sh tunnel_...
   bash scripts/start-chatgpt-tunnel.sh
   ~~~

   To run the tunnel under systemd, use deploy/uma-build-advisor-tunnel.service.example, adjusting the Linux username and tunnel-client location if they differ. Store CONTROL_PLANE_API_KEY only in a root-owned, mode-600 /etc/uma-build-advisor/tunnel.env file. Register or reuse the ChatGPT MCP connection as above, then package the verified app binding:

   ~~~sh
   python3 scripts/package_chatgpt_web_plugin.py --tunnel-id tunnel_... --app-id asdk_app_...
   ~~~

   Keep the archive private. The package includes the registered connection and tunnel binding, without the executable or private data.
6. Test the connected advisor in ordinary ChatGPT web, then separately in the target native mobile client. If a client cannot use the MCP app, record the observed limitation. The read-only GPT Actions API remains a separate optional integration; deploy it only if requested. Its default bind is loopback, and it requires authenticated HTTPS ingress.
7. If the catalog was refreshed on Windows, pull the approved public commit on the Pi. Inventory sync uses the private checkout and requires its own GitHub authentication.

The generated remote plugin references the registered ChatGPT connection through `.app.json`. Its embedded Build View uses the MCP Apps UI bridge and responsive layout. Verify native mobile tool access and UI directly before claiming support. GPT Actions are a distinct read-only REST integration configured in a Custom GPT.
### Automatic asset updates

`scripts/refresh_from_umadl.py` keeps the Pi current without a game install. It runs `umadl sync --latest`, lays the downloads out like an installed game under `<umadl output>/game-root`, stages a catalog candidate when the master database changes, and refreshes the private artwork cache when the asset index changes. It never publishes: review the candidate, then call `maintenance.publish_catalog_update` with its ID.

The current game version comes from `uma.moe`, a community service. Only that version token is used; `umadl` turns it into the name of the root manifest and downloads everything from the game's own CDN. If the service is down, the run fails and the next one tries again.

~~~sh
uv venv --python 3.12 ~/.local/share/uma-build-advisor/image-extractor-venv
uv pip install --python ~/.local/share/uma-build-advisor/image-extractor-venv/bin/python UnityPy==1.25.4 Pillow==13.0.0
sed "s/YOUR_LINUX_USER/$USER/g" deploy/uma-asset-refresh.service.example | sudo tee /etc/systemd/system/uma-asset-refresh.service
sudo cp deploy/uma-asset-refresh.timer.example /etc/systemd/system/uma-asset-refresh.timer
sudo systemctl daemon-reload
sudo systemctl enable --now uma-asset-refresh.timer
~~~

Set `"gameRoot"` in `~/.config/uma-build-advisor/config.json` to `<umadl output>/game-root`; the publish tool validates candidates against it.

It needs Node.js 22.5 or newer and a `hachimi-tl-en-plus` checkout for the UmaTL English text; pull that checkout to pick up newer translations. Run `scripts/refresh_from_umadl.py --help` for the paths it uses.

## Local package setup

For a compatible local MCP host that supports `stdio`, add the bundled `mcp.json` configuration and point it at `node ${PLUGIN_ROOT}/mcp-server/dist/index.js`. This local configuration is useful for local development and is not required when the Web connection is established through Secure MCP Tunnel.

## Inventory

Use GameTora Collection Tracker's **Everything** export for the matching server. Import it with `inventory.import_gametora`; verify sections, unresolved IDs, and warnings. Review the candidate before `inventory.sync_profile` writes its profile, raw source, and history only to the private repo. Partial imports preserve sections omitted from the export. `autoSyncInventory` defaults to false.

Do not add or commit `profiles/`, local export files, credentials, game files, or runtime config to the public repository. The package does not read the game's account save database and no complete Hachimi inventory exporter is included.

## Updating Japanese game data

Call `maintenance.preview_catalog_refresh` for `ja` to extract the installed Japanese game data and current GameTora identifier feed into a staging candidate. Review the candidate and coverage. `maintenance.publish_catalog_update` copies only the selected catalog and pushes it to the configured public origin. It refuses Global publication until a separate Global source is verified.

Use the private evidence history, catalog, collection and simulation tools first. Search only for a specific decision-changing gap or when requested. If the MCP App view is unavailable, the tool still returns a full text summary in chat.
