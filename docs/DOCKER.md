# Docker 部署

## 建立設定

在專案根目錄建立 `.env`，至少設定管理員密碼：

```env
ADMIN_USERNAME=admin
ADMIN_PASSWORD=replace-with-a-long-random-password
WEB_ORIGINS=http://localhost:8787,http://127.0.0.1:8787
```

## 啟動

```bash
docker compose up -d --build
```

## 資料持久化

Compose 會掛載：

- `./runtime:/app/runtime`
- `./Server:/app/Server`

預設映射面板 `8787` 與 Minecraft `25565`。每增加一個對外 Minecraft 連接埠，都需要在 `docker-compose.yml` 增加對應映射。

## 日誌

```bash
docker compose logs -f blockpilot
```

## 注意事項

容器中的 Minecraft 程序與面板共用同一個容器。需要更嚴格隔離、多節點或多主機部署時，應使用專用節點服務，而不是把容器管理權限直接交給面板。
