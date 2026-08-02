# CurseForge 整合原則

## 目前狀態

BlockPilot 目前支援 Server Pack ZIP、Modrinth `.mrpack` 及公開網址的最佳努力解析。正式 CurseForge API 功能應在取得核准及 API Key 後再啟用。

## 使用範圍

核准後的整合預計只供面板管理員：

- 搜尋 Minecraft 模組包。
- 讀取專案、作者、版本與相容核心資訊。
- 選擇作者允許第三方散布的 Server Pack。
- 使用核准的 API 與下載端點安裝內容。

## 作者與平台權益

BlockPilot 必須：

- 顯示專案名稱、作者、摘要與原始 CurseForge 專案連結。
- 尊重 API 回傳的第三方散布權限。
- 不繞過停用下載、不抓取受限制檔案、不鏡像或重新託管內容。
- 控制搜尋、分頁、版本與檔案中繼資料的快取時間。
- 避免背景大量預抓或完整目錄爬取。

## API Key 保存

CurseForge API Key 不得出現在：

- `apps/web` 或任何瀏覽器端程式。
- GitHub 原始碼、Issue、Pull Request、Actions 日誌或範例設定。
- 完整下載 ZIP 的預設 `.env`。
- `localStorage`、`sessionStorage` 或可由使用者直接讀取的前端設定。

自架式版本應依 CurseForge 核准方式採用後端服務、每部署獨立金鑰或其他允許的模式。未取得明確核准前，不應把共用金鑰嵌入公開發行包。

## 回報內容

Issue 或日誌中只可提供遮罩後的識別資訊，例如：

```text
CURSEFORGE_API_KEY=****last4
```

不得提供完整金鑰、Authorization Header 或包含憑證的請求擷取檔。
