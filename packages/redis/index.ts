export * from "./cacheable";
export * from "./redis";
export { redis as default } from "./redis";

// Re-export from new Effect-based storage module
// createDrizzleCache is backward-compatible with the old API
export { createDrizzleCache } from "./storage/index.js";
export type {
	CacheDriver,
	LegacyCacheConfig,
	LegacyDrizzleCache,
} from "./storage/index.js";

// Export Effect-based APIs for new code
export {
	// Services
	CacheStorage,
	DrizzleCache,
	makeDrizzleCacheLayer,
	// Errors
	CacheConnectionError,
	CacheError,
	CacheKeyNotFoundError,
	CacheSerializationError,
	CacheTimeoutError,
	// Layers
	MemoryStorageLayer,
	makeMemoryStorageLayer,
	makeRedisStorageLayer,
	RedisStorageLayer,
	makeUnstorageLayer,
} from "./storage/index.js";
export type { DrizzleCacheConfig, WithCacheArgs } from "./storage/index.js";
