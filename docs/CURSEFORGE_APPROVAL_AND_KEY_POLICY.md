# BlockPilotMC：CurseForge API 核准與 API Key 使用規範

> 本文件為 BlockPilotMC 專案內部／散布規範摘要；若與 CurseForge / Overwolf 最新官方條款衝突，以官方最新條款為準。

## 1. BlockPilot Minecraft Panel 的 API 核准

CurseForge 團隊已通知原開發者，**BlockPilot Minecraft Panel 的 3rd Party CurseForge API 申請已獲核准**。

此核准代表原 BlockPilot Minecraft Panel 專案可依 CurseForge API 文件與條款使用第三方 API。
此核准**不等於 CurseForge 或 Overwolf 對 BlockPilotMC 的產品背書、官方合作夥伴身分或商標授權**。

## 2. 原專案 API Key

BlockPilotMC 官方公開版本可在原開發者／獲授權部署中使用該專案取得的 CurseForge API Key。

BlockPilotMC 對該 Key 的處理規則：

- 不寫入 `.env`。
- 不寫入公開原始碼。
- 不寫入 README、Log 或一般 API 回應。
- 儲存於本機 `runtime/blockpilot.sqlite`。
- 使用 AES-256-GCM 做靜態加密保護。
- 前端只顯示「已設定」與遮罩提示，不取得原始 Key。
- 官方公開版本可散布；Fork／衍生專案不得沿用原專案 API Key。

AES-256-GCM 只是在部署主機上的靜態秘密保護方式，**不會改變 CurseForge API Key 不可轉讓／不得向第三方揭露的條款性質**。

## 3. Fork／衍生專案

所有 Fork、衍生專案、修改版、重新發行版、Mirror、Docker Image、商業部署套件或由其他 Developer／組織獨立維護的版本：

1. 不得沿用、提取、解密、複製或重新散布 BlockPilotMC 維護者的 CurseForge API Key。
2. 在啟用 CurseForge API 前，應由該 Developer／組織自行向 CurseForge 申請自己的 API Key。
3. 必須把原專案 Key 從 Runtime、SQLite、映像檔、Release Artifact 與設定檔移除。
4. 必須遵循 CurseForge 最新 API 文件、配額、內容散布設定及 3rd Party API Terms。
5. Apache-2.0 僅授權 BlockPilotMC 程式碼；不授予 CurseForge API Key、CurseForge API/SDK 或 CurseForge 商標的再授權。

## 4. 為何衍生專案必須更換 Key

CurseForge 現行 3rd Party API Terms 說明，每位 Developer 會取得唯一 API Key，Key 不可轉讓且不得向第三方揭露（條款明文例外除外）。

若多個無關部署共用同一把 Key，可能造成：

- Key 洩漏。
- API 配額被不同部署共同消耗。
- API 請求被拒絕或限流。
- 發生符合條款的違約情形時，相關授權可能被終止。
- 終止後必須停止使用 API / SDK 並刪除 API Key。

因此 BlockPilotMC README 將「衍生專案申請自己的 Key」列為 CurseForge 整合的必要規範。

## 5. 公開 Release 規則

公開 GitHub / Release / Docker / Source Archive 應符合：

- 官方 BlockPilotMC Release 可包含原專案的加密 CurseForge API Key；衍生專案不得沿用。
- 衍生專案不得直接沿用官方 Release 中包含原 Key 的 SQLite。
- `.env` / `.env.example` 不含 CurseForge API Key。
- 官方版本可使用內建 Key；衍生專案必須自行申請並配置自己的 Key。
- README 保留本規範與官方條款連結。

## 6. 官方參考

- CurseForge 3rd Party API Terms and Conditions:
  https://support.curseforge.com/support/solutions/articles/9000207405-curse-forge-3rd-party-api-terms-and-conditions
- About the CurseForge API and How to Apply for a Key:
  https://support.curseforge.com/support/solutions/articles/9000208346-about-the-curseforge-api-and-how-to-apply-for-a-key
- CurseForge REST API:
  https://docs.curseforge.com/rest-api/

最後確認日期：2026-08-14
