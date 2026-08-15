# BlockPilotMC v1.0.5

正式版：2026-08-14

## 主要內容

- Windows 啟動成功並開啟管理頁後，WEB 啟動控制台會自動關閉，只保留 BlockPilotMC API 控制台。

- 修正升級時可能誤載入舊版 `web/` 前端資源；原始碼安裝現在會優先使用最新 `apps/web/dist` 建置結果。

- 總覽「Minecraft 資源趨勢」的 Java RSS 圖表會依運行中伺服器的 JVM 最大記憶體總和自動調整刻度。

- 修正 GitHub Actions `npm run verify` CI 驗證入口，正式版可直接執行 lint 與 build。

- Windows / Linux 自架式 Minecraft Java 伺服器管理控制板。
- Paper、Purpur、Vanilla、Fabric、Folia、Forge、NeoForge、Velocity 與自訂伺服器建立／匯入。
- 即時主控台、檔案編輯、`server.properties` 圖形化管理、模組與插件管理。
- Modrinth 與 CurseForge 整合。
- 手動、排程及執行中世界 ZIP 備份。
- 可自訂備份儲存路徑，並保留既有備份的原始實體位置。
- Java PID、Minecraft CPU / RSS、JVM 上限與歷史資源趨勢。
- Discord Webhook 通知、Discord Bot 雙向聊天、頻道主題、TPS / MSPT 與權限式遠端指令。
- 帳號、登入期限、稽核紀錄與介面外觀設定。
- Windows SQLite 損壞偵測與自動 recovery 保存機制。
- CurseForge API 憑證使用 AES-256-GCM 保護；Fork／衍生專案必須依專案規範使用自己的 CurseForge API Key。

## 平台

- Windows 10 / 11 x64
- Linux
- Node.js 22–26
- npm 10+

## 授權

BlockPilotMC 程式碼採 Apache License 2.0。

Copyright 2026 BlockPilotMC

第三方服務、API、內容與商標仍適用其各自授權與使用條款。
