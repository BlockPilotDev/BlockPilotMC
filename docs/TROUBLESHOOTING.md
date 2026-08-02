# 疑難排解

## 手機無法連線

1. 確認 `.env` 使用 `HOST=0.0.0.0`。
2. 手機網址必須使用主機 LAN IP，不能使用 `localhost` 或 `0.0.0.0`。
3. 確認手機與主機位於同一網段，且不是訪客 Wi-Fi。
4. 開放作業系統防火牆的面板 TCP 連接埠。
5. 檢查 AP Isolation、Client Isolation 或 VLAN 規則。

Windows：

```powershell
Get-NetTCPConnection -LocalPort 8787
```

Linux：

```bash
ss -lntp | grep ':8787'
```

應看到 `0.0.0.0:8787` 或 `[::]:8787`，而不是只監聽 `127.0.0.1`。

## Linux 原生模組錯誤

從 Windows 複製專案到 Linux 後：

```bash
rm -rf node_modules
npm ci
```

## 前端沒有更新

```bash
BLOCKPILOT_REBUILD_WEB=1 npm start
```

Windows CMD：

```bat
set BLOCKPILOT_REBUILD_WEB=1
node app.js
```

## Java 無法啟動

```bash
java -version
```

Windows 可執行：

```powershell
powershell -ExecutionPolicy Bypass -File scripts/diagnose-java.ps1
```

## 忘記管理員密碼

```bash
npm run reset-admin -- admin 新密碼
```

## API 健康檢查

```text
http://127.0.0.1:8787/api/health
```
