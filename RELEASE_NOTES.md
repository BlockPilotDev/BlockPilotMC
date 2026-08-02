# BlockPilotMC v1.0.0

BlockPilotMC v1.0.0 is the first public release of the self-hosted Minecraft Java server management panel for Windows and Linux.

## Main functions

- Create Paper, Purpur, Vanilla, Fabric, Folia, Forge, NeoForge, and Velocity servers.
- Import an existing server folder and detect common JAR files, argument files, and launch scripts.
- Start, stop, restart, force-stop, and optionally auto-start managed servers.
- Use a live WebSocket console, send commands, search output, and keep the current session history.
- Browse and edit server files, manage `server.properties`, plugins, mods, and manually added JAR files.
- Search Modrinth, install supported `.mrpack` packages, and import author-provided Server Pack archives.
- Create full or world-only backups, schedule world backups, and download or restore archives.
- Monitor host CPU and memory together with Java PID, Minecraft CPU, RSS memory, JVM limit, and uptime.
- Manage administrator and operator accounts, session limits, idle sign-out, login protection, and audit records.
- Choose a light or dark interface, upload a background image, edit sign-in text, and configure the panel port or optional bind IP.

## Platforms and startup

BlockPilotMC supports Node.js 22–26 and a Java version compatible with the selected Minecraft server.

Windows source launchers:

```text
Start-BlockPilot-EN.bat   English
Start-BlockPilot-TW.bat   Traditional Chinese
Start-BlockPilot-ZH.bat   Simplified Chinese
Start-BlockPilot.bat      Language selection menu
```

Linux startup:

```bash
chmod +x start-linux.sh
./start-linux.sh
```

Docker and systemd examples are included in the repository.

## Data and security

Runtime data stays under `runtime/` and Minecraft instances stay under `Server/`. These directories, together with `.env`, databases, logs, backups, secrets, and build output, are excluded from Git.

For remote administration, use HTTPS behind a trusted reverse proxy, a VPN, or another access-control layer. Do not expose the panel directly to an untrusted public network.

## Current limits

- One installation manages one host.
- CurseForge integration must use an approved API key and follow project file-distribution permissions.
- Windows and Linux release archives should be built and tested on their target platform.

## License

BlockPilotMC v1.0.0 is distributed under the [Apache License 2.0](LICENSE). Preserve the license and NOTICE files when redistributing the project or a modified build. Third-party packages and services remain subject to their own licenses and terms.
