# 設定說明

BlockPilot 從專案根目錄的 `.env` 讀取啟動設定。JWT 金鑰不保存於 `.env`。若正式啟動時找不到 `.env`，`app.js` 會建立權限受限的設定檔與隨機初始管理員密碼。

## `.env` 支援項目

```env
# 面板連接埠，範圍 1–65535。
PORT=8787

# 0.0.0.0 允許本機與區域網路；127.0.0.1 僅允許本機。
HOST=0.0.0.0

# 僅在第一次建立管理員帳號時使用。
ADMIN_USERNAME=admin
ADMIN_PASSWORD=replace-with-a-long-random-password

# 前端與 API 分開部署時使用；多個來源以逗號分隔。
WEB_ORIGINS=http://localhost:8787,http://127.0.0.1:8787
```

## 介面「設定」頁面

管理員可在介面中調整：

- 深色或淺色顏色模式。
- 介面背景圖與背景顯示強度。
- 登入頁標題與說明文字。
- 面板連接端口 `PORT`。
- 面板綁定 IP。

登入頁文字、背景顯示強度與背景圖片會在按下「儲存外觀設定」後一起保存。選擇圖片時只會先顯示本機預覽；尚未儲存前可取消變更。背景圖片保存於 `runtime/branding/`。

PORT 與綁定 IP 會寫入 `.env`，必須重新啟動 BlockPilot 才會生效。綁定 IP 適用於主機有多張網路卡的情況；只有一張網路卡時建議保持留白，讓面板使用 `0.0.0.0` 監聽所有可用介面。

## 官方 GitHub／Discord 連結

「關於」頁面的官方連結不屬於主機管理員設定，請由 BlockPilot 維護者直接修改：

```text
apps/web/src/project-links.ts
```

修改後必須重新建置前端。Discord 尚未建立時可保留空字串，介面會顯示停用按鈕。

## 管理員密碼

- `ADMIN_PASSWORD` 只在資料庫尚無該管理員時使用。
- 帳號建立後，以 SQLite 中的 bcrypt 雜湊為準。
- 修改 `.env` 不會覆蓋既有管理員密碼。
- 忘記密碼請使用 `npm run reset-admin`。

## Origin 驗證

BlockPilot 會接受：

- `WEB_ORIGINS` 明確列出的來源。
- `localhost`、`127.0.0.1`。
- 本機主機名稱。
- 主機目前實際使用的 LAN IP。

不建議使用萬用來源，因為管理 API 與 WebSocket 具有高權限。

## 執行資料

- `runtime/blockpilot.sqlite`：帳號、伺服器、備份、介面設定與稽核資料。
- `runtime/security/`：JWT 安全儲存。
- `runtime/branding/`：管理員上傳的介面背景圖。
- `runtime/backups/`：備份檔案。
- `runtime/console-history/`：主控台工作階段紀錄。
- `Server/`：Minecraft 伺服器資料。

這些內容不得提交到 GitHub。
