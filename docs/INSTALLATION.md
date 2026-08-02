# 安裝與部署

## 系統需求

- Node.js 22–26
- npm 10 以上
- Java 17 或 21；實際版本依 Minecraft 與核心需求而定
- Windows 10/11、Windows Server，或常見 x86_64 Linux 發行版

SQLite 已內建，不需要另外安裝資料庫。含原生模組的 `node_modules` 不能直接跨 Windows 與 Linux 共用；更換平台後請刪除 `node_modules` 並重新安裝相依套件。

## Windows

根目錄提供三個啟動檔：

```text
Start-BlockPilot-TW.bat   中文（繁體）
Start-BlockPilot-ZH.bat   中文（簡體）
Start-BlockPilot-EN.bat   English
Start-BlockPilot.bat      啟動時選擇語言
```

三個語言啟動檔都會檢查 npm。若電腦尚未安裝 npm，且系統可以使用 `winget`，啟動檔會安裝 Node.js LTS；接著在需要時執行 `npm install`、建置 API 與 Web，最後開啟 BlockPilotMC 控制台。

手動啟動：

```powershell
npm install
npm run setup-env
npm run build
npm start
```

### Windows 發行包

GitHub 原始碼不包含 `node.exe`、啟動 EXE、`node_modules` 或已建置的 `dist`。完整 Windows 發行包應在乾淨的 Windows 建置環境中產生：

```powershell
npm install
npm run verify
npm run package:windows
```

輸出位於 `release/`。發行包不得包含開發用 `.env`、SQLite、JWT 金鑰、世界存檔、背景圖片或備份。ZIP 與主要執行檔建議一併提供 SHA-256。

## Linux

Linux 必須使用 Linux 版 Node.js 與原生相依套件，不能執行 Windows 的 `node.exe` 或啟動 EXE。

### Ubuntu / Debian

```bash
sudo apt update
sudo apt install -y nodejs npm build-essential python3 openjdk-21-jre-headless
npm ci
npm run setup-env
chmod +x start-linux.sh
./start-linux.sh
```

### Fedora

```bash
sudo dnf install -y nodejs npm gcc-c++ make python3 java-21-openjdk-headless
npm ci
npm run setup-env
chmod +x start-linux.sh
./start-linux.sh
```

`start-linux.sh` 會檢查 Node.js 版本、平台相依套件及必要目錄。若偵測到從其他平台複製來的 `node_modules`，會重新安裝。

### systemd

```bash
chmod +x scripts/install-systemd.sh
sudo ./scripts/install-systemd.sh
sudo systemctl status blockpilot
```

預設安裝位置為 `/opt/blockpilot`，服務帳號為 `blockpilot`。升級時會保留既有 `.env`、`runtime` 與 `Server`。

常用命令：

```bash
sudo systemctl restart blockpilot
sudo systemctl stop blockpilot
sudo journalctl -u blockpilot -f
```

服務預設只允許寫入安裝目錄內的 `runtime` 與 `Server`。若要使用其他 Minecraft 儲存路徑，需同步調整 systemd 的 `ReadWritePaths`。

## Docker

Docker 使用方式請參閱 [DOCKER.md](DOCKER.md)。

## 首次登入

`npm run setup-env` 會建立 `.env`，並在終端機顯示一次隨機管理員密碼。請登入後立即修改並妥善保存。

忘記密碼時可執行：

```bash
npm run reset-admin -- admin 新密碼
```

新密碼至少 12 個字元。重設後，既有登入工作階段會被撤銷。

## 區域網路連線

預設本機網址：

```text
http://127.0.0.1:8787
```

同網段裝置需要連入時，請使用 `HOST=0.0.0.0`，並只在可信任的內部網路放行面板連接埠。

Windows PowerShell 範例：

```powershell
New-NetFirewallRule -DisplayName "BlockPilot TCP 8787" -Direction Inbound -Protocol TCP -LocalPort 8787 -Action Allow -Profile Private
```

Ubuntu UFW 範例：

```bash
sudo ufw allow from 192.168.1.0/24 to any port 8787 proto tcp
```

不要把管理面板直接暴露在未受保護的公網。遠端管理建議搭配 HTTPS、可信反向代理、VPN 或其他存取控制層。
