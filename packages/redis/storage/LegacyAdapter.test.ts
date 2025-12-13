import { describe, expect, it, vi } from "vitest"
import { createDrizzleCache } from "./LegacyAdapter.js"

/**
 * LegacyAdapter test suite
 *
 * Tests that the Promise-based adapter provides the same API
 * as the original createDrizzleCache function.
 */
describe("LegacyAdapter", () => {
	// Create a mock Redis client
	const createMockRedis = () => {
		const store = new Map<string, string>()
		const sets = new Map<string, Set<string>>()

		return {
			get: vi.fn(async (key: string) => store.get(key) ?? null),
			set: vi.fn(async (key: string, value: string, _ex?: string, _ttl?: number) => {
				store.set(key, value)
				return "OK"
			}),
			unlink: vi.fn(async (...keys: string[]) => {
				for (const key of keys) {
					store.delete(key)
					sets.delete(key)
				}
				return keys.length
			}),
			sadd: vi.fn(async (key: string, ...members: string[]) => {
				let set = sets.get(key)
				if (!set) {
					set = new Set()
					sets.set(key, set)
				}
				let added = 0
				for (const m of members) {
					if (!set.has(m)) {
						set.add(m)
						added++
					}
				}
				return added
			}),
			srem: vi.fn(async (key: string, ...members: string[]) => {
				const set = sets.get(key)
				if (!set) return 0
				let removed = 0
				for (const m of members) {
					if (set.delete(m)) removed++
				}
				return removed
			}),
			smembers: vi.fn(async (key: string) => {
				const set = sets.get(key)
				return set ? Array.from(set) : []
			}),
			sunion: vi.fn(async (...keys: string[]) => {
				const result = new Set<string>()
				for (const key of keys) {
					const set = sets.get(key)
					if (set) {
						for (const m of set) result.add(m)
					}
				}
				return Array.from(result)
			}),
			scard: vi.fn(async (key: string) => {
				const set = sets.get(key)
				return set ? set.size : 0
			}),
			keys: vi.fn(async (_pattern: string) => {
				// Simple implementation - return all keys
				return [...store.keys(), ...sets.keys()]
			}),
			ttl: vi.fn(async (_key: string) => -1),
		} as any
	}

	describe("withCache", () => {
		it("returns query result and caches it", async () => {
			const redis = createMockRedis()
			const cache = createDrizzleCache({ redis, namespace: "test" })
			let callCount = 0

			const result = await cache.withCache({
				key: "my-key",
				queryFn: async () => {
					callCount++
					return { data: "value" }
				},
			})

			expect(result).toEqual({ data: "value" })
			expect(callCount).toBe(1)
			expect(redis.set).toHaveBeenCalled()
		})

		it("returns cached value on second call", async () => {
			const redis = createMockRedis()
			const cache = createDrizzleCache({ redis, namespace: "test" })
			let callCount = 0

			const queryFn = async () => {
				callCount++
				return { data: "value" }
			}

			// First call
			await cache.withCache({ key: "cached-key", queryFn })

			// Second call should use cache
			const result = await cache.withCache({ key: "cached-key", queryFn })

			expect(result).toEqual({ data: "value" })
			expect(callCount).toBe(1) // Only called once
		})

		it("tracks table dependencies", async () => {
			const redis = createMockRedis()
			const cache = createDrizzleCache({ redis, namespace: "test" })

			await cache.withCache({
				key: "tracked-key",
				tables: ["users", "posts"],
				queryFn: async () => "value",
			})

			// Should have called sadd for dependency tracking
			expect(redis.sadd).toHaveBeenCalledWith("test:dep:users", "tracked-key")
			expect(redis.sadd).toHaveBeenCalledWith("test:dep:posts", "tracked-key")
		})
	})

	describe("invalidateByTables", () => {
		it("invalidates caches for given tables", async () => {
			const redis = createMockRedis()
			const cache = createDrizzleCache({ redis, namespace: "test" })

			// Setup: cache a value with table dependency
			await cache.withCache({
				key: "user-list",
				tables: ["users"],
				queryFn: async () => ["user1"],
			})

			// Invalidate
			await cache.invalidateByTables(["users"])

			// Should have called unlink
			expect(redis.unlink).toHaveBeenCalled()
		})
	})

	describe("invalidateByKey", () => {
		it("invalidates specific cache key", async () => {
			const redis = createMockRedis()
			const cache = createDrizzleCache({ redis, namespace: "test" })

			// Setup
			await cache.withCache({
				key: "specific-key",
				queryFn: async () => "value",
			})

			// Invalidate
			await cache.invalidateByKey("specific-key")

			// Should have called unlink with the cache key
			expect(redis.unlink).toHaveBeenCalledWith(
				"test:specific-key",
				"test:by-key:specific-key"
			)
		})
	})

	describe("invalidateByTags", () => {
		it("invalidates caches for given tags", async () => {
			const redis = createMockRedis()
			const cache = createDrizzleCache({ redis, namespace: "test" })

			// Setup: cache with tag
			await cache.withCache({
				key: "tagged-key",
				tag: "my-tag",
				queryFn: async () => "value",
			})

			// Invalidate
			await cache.invalidateByTags(["my-tag"])

			expect(redis.unlink).toHaveBeenCalled()
		})
	})

	describe("API compatibility", () => {
		it("matches the original createDrizzleCache signature", () => {
			const redis = createMockRedis()

			// Should accept { redis, namespace } config
			const cache = createDrizzleCache({ redis, namespace: "goals" })

			// Should have all expected methods
			expect(typeof cache.withCache).toBe("function")
			expect(typeof cache.invalidateByTables).toBe("function")
			expect(typeof cache.invalidateByTags).toBe("function")
			expect(typeof cache.invalidateByKey).toBe("function")
			expect(typeof cache.cleanupEmptySets).toBe("function")
		})

		it("namespace defaults to 'cache'", async () => {
			const redis = createMockRedis()
			const cache = createDrizzleCache({ redis }) // No namespace

			await cache.withCache({
				key: "test-key",
				queryFn: async () => "value",
			})

			// Should use 'cache' as default namespace
			expect(redis.set).toHaveBeenCalledWith(
				"cache:test-key",
				expect.any(String),
				"EX",
				60
			)
		})
	})
})
