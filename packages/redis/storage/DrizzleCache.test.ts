import { Effect, Fiber, Layer } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { CacheStorage } from "./CacheStorage.js"
import { DrizzleCache, makeDrizzleCacheLayer } from "./DrizzleCache.js"
import { MemoryStorageLayer } from "./MemoryStorage.js"

/**
 * DrizzleCache service test suite
 */
describe("DrizzleCache", () => {
	const testLayer = makeDrizzleCacheLayer({ namespace: "test" }).pipe(
		Layer.provide(MemoryStorageLayer)
	)

	// Merge layers to expose CacheStorage for direct inspection
	const fullLayer = Layer.merge(testLayer, MemoryStorageLayer)

	describe("withCache", () => {
		it.effect("returns query result on cache miss", () =>
			Effect.gen(function* () {
				const cache = yield* DrizzleCache
				let callCount = 0

				const result = yield* cache.withCache({
					key: "test-key",
					queryFn: async () => {
						callCount++
						return { data: "value" }
					},
				})

				expect(result).toEqual({ data: "value" })
				expect(callCount).toBe(1)
			}).pipe(Effect.provide(testLayer))
		)

		it.effect("returns cached result on cache hit", () =>
			Effect.gen(function* () {
				const cache = yield* DrizzleCache
				let callCount = 0

				const queryFn = async () => {
					callCount++
					return { data: "value" }
				}

				// First call - cache miss
				yield* cache.withCache({ key: "cached-key", queryFn })

				// Second call - should hit cache
				const result = yield* cache.withCache({ key: "cached-key", queryFn })

				expect(result).toEqual({ data: "value" })
				expect(callCount).toBe(1) // Only called once
			}).pipe(Effect.provide(testLayer))
		)

		it.effect("respects disabled flag", () =>
			Effect.gen(function* () {
				const cache = yield* DrizzleCache
				let callCount = 0

				const queryFn = async () => {
					callCount++
					return { data: "value" }
				}

				// First call with disabled
				yield* cache.withCache({ key: "disabled-key", queryFn, disabled: true })

				// Second call with disabled - should still call queryFn
				yield* cache.withCache({ key: "disabled-key", queryFn, disabled: true })

				expect(callCount).toBe(2) // Called twice because disabled
			}).pipe(Effect.provide(testLayer))
		)

		it.effect("uses custom TTL", () =>
			Effect.gen(function* () {
				const cache = yield* DrizzleCache
				const storage = yield* CacheStorage

				yield* cache.withCache({
					key: "ttl-key",
					ttl: 120,
					queryFn: async () => "value",
				})

				const ttl = yield* storage.ttl("test:ttl-key")
				expect(ttl).toBeGreaterThan(0)
				expect(ttl).toBeLessThanOrEqual(120)
			}).pipe(Effect.provide(fullLayer))
		)

		it.effect("single-flight: concurrent requests share same result", () =>
			Effect.gen(function* () {
				const cache = yield* DrizzleCache
				let callCount = 0

				const queryFn = async () => {
					callCount++
					// Simulate slow query
					await new Promise((resolve) => setTimeout(resolve, 50))
					return { data: "shared-value", callId: callCount }
				}

				// Start multiple concurrent requests for the same key
				const fiber1 = yield* cache
					.withCache({ key: "concurrent-key", queryFn })
					.pipe(Effect.fork)
				const fiber2 = yield* cache
					.withCache({ key: "concurrent-key", queryFn })
					.pipe(Effect.fork)
				const fiber3 = yield* cache
					.withCache({ key: "concurrent-key", queryFn })
					.pipe(Effect.fork)

				// Wait for all to complete
				const [result1, result2, result3] = yield* Effect.all([
					Fiber.join(fiber1),
					Fiber.join(fiber2),
					Fiber.join(fiber3),
				])

				// All should get the same result
				expect(result1).toEqual(result2)
				expect(result2).toEqual(result3)

				// queryFn should only be called ONCE (single-flight protection)
				expect(callCount).toBe(1)
			}).pipe(Effect.provide(testLayer))
		)
	})

	describe("invalidation tracking", () => {
		it.effect("tracks table dependencies", () =>
			Effect.gen(function* () {
				const cache = yield* DrizzleCache
				const storage = yield* CacheStorage

				yield* cache.withCache({
					key: "table-tracked",
					tables: ["users", "posts"],
					queryFn: async () => "value",
				})

				// Check that key is tracked in dependency sets
				const usersMembers = yield* storage.smembers("test:dep:users")
				const postsMembers = yield* storage.smembers("test:dep:posts")

				expect(usersMembers).toContain("table-tracked")
				expect(postsMembers).toContain("table-tracked")
			}).pipe(Effect.provide(fullLayer))
		)

		it.effect("tracks tag dependencies", () =>
			Effect.gen(function* () {
				const cache = yield* DrizzleCache
				const storage = yield* CacheStorage

				yield* cache.withCache({
					key: "tag-tracked",
					tag: "my-tag",
					queryFn: async () => "value",
				})

				const tagMembers = yield* storage.smembers("test:tag:my-tag")
				expect(tagMembers).toContain("tag-tracked")
			}).pipe(Effect.provide(fullLayer))
		)

		it.effect("maintains reverse index", () =>
			Effect.gen(function* () {
				const cache = yield* DrizzleCache
				const storage = yield* CacheStorage

				yield* cache.withCache({
					key: "reverse-indexed",
					tables: ["users"],
					tag: "my-tag",
					queryFn: async () => "value",
				})

				const reverseIndex = yield* storage.smembers(
					"test:by-key:reverse-indexed"
				)
				expect(reverseIndex).toContain("test:dep:users")
				expect(reverseIndex).toContain("test:tag:my-tag")
			}).pipe(Effect.provide(fullLayer))
		)

		it.effect("skips tracking when autoInvalidate is false", () =>
			Effect.gen(function* () {
				const cache = yield* DrizzleCache
				const storage = yield* CacheStorage

				yield* cache.withCache({
					key: "no-tracking",
					tables: ["users"],
					autoInvalidate: false,
					queryFn: async () => "value",
				})

				const usersMembers = yield* storage.smembers("test:dep:users")
				expect(usersMembers).not.toContain("no-tracking")
			}).pipe(Effect.provide(fullLayer))
		)
	})

	describe("invalidateByTables", () => {
		it.effect("invalidates all caches for given tables", () =>
			Effect.gen(function* () {
				const cache = yield* DrizzleCache
				const storage = yield* CacheStorage

				// Setup: cache some values with table dependencies
				yield* cache.withCache({
					key: "user-list",
					tables: ["users"],
					queryFn: async () => ["user1", "user2"],
				})

				yield* cache.withCache({
					key: "post-list",
					tables: ["posts"],
					queryFn: async () => ["post1"],
				})

				// Verify both are cached
				expect(yield* storage.get("test:user-list")).not.toBeNull()
				expect(yield* storage.get("test:post-list")).not.toBeNull()

				// Invalidate users table
				yield* cache.invalidateByTables(["users"])

				// user-list should be gone, post-list should remain
				expect(yield* storage.get("test:user-list")).toBeNull()
				expect(yield* storage.get("test:post-list")).not.toBeNull()
			}).pipe(Effect.provide(fullLayer))
		)

		it.effect("handles empty tables array", () =>
			Effect.gen(function* () {
				const cache = yield* DrizzleCache
				// Should not throw
				yield* cache.invalidateByTables([])
			}).pipe(Effect.provide(testLayer))
		)
	})

	describe("invalidateByTags", () => {
		it.effect("invalidates all caches for given tags", () =>
			Effect.gen(function* () {
				const cache = yield* DrizzleCache
				const storage = yield* CacheStorage

				yield* cache.withCache({
					key: "tagged-1",
					tag: "analytics",
					queryFn: async () => "data1",
				})

				yield* cache.withCache({
					key: "tagged-2",
					tag: "reports",
					queryFn: async () => "data2",
				})

				// Invalidate analytics tag
				yield* cache.invalidateByTags(["analytics"])

				expect(yield* storage.get("test:tagged-1")).toBeNull()
				expect(yield* storage.get("test:tagged-2")).not.toBeNull()
			}).pipe(Effect.provide(fullLayer))
		)
	})

	describe("invalidateByKey", () => {
		it.effect("invalidates specific cache key", () =>
			Effect.gen(function* () {
				const cache = yield* DrizzleCache
				const storage = yield* CacheStorage

				yield* cache.withCache({
					key: "specific-key",
					tables: ["users"],
					queryFn: async () => "value",
				})

				yield* cache.withCache({
					key: "other-key",
					tables: ["users"],
					queryFn: async () => "other",
				})

				// Invalidate only specific-key
				yield* cache.invalidateByKey("specific-key")

				expect(yield* storage.get("test:specific-key")).toBeNull()
				expect(yield* storage.get("test:other-key")).not.toBeNull()
			}).pipe(Effect.provide(fullLayer))
		)

		it.effect("removes key from dependency sets", () =>
			Effect.gen(function* () {
				const cache = yield* DrizzleCache
				const storage = yield* CacheStorage

				yield* cache.withCache({
					key: "to-remove",
					tables: ["users"],
					queryFn: async () => "value",
				})

				// Verify it's in the dependency set
				let members = yield* storage.smembers("test:dep:users")
				expect(members).toContain("to-remove")

				// Invalidate
				yield* cache.invalidateByKey("to-remove")

				// Should be removed from dependency set
				members = yield* storage.smembers("test:dep:users")
				expect(members).not.toContain("to-remove")
			}).pipe(Effect.provide(fullLayer))
		)
	})

	describe("cleanupEmptySets", () => {
		it.effect("removes empty dependency sets", () =>
			Effect.gen(function* () {
				const cache = yield* DrizzleCache
				const storage = yield* CacheStorage

				// Create a cache entry
				yield* cache.withCache({
					key: "cleanup-test",
					tables: ["cleanup-table"],
					queryFn: async () => "value",
				})

				// Manually remove the member but leave the set
				yield* storage.srem("test:dep:cleanup-table", "cleanup-test")

				// Verify set exists but is empty
				const count = yield* storage.scard("test:dep:cleanup-table")
				expect(count).toBe(0)

				// Run cleanup
				yield* cache.cleanupEmptySets()

				// Set should be gone (keys() won't find it after cleanup)
				const keys = yield* storage.keys("test:dep:cleanup-table")
				expect(keys).toEqual([])
			}).pipe(Effect.provide(fullLayer))
		)
	})
})
