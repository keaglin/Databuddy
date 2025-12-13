// Service interfaces
export { CacheStorage } from "./CacheStorage.js"
export { DrizzleCache, makeDrizzleCacheLayer } from "./DrizzleCache.js"
export type { DrizzleCacheConfig, WithCacheArgs } from "./DrizzleCache.js"

// Error types
export {
	CacheConnectionError,
	CacheError,
	CacheKeyNotFoundError,
	CacheSerializationError,
	CacheTimeoutError,
} from "./errors.js"

// Layer implementations
export { MemoryStorageLayer, makeMemoryStorageLayer } from "./MemoryStorage.js"
export { makeRedisStorageLayer, RedisStorageLayer } from "./RedisStorage.js"
export { makeUnstorageLayer } from "./UnstorageStorage.js"

// Legacy adapter for backward compatibility
export { createDrizzleCache } from "./LegacyAdapter.js"
export type {
	CacheDriver,
	LegacyCacheConfig,
	LegacyDrizzleCache,
} from "./LegacyAdapter.js"
