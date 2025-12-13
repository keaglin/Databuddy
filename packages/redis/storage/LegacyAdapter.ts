import { Effect, Layer, Runtime } from "effect"
import type Redis from "ioredis"
import { CacheStorage } from "./CacheStorage.js"
import { DrizzleCache, makeDrizzleCacheLayer } from "./DrizzleCache.js"
import type { WithCacheArgs } from "./DrizzleCache.js"
import { makeRedisStorageLayer } from "./RedisStorage.js"

/**
 * Configuration matching the original createDrizzleCache API
 */
export interface LegacyCacheConfig {
	redis: Redis
	namespace?: string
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
 * Create a Promise-based DrizzleCache that wraps the Effect-based implementation
 *
 * This provides backward compatibility with existing code that uses:
 * ```typescript
 * const cache = createDrizzleCache({ redis, namespace: "goals" })
 * await cache.withCache({ key, queryFn })
 * ```
 *
 * Under the hood, it uses the new Effect-based DrizzleCache with
 * the CacheStorage abstraction, enabling future driver swaps.
 *
 * @param config - Redis client and optional namespace
 * @returns Promise-based cache interface matching the original API
 */
export function createDrizzleCache(config: LegacyCacheConfig): LegacyDrizzleCache {
	const { redis, namespace = "cache" } = config

	// Build the layer stack: DrizzleCache -> CacheStorage -> Redis
	const storageLayer = makeRedisStorageLayer(redis)
	const cacheLayer = makeDrizzleCacheLayer({ namespace })
	const fullLayer = cacheLayer.pipe(Layer.provide(storageLayer))

	// Create a runtime for executing Effects as Promises
	const runtime = Runtime.defaultRuntime

	// Helper to run an Effect and return a Promise
	const runPromise = <A, E>(
		effect: Effect.Effect<A, E, DrizzleCache | CacheStorage>
	): Promise<A> =>
		Runtime.runPromise(runtime)(effect.pipe(Effect.provide(fullLayer))) as Promise<A>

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
