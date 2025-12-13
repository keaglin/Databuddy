import { Context, Deferred, Effect, Layer, Ref } from "effect"
import { CacheStorage } from "./CacheStorage.js"
import type { CacheConnectionError } from "./errors.js"

/**
 * Configuration for DrizzleCache
 */
export interface DrizzleCacheConfig {
	readonly namespace: string
}

/**
 * Arguments for withCache operation
 */
export interface WithCacheArgs<T> {
	readonly key: string
	readonly ttl?: number
	readonly tables?: readonly string[]
	readonly tag?: string
	readonly autoInvalidate?: boolean
	readonly disabled?: boolean
	readonly queryFn: () => Promise<T>
}

/**
 * DrizzleCache service interface
 *
 * Provides ORM-level caching with table/tag-based invalidation
 */
export class DrizzleCache extends Context.Tag("@databuddy/DrizzleCache")<
	DrizzleCache,
	{
		/**
		 * Execute a query with caching
		 * Handles cache hit/miss, single-flight protection, and invalidation tracking
		 */
		readonly withCache: <T>(
			args: WithCacheArgs<T>
		) => Effect.Effect<T, CacheConnectionError>

		/**
		 * Invalidate all caches dependent on the given tables
		 */
		readonly invalidateByTables: (
			tables: readonly string[]
		) => Effect.Effect<void, CacheConnectionError>

		/**
		 * Invalidate all caches with the given tags
		 */
		readonly invalidateByTags: (
			tags: readonly string[]
		) => Effect.Effect<void, CacheConnectionError>

		/**
		 * Invalidate a specific cache key
		 */
		readonly invalidateByKey: (
			key: string
		) => Effect.Effect<void, CacheConnectionError>

		/**
		 * Cleanup empty dependency/tag sets
		 */
		readonly cleanupEmptySets: () => Effect.Effect<void, CacheConnectionError>
	}
>() {}

/**
 * Create a DrizzleCache layer with the given configuration
 */
export const makeDrizzleCacheLayer = (config: DrizzleCacheConfig) =>
	Layer.effect(
		DrizzleCache,
		Effect.gen(function* () {
			const storage = yield* CacheStorage
			const { namespace } = config

			// Single-flight protection using Deferred
			// Deferred allows multiple fibers to await the same result (like Promise)
			const inflightRequests = yield* Ref.make(
				new Map<string, Deferred.Deferred<unknown, CacheConnectionError>>()
			)

			// Key formatting helpers
			const formatCacheKey = (key: string) => `${namespace}:${key}`
			const formatDependencyKey = (table: string) => `${namespace}:dep:${table}`
			const formatTagKey = (tag: string) => `${namespace}:tag:${tag}`
			const formatByKeyIndex = (key: string) => `${namespace}:by-key:${key}`

			// Helper to collect empty keys
			const collectEmptyKeys = (
				keys: readonly string[],
				counts: readonly number[]
			): string[] => {
				const empties: string[] = []
				for (let i = 0; i < keys.length; i++) {
					if (counts[i] === 0) {
						empties.push(keys[i]!)
					}
				}
				return empties
			}

			// Set cache value with TTL
			const setCacheWithTtl = (cacheKey: string, result: unknown, ttl: number) =>
				Effect.gen(function* () {
					yield* storage.set(cacheKey, JSON.stringify(result), ttl)
					yield* Effect.logDebug(`SET: ${cacheKey} (ttl=${ttl}s)`)
				}).pipe(
					Effect.catchAll((error) =>
						Effect.logWarning(`Redis SET failed for ${cacheKey}`, error)
					)
				)

			// Setup invalidation tracking
			const setupInvalidationTracking = (
				key: string,
				tables: readonly string[],
				tag?: string
			) =>
				Effect.gen(function* () {
					const tableEffects = tables.map((table) =>
						storage.sadd(formatDependencyKey(table), key)
					)

					const tagEffect = tag
						? [storage.sadd(formatTagKey(tag), key)]
						: []

					const indexMembers = [
						...tables.map((table) => formatDependencyKey(table)),
						...(tag ? [formatTagKey(tag)] : []),
					]

					const indexEffect =
						indexMembers.length > 0
							? [storage.sadd(formatByKeyIndex(key), ...indexMembers)]
							: []

					yield* Effect.all([...tableEffects, ...tagEffect, ...indexEffect], {
						concurrency: "unbounded",
					})

					yield* Effect.logDebug(
						`TRACKING: tables=[${tables.join(",")}] tag=${tag ?? ""}`
					)
				}).pipe(
					Effect.catchAll((error) =>
						Effect.logWarning(
							`Invalidation tracking failed for key ${key}`,
							error
						)
					)
				)

			// Main withCache implementation
			const withCache = <T>(args: WithCacheArgs<T>) =>
				Effect.gen(function* () {
					const {
						key,
						ttl = 60,
						tables = [],
						tag,
						autoInvalidate = true,
						disabled = false,
						queryFn,
					} = args

					// If disabled, just run the query
					if (disabled) {
						return yield* Effect.promise(queryFn)
					}

					const cacheKey = formatCacheKey(key)

					// Try to get from cache
					const cached = yield* storage.get(cacheKey).pipe(
						Effect.catchAll(() => Effect.succeed(null))
					)

					if (cached !== null) {
						yield* Effect.logDebug(`HIT: ${cacheKey}`)
						return JSON.parse(cached) as T
					}

					// Check for inflight request (single-flight protection)
					// Use Deferred so multiple callers await the SAME result
					const inflight = yield* Ref.get(inflightRequests)
					const existingDeferred = inflight.get(cacheKey)

					if (existingDeferred) {
						yield* Effect.logDebug(`WAIT: ${cacheKey} (single-flight)`)
						// Await the existing deferred - returns same result to all waiters
						return (yield* Deferred.await(existingDeferred)) as T
					}

					yield* Effect.logDebug(`MISS: ${cacheKey}`)

					// Create a new Deferred for this request
					const deferred = yield* Deferred.make<unknown, CacheConnectionError>()

					// Register the deferred before starting work
					yield* Ref.update(inflightRequests, (map) => {
						const newMap = new Map(map)
						newMap.set(cacheKey, deferred)
						return newMap
					})

					// Execute the query and complete the deferred
					const result = yield* Effect.gen(function* () {
						const queryResult = yield* Effect.promise(queryFn)
						yield* setCacheWithTtl(cacheKey, queryResult, ttl)

						if (autoInvalidate) {
							yield* setupInvalidationTracking(key, tables, tag)
						}

						yield* Effect.logDebug(`RESOLVED: ${cacheKey}`)
						return queryResult
					}).pipe(
						Effect.tap((result) => Deferred.succeed(deferred, result)),
						Effect.tapErrorCause((cause) =>
							Deferred.failCause(deferred, cause)
						),
						Effect.ensuring(
							Ref.update(inflightRequests, (map) => {
								const newMap = new Map(map)
								newMap.delete(cacheKey)
								return newMap
							})
						)
					)

					return result as T
				})

			// Invalidate by tables
			const invalidateByTables = (tables: readonly string[]) =>
				Effect.gen(function* () {
					if (tables.length === 0) return

					const dependencyKeys = tables.map((table) =>
						formatDependencyKey(table)
					)

					const allMembers = yield* storage.sunion(...dependencyKeys)
					const cacheKeysToDelete = allMembers.map((k) => formatCacheKey(k))
					const byKeyIndexKeys = allMembers.map((k) => formatByKeyIndex(k))

					const keysToDelete = [
						...dependencyKeys,
						...cacheKeysToDelete,
						...byKeyIndexKeys,
					]

					if (keysToDelete.length > 0) {
						yield* storage.del(...keysToDelete)
					}
				})

			// Invalidate by tags
			const invalidateByTags = (tags: readonly string[]) =>
				Effect.gen(function* () {
					if (tags.length === 0) return

					const tagKeys = tags.map((tag) => formatTagKey(tag))

					const allMembers = yield* storage.sunion(...tagKeys)
					const cacheKeysToDelete = allMembers.map((k) => formatCacheKey(k))
					const byKeyIndexKeys = allMembers.map((k) => formatByKeyIndex(k))

					const keysToDelete = [
						...tagKeys,
						...cacheKeysToDelete,
						...byKeyIndexKeys,
					]

					if (keysToDelete.length > 0) {
						yield* storage.del(...keysToDelete)
					}
				})

			// Invalidate by key
			const invalidateByKey = (key: string) =>
				Effect.gen(function* () {
					const cacheKey = formatCacheKey(key)
					const byKeyIndexKey = formatByKeyIndex(key)

					const containingSets = yield* storage.smembers(byKeyIndexKey)

					if (containingSets.length > 0) {
						yield* Effect.all(
							containingSets.map((setKey) => storage.srem(setKey, key)),
							{ concurrency: "unbounded" }
						)
					}

					yield* storage.del(cacheKey, byKeyIndexKey)
				})

			// Cleanup empty sets
			const cleanupEmptySets = () =>
				Effect.gen(function* () {
					const [dependencyKeys, tagKeys, byKeyIndexKeys] = yield* Effect.all(
						[
							storage.keys(`${namespace}:dep:*`),
							storage.keys(`${namespace}:tag:*`),
							storage.keys(`${namespace}:by-key:*`),
						],
						{ concurrency: "unbounded" }
					)

					const [dependencyCounts, tagCounts, byKeyCounts] = yield* Effect.all(
						[
							Effect.all(
								dependencyKeys.map((k) => storage.scard(k)),
								{ concurrency: "unbounded" }
							),
							Effect.all(
								tagKeys.map((k) => storage.scard(k)),
								{ concurrency: "unbounded" }
							),
							Effect.all(
								byKeyIndexKeys.map((k) => storage.scard(k)),
								{ concurrency: "unbounded" }
							),
						],
						{ concurrency: "unbounded" }
					)

					const emptyKeys = [
						...collectEmptyKeys(dependencyKeys, dependencyCounts),
						...collectEmptyKeys(tagKeys, tagCounts),
						...collectEmptyKeys(byKeyIndexKeys, byKeyCounts),
					]

					if (emptyKeys.length > 0) {
						yield* storage.del(...emptyKeys)
					}
				})

			return DrizzleCache.of({
				withCache,
				invalidateByTables,
				invalidateByTags,
				invalidateByKey,
				cleanupEmptySets,
			})
		})
	)
