# BlockPilotMC Backup


## Windows 運行中世界備份與 EBUSY

運行中的模組伺服器可能持有額外鎖定檔。BlockPilotMC 會先執行 `save-off`
與 `save-all flush`，再把世界資料複製到 BlockPilot 自己的暫存快照，
最後從快照建立 tar.gz。

`session.lock`、名稱為 `LOCK` 的資料庫鎖定標記，以及 `*.lock` / `*.lck`
會被視為執行階段鎖定標記並略過。

若真正的資料檔在多次重試後仍回傳 `EBUSY` / `EPERM` / `EACCES`，
BlockPilot 不會默默略過，以免建立不完整備份；失敗原因會直接顯示
被鎖定的相對路徑。


## r34：Windows VSS 運行中世界備份

某些 Minecraft / NeoForge 模組伺服器即使完成 `save-all flush`，
Java 仍會持續持有 `region`、`entities`、`poi` 內的 `.mca` 檔案。
r34 會先建立 Windows VSS Shadow Copy，再立刻 `save-on`，最後從
Shadow Copy 建立 tar.gz，因此壓縮階段不再直接讀取 Java 正在持有的 `.mca`。

VSS 若無法建立，仍保留 r33 的一般檔案快照作為備援。若兩者都失敗，
錯誤訊息會同時顯示 VSS 與備援原因。


## 測試：save-off + direct ZIP

依 Windows / ATM11 實測，暫時不使用 VSS。運行中世界備份流程改為：

1. `save-off`
2. 等待 `Automatic saving is now disabled`
3. `save-all flush`
4. 等待 `Saved the game` / `All dimensions are saved`
5. 直接把世界資料夾壓縮為 ZIP
6. ZIP 內只排除 `session.lock`
7. ZIP 成功或失敗後都以 `finally` 執行 `save-on`

Windows ZIP 由 .NET `ZipArchive` 建立，讀取來源檔案時使用
`FileShare.ReadWrite | FileShare.Delete`。本版是驗證流程的測試版，
r34 的 VSS 實驗不再是主要備份路徑。

## 自訂備份儲存路徑

v1.0.5 可在 **設定 → 備份儲存位置** 指定所有新備份的主機端儲存資料夾。

- Windows 可使用例如 `D:\BlockPilotBackups`、`E:\Minecraft-Backup`。
- Linux 可使用例如 `/mnt/blockpilot-backups`、`/srv/minecraft-backups`。
- 必須輸入主機上的完整絕對路徑。
- 儲存設定時 BlockPilot 會自動建立不存在的資料夾，並實際建立暫存檔測試寫入權限。
- 路徑不能直接指定磁碟／檔案系統根目錄，也不能位於任何已管理的 Minecraft 伺服器資料夾內。
- 修改後立即生效，不需要重新啟動 BlockPilot。
- **只有新建立的備份使用新路徑。既有備份仍保留原本位置，下載、還原與刪除功能不受影響。**
- 完整備份、世界備份、排程世界備份及還原前安全快照都使用同一個全域備份儲存根目錄；每台 Minecraft 伺服器仍會自動建立自己的 ID 子資料夾。

若要恢復 BlockPilot 預設位置，可在設定頁按下 **使用預設路徑** 後儲存。
