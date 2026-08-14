# BlockPilotMC 衍生專案 CurseForge API 要求

本文件適用於任何 Fork、修改版、Mirror、Docker 衍生映像、重新發行版或其他以 BlockPilotMC 為基礎的獨立專案。

## 必須執行

衍生專案在發布前必須：

1. 移除 BlockPilotMC 官方版本內建的 CurseForge API Key。
2. 不得複製、解密、轉傳或公開原專案 Key。
3. 自行向 CurseForge 申請自己的 3rd Party API Key。
4. 將自己的 Key 配置到衍生專案。
5. 遵守 CurseForge 當下有效的 API Terms、REST API 文件、配額與內容散布規則。

可使用：

```bash
npm run curseforge:remove-official-key
```

移除官方 Key。

## Apache-2.0 不包含 API Key

BlockPilotMC 原始碼仍依 Apache-2.0 授權；CurseForge API Key 是第三方服務憑證，不屬於 Apache-2.0 授權內容。

## 官方文件

- https://support.curseforge.com/support/solutions/articles/9000207405-curse-forge-3rd-party-api-terms-and-conditions
- https://support.curseforge.com/support/solutions/articles/9000208346-about-the-curseforge-api-and-how-to-apply-for-a-key
