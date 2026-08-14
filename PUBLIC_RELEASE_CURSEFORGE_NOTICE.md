# BlockPilotMC 官方公開版 — CurseForge API 使用聲明

原始 **BlockPilot Minecraft Panel** 專案已獲 CurseForge 團隊核准使用 **3rd Party CurseForge API**。

本官方公開版本保留 BlockPilotMC 原專案所使用的 CurseForge API Key，並以
**AES-256-GCM** 加密後保存於 BlockPilotMC 本機 SQLite 執行資料中。
API Key 不寫入 `.env`、README、前端、一般 API 回應或 Log。

## 原專案與衍生專案的界線

BlockPilotMC 程式碼採 Apache-2.0 授權；**CurseForge API Key 不屬於 Apache-2.0 授權內容**。

下列版本一律視為衍生專案／再發行版本：

- Fork
- 修改版
- Mirror
- 重新打包 Release
- Docker / Container 衍生映像
- 由其他 Developer、組織或公司獨立維護的版本
- 以 BlockPilotMC 為基礎重新命名、再散布或商業整合的版本

以上版本 **不得沿用、提取、解密、複製、轉傳或重新散布 BlockPilotMC 原專案的 CurseForge API Key**。

衍生專案在啟用 CurseForge API 前必須：

1. 移除原 BlockPilotMC 內建的 CurseForge API Key。
2. 自行向 CurseForge 申請自己的 3rd Party API Key。
3. 使用自己獲核准的 Key。
4. 閱讀並遵守 CurseForge 當下有效的 3rd Party API Terms、REST API 文件、配額與第三方散布規則。
5. 不得宣稱 BlockPilotMC 的 API 核准自動延伸至該衍生專案。

專案提供：

```bash
npm run curseforge:remove-official-key
```

供 Fork／衍生專案在發布前移除官方 BlockPilotMC 所附帶的 Key。

## 重要限制

本專案透過 README、文件、程式內警告及衍生專案移除工具來明確禁止衍生專案沿用原 API Key。
**因為公開版本必須能實際使用該 Key，技術上無法保證第三方永遠無法從可執行程式中擷取憑證。**
因此衍生專案不得把「能技術取得」解讀為「取得授權」。

CurseForge 官方條款與本專案規範如有衝突，以 CurseForge 最新官方條款為準。

官方參考：
- CurseForge 3rd Party API Terms and Conditions  
  https://support.curseforge.com/support/solutions/articles/9000207405-curse-forge-3rd-party-api-terms-and-conditions
- About the CurseForge API and How to Apply for a Key  
  https://support.curseforge.com/support/solutions/articles/9000208346-about-the-curseforge-api-and-how-to-apply-for-a-key
- CurseForge REST API  
  https://docs.curseforge.com/rest-api/

最後整理日期：2026-08-14
