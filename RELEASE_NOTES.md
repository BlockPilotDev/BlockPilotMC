# BlockPilotMC v1.0.1

BlockPilotMC v1.0.1 is a maintenance release of the self-hosted Minecraft Java server management panel for Windows and Linux. It keeps the v1.0 feature set and improves Linux installation, startup, and systemd reliability.

## Main functions

- Create Paper, Purpur, Vanilla, Fabric, Folia, Forge, NeoForge, and Velocity servers.
- Import existing server folders and detect common JAR files, argument files, and launch scripts.
- Start, stop, restart, force-stop, and optionally auto-start managed servers.
- Use a live WebSocket console, send commands, search output, and keep console history.
- Browse and edit server files, manage `server.properties`, plugins, mods, and manually added JAR files.
- Search Modrinth, install supported `.mrpack` packages, and import server-pack archives.
- Create full or world-only backups, schedule world backups, and download or restore archives.
- Monitor host CPU and memory together with Java PID, Minecraft CPU, RSS memory, JVM limit, and uptime.
- Manage administrator and operator accounts, session limits, idle sign-out, login protection, and audit records.
- Choose a light or dark interface, upload a background image, edit sign-in text, and configure the panel port or optional bind IP.

## v1.0.1 maintenance changes

- Corrected the Linux platform-detection command used by `start-linux.sh`.
- The systemd installer now installs dependencies and builds the API and web interface before enabling the service.
- The systemd service starts the prebuilt `app.js` directly instead of running installation or build tasks during service startup.
- Panel port and bind-IP settings can be saved while the hardened systemd service keeps the remaining application files read-only.
- Added a one-line Ubuntu and Debian installer.
- Improved installation failure reporting by showing the service status and recent journal entries.

## Platforms and startup

BlockPilotMC supports Node.js 22–26, npm 10 or later, and a Java version compatible with the selected Minecraft server.

Windows source launchers:

```text
Start-BlockPilot-EN.bat   English
Start-BlockPilot-TW.bat   Traditional Chinese
Start-BlockPilot-ZH.bat   Simplified Chinese
Start-BlockPilot.bat      Language selection menu
```

Linux direct startup:

```bash
chmod +x start-linux.sh
./start-linux.sh
```

Ubuntu and Debian systemd installation:

```bash
curl -fsSL https://raw.githubusercontent.com/BlockPilotDev/BlockPilotMC/v1.0.1/scripts/install-ubuntu.sh | sudo bash
```

## Data and security

Runtime data stays under `runtime/` and Minecraft instances stay under `Server/`. These directories, together with `.env`, databases, logs, backups, secrets, and build output, are excluded from Git.

For remote administration, use HTTPS behind a trusted reverse proxy, a VPN, or another access-control layer. Do not expose the panel directly to an untrusted public network.

## Current limits

- One installation manages one host.
- CurseForge API-key integration is paused in v1.0.1. Server Pack ZIP upload, Modrinth `.mrpack`, and best-effort public URL import remain available.
- Windows and Linux release archives should be built and tested on their target platform.

## License

BlockPilotMC v1.0.1 is distributed under the [Apache License 2.0](LICENSE). Preserve the license and NOTICE files when redistributing the project or a modified build. Third-party packages and services remain subject to their own licenses and terms.
