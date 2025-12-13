import { Effect, Layer, Runtime } from "effect"
import type Redis from "ioredis"
import type { Storage } from "unstorage"
import { CacheStorage } from "./CacheStorage.js"
import { DrizzleCache, makeDrizzleCacheLayer } from "./DrizzleCache.js"
import type { WithCacheArgs } from "./DrizzleCache.js"
import { MemoryStorageLayer } from "./MemoryStorage.js"
import { makeRedisStorageLayer } from "./RedisStorage.js"
import { makeUnstorageLayer } from "./UnstorageStorage.js"

/**
 * Cache driver types
 */
export type CacheDriver = "redis" | "unstorage" | "memory"

/**
 * Configuration matching the original createDrizzleCache API
 */
export interface LegacyCacheConfig {
	redis: Redis
	namespace?: string
	/**
	 * Override storage driver (defaults to CACHE_DRIVER env var, then "redis")
	 */
	driver?: CacheDriver
	/**
	 * Unstorage instance (required when driver is "unstorage")
	 */
	unstorage?: Storage
	/**
	 * Whether unstorage driver supports native TTL
	 */
	unstorageNativeTtl?: boolean
}

/**
 * Legacy Promise-based interface matching the original createDrizzleCache
 *
 * This adapter wraps the Effect-based DrizzleCache to provide
 * backward compatibility with existing Promise-based code.
 */
export interface LegacyDrizzleCache {
	withCache<T>(args: {
		key: string
		ttl?: number
		tables?: string[]
		tag?: string
		autoInvalidate?: boolean
		disabled?: boolean
		queryFn: () => Promise<T>
	}): Promise<T>

	invalidateByTables(tables: string[]): Promise<void>
	invalidateByTags(tags: string[]): Promise<void>
	invalidateByKey(key: string): Promise<void>
	cleanupEmptySets(): Promise<void>
}

/**
 * Get the configured cache driver from environment or config
 */
function getDriver(config: LegacyCacheConfig): CacheDriver {
	if (config.driver) return config.driver
	const envDriver = process.env.CACHE_DRIVER as CacheDriver | undefined
	if (envDriver && ["redis", "unstorage", "memory"].includes(envDriver)) {
		return envDriver
	}
	return "redis"
}

/**
 * Create the storage layer based on driver configuration
 */
function createStorageLayer(
	config: LegacyCacheConfig,
	driver: CacheDriver
): Layer.Layer<CacheStorage> {
	switch (driver) {
		case "memory":
			return MemoryStorageLayer

		case "unstorage":
			if (!config.unstorage) {
				throw new Error(
					'CACHE_DRIVER="unstorage" requires an unstorage instance in config.unstorage'
				)
			}
			return makeUnstorageLayer(config.unstorage, {
				nativeTtl: config.unstorageNativeTtl,
			})

		case "redis":
		default:
			return makeRedisStorageLayer(config.redis)
	}
}

/**
 * Create a Promise-based DrizzleCache that wraps the Effect-based implementation
 *
 * This provides backward compatibility with existing code that uses:
 * ```typescript
 * const cache = createDrizzleCache({ redis, namespace: "goals" })
 * await cache.withCache({ key, queryFn })
 * ```
 *
 * ## Driver Configuration
 *
 * Set `CACHE_DRIVER` environment variable or pass `driver` in config:
 *
 * - `redis` (default) - Uses the provided Redis client
 * - `memory` - In-memory storage (for testing)
 * - `unstorage` - Uses unstorage (pass `unstorage` instance in config)
 *
 * ### Using unstorage
 *
 * ```typescript
 * import { createStorage } from "unstorage"
 * import redisDriver from "unstorage/drivers/redis"
 *
 * const storage = createStorage({ driver: redisDriver({ url }) })
 * const cache = createDrizzleCache({
 *   redis, // Still required for type compat, but unused
 *   namespace: "goals",
 *   driver: "unstorage",
 *   unstorage: storage,
 *   unstorageNativeTtl: true,
 * })
 * ```
 *
 * @param config - Redis client, namespace, and optional driver configuration
 * @returns Promise-based cache interface matching the original API
 */
export function createDrizzleCache(
	config: LegacyCacheConfig
): LegacyDrizzleCache {
	const { namespace = "cache" } = config
	const driver = getDriver(config)

	// Build the layer stack: DrizzleCache -> CacheStorage -> Driver
	const storageLayer = createStorageLayer(config, driver)
	const cacheLayer = makeDrizzleCacheLayer({ namespace })
	const fullLayer = cacheLayer.pipe(Layer.provide(storageLayer))

	// Create a runtime for executing Effects as Promises
	const runtime = Runtime.defaultRuntime

	// Helper to run an Effect and return a Promise
	const runPromise = <A, E>(
		effect: Effect.Effect<A, E, DrizzleCache | CacheStorage>
	): Promise<A> =>
		Runtime.runPromise(runtime)(
			effect.pipe(Effect.provide(fullLayer))
		) as Promise<A>

	return {
		withCache<T>(args: {
			key: string
			ttl?: number
			tables?: string[]
			tag?: string
			autoInvalidate?: boolean
			disabled?: boolean
			queryFn: () => Promise<T>
		}): Promise<T> {
			const effect = Effect.gen(function* () {
				const cache = yield* DrizzleCache
				return yield* cache.withCache(args as WithCacheArgs<T>)
			})
			return runPromise(effect)
		},

		invalidateByTables(tables: string[]): Promise<void> {
			const effect = Effect.gen(function* () {
				const cache = yield* DrizzleCache
				yield* cache.invalidateByTables(tables)
			})
			return runPromise(effect)
		},

		invalidateByTags(tags: string[]): Promise<void> {
			const effect = Effect.gen(function* () {
				const cache = yield* DrizzleCache
				yield* cache.invalidateByTags(tags)
			})
			return runPromise(effect)
		},

		invalidateByKey(key: string): Promise<void> {
			const effect = Effect.gen(function* () {
				const cache = yield* DrizzleCache
				yield* cache.invalidateByKey(key)
			})
			return runPromise(effect)
		},

		cleanupEmptySets(): Promise<void> {
			const effect = Effect.gen(function* () {
				const cache = yield* DrizzleCache
				yield* cache.cleanupEmptySets()
			})
			return runPromise(effect)
		},
	}
}
