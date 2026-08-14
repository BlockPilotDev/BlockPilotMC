/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * CurseForge official Core API constants and enum codes.
 * Source of truth: https://docs.curseforge.com/rest-api/
 * Reviewed: 2026-08-09.
 */

export const CURSEFORGE_API_ORIGIN = 'https://api.curseforge.com';
export const CURSEFORGE_API_V1 = `${CURSEFORGE_API_ORIGIN}/v1`;
export const CURSEFORGE_API_V2 = `${CURSEFORGE_API_ORIGIN}/v2`;

export const CURSEFORGE_MINECRAFT_GAME_ID = 432;
// Minecraft class IDs used by the public CurseForge catalog. The connectivity
// test also queries /v1/categories?gameId=432&classesOnly=true so deployments
// can verify these values against the API response.
export const CURSEFORGE_MOD_CLASS_ID = 6;
export const CURSEFORGE_MODPACK_CLASS_ID = 4471;

export const CurseForgeModLoaderType = {
  Any: 0,
  Forge: 1,
  Cauldron: 2,
  LiteLoader: 3,
  Fabric: 4,
  Quilt: 5,
  NeoForge: 6,
} as const;

export const CurseForgeModLoaderInstallMethod = {
  ForgeInstaller: 1,
  ForgeJarInstall: 2,
  ForgeInstallerV2: 3,
  FabricInstaller: 4,
  QuiltInstaller: 5,
  NeoForgeInstaller: 6,
} as const;

export const CurseForgeSortOrder = {
  Asc: 'asc',
  Desc: 'desc',
} as const;

export const CurseForgeModsSearchSortField = {
  Featured: 1,
  Popularity: 2,
  LastUpdated: 3,
  Name: 4,
  Author: 5,
  TotalDownloads: 6,
  Category: 7,
  GameVersion: 8,
  EarlyAccess: 9,
  FeaturedReleased: 10,
  ReleasedDate: 11,
  Rating: 12,
} as const;

export const CurseForgeModStatus = {
  New: 1,
  ChangesRequired: 2,
  UnderSoftReview: 3,
  Approved: 4,
  Rejected: 5,
  ChangesMade: 6,
  Inactive: 7,
  Abandoned: 8,
  Deleted: 9,
  UnderReview: 10,
} as const;

export const CurseForgeFileRelationType = {
  EmbeddedLibrary: 1,
  OptionalDependency: 2,
  RequiredDependency: 3,
  Tool: 4,
  Incompatible: 5,
  Include: 6,
} as const;

export const CurseForgeFileReleaseType = {
  Release: 1,
  Beta: 2,
  Alpha: 3,
} as const;

export const CurseForgeFileStatus = {
  Processing: 1,
  ChangesRequired: 2,
  UnderReview: 3,
  Approved: 4,
  Rejected: 5,
  MalwareDetected: 6,
  Deleted: 7,
  Archived: 8,
  Testing: 9,
  Released: 10,
  ReadyForReview: 11,
  Deprecated: 12,
  Baking: 13,
  AwaitingPublishing: 14,
  FailedPublishing: 15,
  Cooking: 16,
  Cooked: 17,
  UnderManualReview: 18,
  ScanningForMalware: 19,
  ProcessingFile: 20,
  PendingRelease: 21,
  ReadyForCooking: 22,
  PostProcessing: 23,
} as const;

export const CurseForgeHashAlgo = {
  Sha1: 1,
  Md5: 2,
} as const;

export const CurseForgeCoreApiStatus = {
  Private: 1,
  Public: 2,
} as const;

export const CurseForgeCoreStatus = {
  Draft: 1,
  Test: 2,
  PendingReview: 3,
  Rejected: 4,
  Approved: 5,
  Live: 6,
} as const;

export const CurseForgeGameVersionStatus = {
  Approved: 1,
  Deleted: 2,
  New: 3,
} as const;

export const CurseForgeGameVersionTypeStatus = {
  Normal: 1,
  Deleted: 2,
} as const;

export const CURSEFORGE_ENDPOINTS = {
  games: '/v1/games',
  game: '/v1/games/{gameId}',
  gameVersions: '/v1/games/{gameId}/versions',
  gameVersionTypes: '/v1/games/{gameId}/version-types',
  gameVersionsV2: '/v2/games/{gameId}/versions',
  categories: '/v1/categories',
  searchMods: '/v1/mods/search',
  mod: '/v1/mods/{modId}',
  modsByIds: '/v1/mods',
  featuredMods: '/v1/mods/featured',
  modDescription: '/v1/mods/{modId}/description',
  modFile: '/v1/mods/{modId}/files/{fileId}',
  modFiles: '/v1/mods/{modId}/files',
  filesByIds: '/v1/mods/files',
  fileChangelog: '/v1/mods/{modId}/files/{fileId}/changelog',
  fileDownloadUrl: '/v1/mods/{modId}/files/{fileId}/download-url',
  fingerprintsByGame: '/v1/fingerprints/{gameId}',
  fingerprints: '/v1/fingerprints',
  fuzzyFingerprintsByGame: '/v1/fingerprints/fuzzy/{gameId}',
  fuzzyFingerprints: '/v1/fingerprints/fuzzy',
  minecraftVersions: '/v1/minecraft/version',
  minecraftVersion: '/v1/minecraft/version/{gameVersionString}',
  minecraftModLoaders: '/v1/minecraft/modloader',
  minecraftModLoader: '/v1/minecraft/modloader/{modLoaderName}',
} as const;

export function curseForgeRelationName(value: number): string {
  switch (value) {
    case CurseForgeFileRelationType.EmbeddedLibrary: return 'EmbeddedLibrary';
    case CurseForgeFileRelationType.OptionalDependency: return 'OptionalDependency';
    case CurseForgeFileRelationType.RequiredDependency: return 'RequiredDependency';
    case CurseForgeFileRelationType.Tool: return 'Tool';
    case CurseForgeFileRelationType.Incompatible: return 'Incompatible';
    case CurseForgeFileRelationType.Include: return 'Include';
    default: return `Unknown(${value})`;
  }
}
