# 升級說明

## 通用流程

1. 在面板內停止所有 Minecraft 伺服器。
2. 關閉 BlockPilot。
3. 備份 `runtime` 與 `Server`。
4. 以新版本原始碼或更新包覆蓋程式檔案。
5. 不要刪除既有 `runtime` 與 `Server`。
6. 重新安裝或重建平台相依套件。
7. 啟動面板並檢查 `/api/health`。
8. 瀏覽器使用 `Ctrl+F5` 清除舊前端快取。

## 原始碼升級

```bash
npm ci
npm run build
npm start
```

## 跨平台搬移

Windows 與 Linux 的原生 npm 套件不可共用：

```bash
rm -rf node_modules
npm ci
```

## JWT 與登入

保留 `runtime/security` 可維持既有 JWT 金鑰。若移除該目錄，既有登入權杖會失效，但帳號、世界存檔與伺服器設定不會消失。
