<div align="center">


  <img src="./docs/assets/blockpilot-logo.png" alt="BlockPilotMC 標誌" width="112" />

  <h1>BlockPilotMC</h1>
  <p><strong>適用於 Windows 與 Linux 的自架式 Minecraft Java 伺服器管理控制板</strong></p>

  [![版本](https://img.shields.io/badge/版本-v1.0.5-5865F2.svg)](./RELEASE_NOTES.md)
  [![平台](https://img.shields.io/badge/平台-Windows%20%7C%20Linux-1f6feb.svg)](./docs/INSTALLATION.md)
  [![Node.js](https://img.shields.io/badge/Node.js-22--26-43853d.svg)](https://nodejs.org/)
  [![授權](https://img.shields.io/badge/授權-Apache%202.0-c97b28.svg)](./LICENSE)
  [![語言](https://img.shields.io/badge/介面-English%20%7C%20繁體中文%20%7C%20简体中文-6f42c1.svg)](#語言)

  <p>
    <a href="https://github.com/BlockPilotDev/BlockPilotMC">GitHub</a>
    · <a href="./docs/INSTALLATION.md">安裝</a>
    · <a href="./docs/CONFIGURATION.md">設定</a>
    · <a href="./SECURITY.md">安全政策</a>
  </p>

  <p id="語言">
    <a href="README.md">English</a> ·
    <a href="README.zh-TW.md">繁體中文</a> ·
    <a href="README.zh-CN.md">简体中文</a>
  </p>
</div>


## BlockPilotMC 是什麼？

BlockPilotMC 是一套自架式 Minecraft Java 伺服器管理控制板。你可以在瀏覽器裡建立或匯入伺服器、開關伺服器、查看即時主控台、編輯檔案、管理插件與模組、安裝模組包、建立備份、管理帳號並查看主機資源。面板運行在自己的 Windows 或 Linux 主機上，世界檔、設定、帳號資料與備份都由自己保存。

它適合想要管理一台或多台 Minecraft 伺服器，又不想在終端機、檔案總管與備份工具之間來回切換的使用者。

## 介面畫面

### 伺服器總覽

查看主機負載、Minecraft 程序、面板狀態與伺服器入口。

<img src="./docs/assets/screenshots/1.png" alt="BlockPilotMC 伺服器總覽" width="100%" />

### 我的伺服器

直接查看伺服器是否運行，並使用常用的啟動與停止操作。

<img src="./docs/assets/screenshots/2.png" alt="BlockPilotMC 我的伺服器" width="100%" />

### 備份中心

查看備份內容、大小、存放位置，以及下載與還原操作。

<img src="./docs/assets/screenshots/3.png" alt="BlockPilotMC 備份中心" width="100%" />

### 安裝伺服器

依照畫面建立 Paper、Purpur、Vanilla、Fabric、Folia、Forge、NeoForge 或 Velocity 伺服器。

<img src="./docs/assets/screenshots/4.png" alt="BlockPilotMC 安裝伺服器" width="100%" />

### Modrinth 瀏覽

從面板搜尋 Modrinth，並挑選可用於伺服器的模組包版本。

<img src="./docs/assets/screenshots/5.png" alt="BlockPilotMC Modrinth 瀏覽" width="100%" />

### 壓縮檔與網址匯入

上傳 `.mrpack`、Server Pack ZIP，或貼上直接下載網址。

<img src="./docs/assets/screenshots/6.png" alt="BlockPilotMC 壓縮檔與網址匯入" width="100%" />

### 匯入現有伺服器

選擇既有伺服器資料夾，並由 BlockPilotMC 協助判斷啟動指令。

<img src="./docs/assets/screenshots/7.png" alt="BlockPilotMC 匯入現有伺服器" width="100%" />

## 主要功能

1. 建立或匯入 Paper、Purpur、Vanilla、Fabric、Folia、Forge、NeoForge、Velocity 與自訂啟動方式的 Minecraft Java 伺服器。
2. 使用即時 WebSocket 主控台輸入指令、查看彩色輸出、重新連線、搜尋並保存完整工作階段紀錄。
3. 瀏覽與編輯伺服器檔案，管理 `server.properties`、插件、模組與手動放入的 JAR。
4. 搜尋 Modrinth、安裝支援的 `.mrpack`，並匯入作者提供的 Server Pack 壓縮檔。
5. 手動或排程建立完整備份與世界備份，可在「設定」指定備份儲存資料夾，再從面板下載或還原。
6. 查看主機 CPU、記憶體，以及 Java PID、Minecraft CPU、RSS 記憶體、JVM 上限與運行時間。
7. 管理管理員與操作員帳號、登入期限、閒置登出、登入保護與稽核紀錄。
8. 切換深色或淺色介面、上傳背景圖、修改登入頁文字，並設定面板端口或選用綁定 IP。
9. 內建 Discord Webhook 與 Bot 整合，支援通知、雙向聊天、頻道主題與受限遠端指令。
10. 支援 Windows、Linux 原始碼啟動，並提供 systemd 與 Docker 範例。

## Discord 整合與 Minecraft 通知

BlockPilotMC v1.0.5 內建每台 Minecraft 伺服器獨立的 Discord 整合，可同時使用 **Webhook 通知** 與 **Discord Bot 雙向橋接**。

### Minecraft → Discord Webhook 通知

可依伺服器個別設定 Webhook URL 與 Discord 顯示名稱，並選擇要送出的事件：

- **伺服器狀態**：啟動、完成啟動、停止及異常結果。
- **玩家加入／離開**：玩家登入與離線事件。
- **玩家聊天**：將 Minecraft 玩家聊天轉送到 Discord。
- **警告與錯誤**：可選擇將重要警告、錯誤與異常摘要送到 Discord。
- Webhook URL 只在 API 後端加密保存，一般設定讀取不回傳明文。

### Discord Bot → Minecraft 雙向聊天與管理

Bot Token 只在 API 後端加密保存。啟用前需在 Discord Developer Portal 開啟 **Message Content Intent**，並讓 Bot 在指定頻道具備 `View Channel`、`Send Messages`、`Read Message History`；若要自動更新頻道主題，還需要 `Manage Channels`。

可設定：

- Discord 伺服器 ID 與頻道 ID。
- **Discord → Minecraft 聊天**：透過 `tellraw` 將指定頻道的一般訊息顯示到遊戲內。
- **遠端管理指令**：依玩家權限身分組、管理員權限身分組及單獨允許使用者控制。
- **指令前綴**：預設 `!bp`。
- **頻道主題自動更新**：可依設定週期顯示伺服器狀態、核心、玩家資訊與運行時間。

### Minecraft 指令偵測與 Discord 權限

BlockPilotMC 會分析伺服器啟動檔、JAR、Forge／NeoForge libraries、模組與執行中的 `help` 輸出，建立可用指令清單；偵測到 `spark` 時也可提供 TPS / MSPT 查詢能力。

每個指令可分別控制：

- **管理員可用**
- **玩家可用**

權限規則為：

- 管理員權限身分組與單獨允許使用者可使用已啟用的管理員指令。
- 玩家權限身分組只能使用另外開啟「玩家可用」的指令。
- 同時具有玩家與管理員身分時，以管理員權限為優先。
- 可使用「套用安全建議」、「清除玩家權限」與「取消全部指令」快速調整。
- 管理指令、拒絕與錯誤結果會納入稽核紀錄，Token 不會寫入稽核內容。

更多設定方式請參閱 [`docs/DISCORD.md`](docs/DISCORD.md)。

## 執行需求

- Node.js `22` 至 `26`
- npm `10` 以上
- 與 Minecraft 版本相容的 Java
- Chrome、Edge、Firefox、Safari 等現代瀏覽器
- SQLite 已內建，不需要另外安裝資料庫服務

## 安裝方式

### Windows

依照需要選擇啟動語言：

```text
Start-BlockPilot-TW.bat   中文（繁體）
Start-BlockPilot-ZH.bat   中文（簡體）
Start-BlockPilot-EN.bat   English
Start-BlockPilot.bat      啟動時選擇語言
```

三個語言版本都會檢查 npm；若未安裝且電腦可使用 `winget`，會安裝 Node.js LTS。啟動器會依 `package-lock.json` 安裝固定版本的相依套件並建置專案。完成後，Windows 會開啟兩個控制台：WEB 啟動視窗顯示面板網址，API 視窗顯示服務訊息。成功的 Dashboard 輪詢不再逐筆輸出，避免 API 視窗快速洗版。

BlockPilotMC v1.0.5 改用內含 Windows x64 預編譯檔的 `better-sqlite3` 13.0.2，因此一般支援的 Windows x64 環境不需要事先安裝 Python 或 Visual Studio Build Tools。若 npm 仍退回原生編譯，啟動器會把完整內容保存到 `runtime/install/npm-install.log`，並以簡短訊息提示安裝 Python 3，以及含有「使用 C++ 的桌面開發」工作負載的 Visual Studio 2022 Build Tools。正式環境相依套件稽核則保存於 `runtime/install/npm-audit.log`，只回報結果，不會自動套用可能造成不相容的強制修正。

第一次啟動會建立 `.env`，並在控制台顯示隨機管理員密碼。請先保存，再於登入後修改密碼。

### Linux

Ubuntu 與 Debian 可使用一行指令安裝為 systemd 服務：

```bash
curl -fsSL https://raw.githubusercontent.com/BlockPilotDev/BlockPilotMC/v1.0.5/scripts/install-ubuntu.sh | sudo bash
```

安裝完成後開啟 `http://<主機IP>:8787`。安裝程式會顯示一次初始管理員密碼，並設定開機自動啟動。

若只想在下載或 Git clone 的專案資料夾直接執行：

```bash
npm ci
chmod +x start-linux.sh
./start-linux.sh
```

`start-linux.sh` 會在缺少 `.env` 時建立初始設定、視需要安裝 Linux 相依套件、完成建置並啟動面板。防火牆、systemd 與其他發行版說明請查看 [安裝說明](docs/INSTALLATION.md)。

### 手動啟動原始碼

請先進入含有 `package.json` 的 BlockPilotMC 專案根目錄，再執行：

```bash
npm ci
npm run setup-env
npm run build
npm start
```

預設本機網址：

```text
http://127.0.0.1:8787
```

同網段裝置需要連入時，請將 `HOST` 設為 `0.0.0.0`、在主機防火牆開放端口，再使用主機的 LAN IP 開啟面板。

### Docker

專案內提供 `Dockerfile` 與 `docker-compose.yml`。使用前請先閱讀 [Docker 部署](docs/DOCKER.md)，並確認 `runtime/` 與 `Server/` 的掛載位置。

## 基本設定

常用設定保存在 `.env`：

```env
PORT=8787
HOST=0.0.0.0
WEB_ORIGINS=http://localhost:8787,http://127.0.0.1:8787
```

「設定」頁面可以修改面板端口與選用綁定 IP。網路設定儲存後，需要重新啟動 BlockPilotMC。

請勿提交 `.env`、執行資料、伺服器檔案、憑證或 API Key。公開原始碼檢查請參閱 [設定說明](docs/CONFIGURATION.md)。

## 文件

- [版本說明](RELEASE_NOTES.md)
- [安裝說明](docs/INSTALLATION.md)
- [設定說明](docs/CONFIGURATION.md)
- [Discord 整合](docs/DISCORD.md)
- [Docker](docs/DOCKER.md)
- [架構](docs/ARCHITECTURE.md)
- [疑難排解](docs/TROUBLESHOOTING.md)
- [升級說明](docs/UPGRADING.md)
- [隱私與外部連線](docs/PRIVACY.md)
- [CurseForge 官方 API 即時搜尋](docs/CURSEFORGE_INTEGRATION.md)
- [安全政策](SECURITY.md)
- [貢獻指南](CONTRIBUTING.md)
- [第三方聲明](THIRD_PARTY_NOTICES.md)

## 開發與檢查

```bash
npm install
npm run lint
npm run check:i18n
npm run check:ui
npm run check:network
npm run check:source
npm run build
```

一次執行全部檢查：

```bash
npm run verify
```

主要目錄：

```text
apps/api/       Fastify API、SQLite、程序控制、備份與檔案服務
apps/web/       React 介面與三語翻譯
scripts/        建置、檢查、診斷與維護工具
docs/           安裝、部署、安全與專案文件
runtime/        面板執行資料；Git 只保留 .keep
Server/         Minecraft 伺服器根目錄；Git 只保留 .keep
```

## 安全提醒

BlockPilotMC 可以啟動 Java 程序、修改伺服器檔案並接受管理指令。請勿直接暴露在不受信任的公網。遠端管理建議搭配 HTTPS、可信反向代理、VPN 或其他存取控制。

安全問題請依 [SECURITY.md](SECURITY.md) 私下回報。

## 參與專案

歡迎回報問題或提交範圍明確的修改。送出前請先閱讀 [CONTRIBUTING.md](CONTRIBUTING.md)。新增介面文字時，必須同步提供英文、繁體中文與簡體中文。

## CurseForge API Key 與衍生專案規範

> **重要：Fork／衍生專案不得沿用 BlockPilotMC 原作者或任何第三方的 CurseForge API Key。**

CurseForge 官方規定每位 Developer 應申請並使用核發給自己的唯一 API Key；API Key 不可轉讓，也不得分享給第三方。任何 Fork、修改版、再發行版、商業部署或其他衍生專案，在啟用 CurseForge 整合前都必須申請並更換成自己／所屬組織獲核准的 Key。

公開版 BlockPilotMC **不會把維護者的 API Key 放進原始碼、`.env`、GitHub 或 Release**。管理員輸入的 Key 會儲存在本機 SQLite，並使用 AES-256-GCM 做靜態加密保護。AES 加密不代表共享 Key 符合 CurseForge 條款；衍生專案仍必須取得自己的 Key。

若未更換自己的 Key，除了可能造成 Key 外洩與配額被多人共用，依 CurseForge 條款，超額時 API 存取可能被拒絕，違反條款時相關授權可能被終止；終止後必須停止使用 API 並刪除 Key。

請先閱讀：

- [CurseForge 3rd Party API Terms and Conditions](https://support.curseforge.com/support/solutions/articles/9000207405-curse-forge-3rd-party-api-terms-and-conditions)
- [About the CurseForge API and How to Apply for a Key](https://support.curseforge.com/support/solutions/articles/9000208346-about-the-curseforge-api-and-how-to-apply-for-a-key)
- [BlockPilotMC CurseForge API 完整規範](docs/CURSEFORGE_API_POLICY.md)
- [Fork／衍生專案必讀](docs/CURSEFORGE_DERIVATIVE_PROJECT_REQUIREMENTS.md)

## 授權與商標

BlockPilotMC 採用 [Apache License 2.0](LICENSE) 授權。專案同時提供 [NOTICE](NOTICE) 與 [第三方聲明](THIRD_PARTY_NOTICES.md)。

Minecraft 名稱與相關商標屬其權利人所有。BlockPilotMC 並非 Mojang Studios、Microsoft、CurseForge、Overwolf 或 Modrinth 的官方產品，也未獲其背書。

## CurseForge API — 官方公開版規範

原始 **BlockPilot Minecraft Panel** 已獲 CurseForge 團隊核准使用 3rd Party CurseForge API。

官方 BlockPilotMC 公開版保留原專案的 CurseForge API Key，並以 AES-256-GCM 加密保存；Key 不寫入 `.env`、前端或一般 API 回應。

**Fork、衍生專案、Mirror、Docker 衍生映像與重新發行版不得沿用原 BlockPilotMC 的 CurseForge API Key。** 衍生專案必須移除原 Key，並自行向 CurseForge 申請及使用自己的 API Key。

Apache-2.0 僅授權 BlockPilotMC 程式碼，不包含 CurseForge API Key 的再授權或沿用權。

詳見：
- `PUBLIC_RELEASE_CURSEFORGE_NOTICE.md`
- `docs/CURSEFORGE_API_POLICY.md`
- `docs/CURSEFORGE_DERIVATIVE_PROJECT_REQUIREMENTS.md`

### SQLite 損壞自動保護

若啟動時偵測到 `database disk image is malformed`，BlockPilot 不會直接刪除原資料庫，而會先把：

- `blockpilot.sqlite`
- `blockpilot.sqlite-wal`
- `blockpilot.sqlite-shm`

保存到 `runtime/recovery/database-corrupt-<時間>/`，再建立新的 SQLite 資料庫繼續啟動。確認新面板正常前請不要刪除 recovery 資料夾。

### 原始碼驗證

GitHub Actions 與本機 CI 可執行：

```bash
npm run verify
```

此指令會依序執行 TypeScript / lint 驗證與正式 build。

### Minecraft 總覽 RSS 動態刻度

總覽的「Minecraft 資源趨勢」會依目前**運行中伺服器的 JVM 最大記憶體總和**自動調整 RSS 圖表上限。例如兩台伺服器各設定 4 GB，圖表上限會以 8 GB 為基準；新增或停止伺服器時會隨狀態自動更新。若實際 RSS 超過設定上限，圖表仍會自動擴張至實際最高值。
