# CurseForge 官方 Core API 參考（BlockPilotMC）

> 最後核對：2026-08-09  
> 官方文件：`https://docs.curseforge.com/rest-api/`

BlockPilotMC 的 CurseForge 整合只使用官方 Core API：

- API Origin：`https://api.curseforge.com`
- 驗證 Header：`x-api-key: <API_KEY>`
- JSON：`Accept: application/json`
- Search / Files 分頁 `pageSize` 預設與上限為 50。
- Search Mods 的 `index + pageSize` 不可超過 10,000。

## 官方 Endpoint

### Games

| Method | Path | 用途 |
|---|---|---|
| GET | `/v1/games` | 取得 API Key 可存取的遊戲 |
| GET | `/v1/games/{gameId}` | 取得單一遊戲 |
| GET | `/v1/games/{gameId}/versions` | 取得遊戲版本 |
| GET | `/v1/games/{gameId}/version-types` | 取得遊戲版本類型 |
| GET | `/v2/games/{gameId}/versions` | V2 遊戲版本 |

Minecraft `gameId`：`432`。

### Categories / Classes

| Method | Path | 主要參數 |
|---|---|---|
| GET | `/v1/categories` | `gameId`、`classId?`、`classesOnly?` |

BlockPilot 目前使用：

- Minecraft Mods：`classId=6`
- Minecraft Modpacks：`classId=4471`

`Test-CurseForge-API.bat` 會再以 `classesOnly=true` 從官方 API 驗證目前 class ID。

### Mods / Modpacks

| Method | Path | 用途 |
|---|---|---|
| GET | `/v1/mods/search` | 搜尋 Mods / Modpacks |
| GET | `/v1/mods/{modId}` | 取得單一 Project |
| POST | `/v1/mods` | 依多個 `modIds` 批次取得 Projects |
| POST | `/v1/mods/featured` | Featured / Popular / Recently updated |
| GET | `/v1/mods/{modId}/description` | 取得完整 HTML Description |

Search Mods 可使用：

- `gameId`
- `classId`
- `categoryId`
- `categoryIds`
- `gameVersion`
- `gameVersions`
- `searchFilter`
- `sortField`
- `sortOrder=asc|desc`
- `modLoaderType`
- `modLoaderTypes`
- `gameVersionTypeId`
- `authorId`
- `primaryAuthorId`
- `slug`
- `index`
- `pageSize`

官方文件註明 Search Mods 的單一 `modLoaderType` 應與 `gameVersion` 搭配，因此 BlockPilot 只在知道目前 Minecraft 版本時才送出此欄位。

### Files

| Method | Path | 用途 |
|---|---|---|
| GET | `/v1/mods/{modId}/files/{fileId}` | 取得單一 File |
| GET | `/v1/mods/{modId}/files` | 取得 Project Files |
| POST | `/v1/mods/files` | 依多個 `fileIds` 批次取得 Files |
| GET | `/v1/mods/{modId}/files/{fileId}/changelog` | 取得 Changelog |
| GET | `/v1/mods/{modId}/files/{fileId}/download-url` | 取得允許第三方使用的下載 URL |

Get Mod Files 支援：`gameVersion`、`modLoaderType`、`gameVersionTypeId`、`index`、`pageSize`。

BlockPilot 下載時會：

1. 檢查 Project `allowModDistribution`。
2. 選擇與目前 Minecraft / Loader 相容的 File。
3. 取得官方 `download-url`。
4. 以 File `hashes` 的 SHA-1 優先、MD5 次之驗證下載內容。
5. Required Dependency 依 `File.dependencies` 處理。

### Fingerprints

| Method | Path |
|---|---|
| POST | `/v1/fingerprints/{gameId}` |
| POST | `/v1/fingerprints` |
| POST | `/v1/fingerprints/fuzzy/{gameId}` |
| POST | `/v1/fingerprints/fuzzy` |


### Minecraft

| Method | Path | 用途 |
|---|---|---|
| GET | `/v1/minecraft/version` | Minecraft Versions |
| GET | `/v1/minecraft/version/{gameVersionString}` | 指定 Minecraft Version |
| GET | `/v1/minecraft/modloader` | Minecraft Mod Loaders |
| GET | `/v1/minecraft/modloader/{modLoaderName}` | 指定 Loader |

## 官方 Enum / Code

### ModLoaderType

| Code | Name |
|---:|---|
| 0 | Any |
| 1 | Forge |
| 2 | Cauldron |
| 3 | LiteLoader |
| 4 | Fabric |
| 5 | Quilt |
| 6 | NeoForge |

### ModLoaderInstallMethod

| Code | Name |
|---:|---|
| 1 | ForgeInstaller |
| 2 | ForgeJarInstall |
| 3 | ForgeInstaller_v2 |
| 4 | FabricInstaller |
| 5 | QuiltInstaller |
| 6 | NeoForgeInstaller |

### SortOrder

| Value | Name |
|---|---|
| `asc` | Ascending |
| `desc` | Descending |

### ModsSearchSortField

| Code | Name |
|---:|---|
| 1 | Featured |
| 2 | Popularity |
| 3 | LastUpdated |
| 4 | Name |
| 5 | Author |
| 6 | TotalDownloads |
| 7 | Category |
| 8 | GameVersion |
| 9 | EarlyAccess |
| 10 | FeaturedReleased |
| 11 | ReleasedDate |
| 12 | Rating |

### ModStatus

| Code | Name |
|---:|---|
| 1 | New |
| 2 | ChangesRequired |
| 3 | UnderSoftReview |
| 4 | Approved |
| 5 | Rejected |
| 6 | ChangesMade |
| 7 | Inactive |
| 8 | Abandoned |
| 9 | Deleted |
| 10 | UnderReview |

### FileRelationType

| Code | Name | BlockPilot 用途 |
|---:|---|---|
| 1 | EmbeddedLibrary | 顯示關聯 |
| 2 | OptionalDependency | 顯示選用相依 |
| 3 | RequiredDependency | 自動處理必要相依 |
| 4 | Tool | 顯示關聯 |
| 5 | Incompatible | 相容性／衝突提示 |
| 6 | Include | 顯示關聯 |

### FileReleaseType

| Code | Name |
|---:|---|
| 1 | Release |
| 2 | Beta |
| 3 | Alpha |

### FileStatus

| Code | Name |
|---:|---|
| 1 | Processing |
| 2 | ChangesRequired |
| 3 | UnderReview |
| 4 | Approved |
| 5 | Rejected |
| 6 | MalwareDetected |
| 7 | Deleted |
| 8 | Archived |
| 9 | Testing |
| 10 | Released |
| 11 | ReadyForReview |
| 12 | Deprecated |
| 13 | Baking |
| 14 | AwaitingPublishing |
| 15 | FailedPublishing |
| 16 | Cooking |
| 17 | Cooked |
| 18 | UnderManualReview |
| 19 | ScanningForMalware |
| 20 | ProcessingFile |
| 21 | PendingRelease |
| 22 | ReadyForCooking |
| 23 | PostProcessing |

### HashAlgo

| Code | Name |
|---:|---|
| 1 | Sha1 |
| 2 | Md5 |

### CoreApiStatus

| Code | Name |
|---:|---|
| 1 | Private |
| 2 | Public |

### CoreStatus

| Code | Name |
|---:|---|
| 1 | Draft |
| 2 | Test |
| 3 | PendingReview |
| 4 | Rejected |
| 5 | Approved |
| 6 | Live |

### GameVersionStatus

| Code | Name |
|---:|---|
| 1 | Approved |
| 2 | Deleted |
| 3 | New |

### GameVersionTypeStatus

| Code | Name |
|---:|---|
| 1 | Normal |
| 2 | Deleted |

## BlockPilot 原始碼對應

- `apps/api/src/curseforge-api-reference.ts`
  - 官方 Base URL
  - Endpoint path 清單
  - Enum / Code 常數
- `apps/api/src/curseforge-service.ts`
  - `x-api-key` 驗證
  - 搜尋 / Project / Description / Files / Download URL
  - Categories / Games / Minecraft Versions / ModLoaders
  - Dependency metadata 與分析
- `apps/api/src/addon-service.ts`
  - Mods 搜尋、相容版本、安裝、Required Dependency
- `apps/api/src/modpack-service.ts`
  - Modpacks 搜尋、版本、Server Pack
- `apps/api/src/archive-import-service.ts`
  - CurseForge 網頁 URL 只解析 slug/fileId，後續改由官方 API 取得 Project/File/Download URL；不爬 CurseForge 網頁。
