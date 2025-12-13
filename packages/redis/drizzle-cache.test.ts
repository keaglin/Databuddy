import { describe, expect, it, beforeEach, mock, spyOn } from "bun:test";
import { createDrizzleCache, type CacheConfig } from "./drizzle-cache";

type MockRedis = {
	get: ReturnType<typeof mock>;
	set: ReturnType<typeof mock>;
	sadd: ReturnType<typeof mock>;
	sunion: ReturnType<typeof mock>;
	smembers: ReturnType<typeof mock>;
	srem: ReturnType<typeof mock>;
	scard: ReturnType<typeof mock>;
	keys: ReturnType<typeof mock>;
	unlink: ReturnType<typeof mock>;
};

function createMockRedis(): MockRedis {
	return {
		get: mock(() => Promise.resolve(null)),
		set: mock(() => Promise.resolve("OK")),
		sadd: mock(() => Promise.resolve(1)),
		sunion: mock(() => Promise.resolve([])),
		smembers: mock(() => Promise.resolve([])),
		srem: mock(() => Promise.resolve(1)),
		scard: mock(() => Promise.resolve(0)),
		keys: mock(() => Promise.resolve([])),
		unlink: mock(() => Promise.resolve(1)),
	};
}

describe("drizzle-cache", () => {
	let redis: MockRedis;
	let cache: ReturnType<typeof createDrizzleCache>;

	beforeEach(() => {
		redis = createMockRedis();
		cache = createDrizzleCache({ redis: redis as unknown as CacheConfig["redis"] });
	});

	describe("createDrizzleCache", () => {
		it("uses default namespace 'cache'", async () => {
			redis.get.mockResolvedValue(JSON.stringify({ id: 1 }));

			await cache.withCache({
				key: "test-key",
				queryFn: async () => ({ id: 1 }),
			});

			expect(redis.get).toHaveBeenCalledWith("cache:test-key");
		});

		it("uses custom namespace when provided", async () => {
			const customCache = createDrizzleCache({
				redis: redis as unknown as CacheConfig["redis"],
				namespace: "custom",
			});
			redis.get.mockResolvedValue(JSON.stringify({ id: 1 }));

			await customCache.withCache({
				key: "test-key",
				queryFn: async () => ({ id: 1 }),
			});

			expect(redis.get).toHaveBeenCalledWith("custom:test-key");
		});
	});

	describe("withCache", () => {
		describe("cache hit", () => {
			it("returns cached value without calling queryFn", async () => {
				const cachedData = { id: 1, name: "cached" };
				redis.get.mockResolvedValue(JSON.stringify(cachedData));
				const queryFn = mock(() => Promise.resolve({ id: 999 }));

				const result = await cache.withCache({
					key: "test",
					queryFn,
				});

				expect(result).toEqual(cachedData);
				expect(queryFn).not.toHaveBeenCalled();
			});

			it("parses JSON correctly for complex objects", async () => {
				const complexData = {
					users: [{ id: 1 }, { id: 2 }],
					metadata: { total: 2, page: 1 },
				};
				redis.get.mockResolvedValue(JSON.stringify(complexData));

				const result = await cache.withCache({
					key: "complex",
					queryFn: async () => ({}),
				});

				expect(result).toEqual(complexData);
			});

			it("handles null values in cache", async () => {
				redis.get.mockResolvedValue(JSON.stringify(null));

				const result = await cache.withCache({
					key: "null-value",
					queryFn: async () => "should not be called",
				});

				expect(result).toBeNull();
			});

			it("handles array values in cache", async () => {
				const arrayData = [1, 2, 3, 4, 5];
				redis.get.mockResolvedValue(JSON.stringify(arrayData));

				const result = await cache.withCache({
					key: "array",
					queryFn: async () => [],
				});

				expect(result).toEqual(arrayData);
			});
		});

		describe("cache miss", () => {
			it("executes queryFn and returns result", async () => {
				const freshData = { id: 42, name: "fresh" };
				const queryFn = mock(() => Promise.resolve(freshData));

				const result = await cache.withCache({
					key: "miss-test",
					queryFn,
				});

				expect(result).toEqual(freshData);
				expect(queryFn).toHaveBeenCalledTimes(1);
			});

			it("caches result with default TTL of 60 seconds", async () => {
				const data = { id: 1 };

				await cache.withCache({
					key: "default-ttl",
					queryFn: async () => data,
				});

				expect(redis.set).toHaveBeenCalledWith(
					"cache:default-ttl",
					JSON.stringify(data),
					"EX",
					60
				);
			});

			it("caches result with custom TTL", async () => {
				const data = { id: 1 };

				await cache.withCache({
					key: "custom-ttl",
					ttl: 300,
					queryFn: async () => data,
				});

				expect(redis.set).toHaveBeenCalledWith(
					"cache:custom-ttl",
					JSON.stringify(data),
					"EX",
					300
				);
			});

			it("handles queryFn that returns undefined", async () => {
				const result = await cache.withCache({
					key: "undefined-result",
					queryFn: async () => undefined as unknown,
				});

				expect(result).toBeUndefined();
			});
		});

		describe("disabled cache", () => {
			it("bypasses cache when disabled is true", async () => {
				redis.get.mockResolvedValue(JSON.stringify({ cached: true }));
				const queryFn = mock(() => Promise.resolve({ fresh: true }));

				const result = await cache.withCache({
					key: "disabled-test",
					disabled: true,
					queryFn,
				});

				expect(result).toEqual({ fresh: true });
				expect(redis.get).not.toHaveBeenCalled();
				expect(redis.set).not.toHaveBeenCalled();
				expect(queryFn).toHaveBeenCalledTimes(1);
			});
		});

		describe("invalidation tracking", () => {
			it("sets up table dependency tracking", async () => {
				await cache.withCache({
					key: "user:1",
					tables: ["users", "profiles"],
					queryFn: async () => ({ name: "test" }),
				});

				expect(redis.sadd).toHaveBeenCalledWith("cache:dep:users", "user:1");
				expect(redis.sadd).toHaveBeenCalledWith("cache:dep:profiles", "user:1");
			});

			it("sets up tag tracking", async () => {
				await cache.withCache({
					key: "dashboard:main",
					tag: "dashboard",
					queryFn: async () => ({ widgets: [] }),
				});

				expect(redis.sadd).toHaveBeenCalledWith("cache:tag:dashboard", "dashboard:main");
			});

			it("sets up reverse index for tables", async () => {
				await cache.withCache({
					key: "user:1",
					tables: ["users"],
					queryFn: async () => ({ name: "test" }),
				});

				expect(redis.sadd).toHaveBeenCalledWith(
					"cache:by-key:user:1",
					"cache:dep:users"
				);
			});

			it("sets up reverse index for tags", async () => {
				await cache.withCache({
					key: "report:1",
					tag: "reports",
					queryFn: async () => ({}),
				});

				expect(redis.sadd).toHaveBeenCalledWith(
					"cache:by-key:report:1",
					"cache:tag:reports"
				);
			});

			it("sets up reverse index with both tables and tags", async () => {
				await cache.withCache({
					key: "user:1",
					tables: ["users", "sessions"],
					tag: "auth",
					queryFn: async () => ({}),
				});

				expect(redis.sadd).toHaveBeenCalledWith(
					"cache:by-key:user:1",
					"cache:dep:users",
					"cache:dep:sessions",
					"cache:tag:auth"
				);
			});

			it("skips tracking when autoInvalidate is false", async () => {
				await cache.withCache({
					key: "no-track",
					tables: ["users"],
					tag: "test",
					autoInvalidate: false,
					queryFn: async () => ({}),
				});

				// sadd should not be called for tracking
				expect(redis.sadd).not.toHaveBeenCalled();
			});

			it("skips tracking when no tables or tags provided", async () => {
				await cache.withCache({
					key: "simple",
					queryFn: async () => ({}),
				});

				// set is called for caching, but sadd should not be called
				// Actually, looking at the code, sadd is called with empty arrays
				// Let me check the implementation again...
				// The code calls setupInvalidationTracking which maps over tables
				// If tables is empty, no sadd calls for deps
				// If tag is undefined, no sadd call for tag
				// But the reverse index check: if indexMembers.length > 0
				// With empty tables and no tag, indexMembers will be empty
				expect(redis.sadd).not.toHaveBeenCalled();
			});
		});

		describe("single-flight protection", () => {
			it("deduplicates concurrent requests for same key", async () => {
				let resolveQuery: (value: { id: number }) => void;
				const queryPromise = new Promise<{ id: number }>((resolve) => {
					resolveQuery = resolve;
				});
				const queryFn = mock(() => queryPromise);

				// Start two concurrent requests
				const promise1 = cache.withCache({ key: "concurrent", queryFn });
				const promise2 = cache.withCache({ key: "concurrent", queryFn });

				// Resolve the query
				resolveQuery!({ id: 1 });

				const [result1, result2] = await Promise.all([promise1, promise2]);

				expect(result1).toEqual({ id: 1 });
				expect(result2).toEqual({ id: 1 });
				// queryFn should only be called once due to single-flight
				expect(queryFn).toHaveBeenCalledTimes(1);
			});

			it("allows new requests after previous completes", async () => {
				const queryFn = mock(() => Promise.resolve({ id: 1 }));

				await cache.withCache({ key: "sequential", queryFn });
				await cache.withCache({ key: "sequential", queryFn });

				// Second call hits cache, so queryFn still called once
				// But if cache was empty both times, it would be called twice
				// Since we mock redis.get to return null, let's verify behavior
				expect(queryFn).toHaveBeenCalledTimes(2);
			});
		});

		describe("error handling", () => {
			it("falls through to queryFn when redis.get fails", async () => {
				redis.get.mockRejectedValue(new Error("Redis connection failed"));
				const queryFn = mock(() => Promise.resolve({ fallback: true }));

				const result = await cache.withCache({
					key: "redis-error",
					queryFn,
				});

				expect(result).toEqual({ fallback: true });
				expect(queryFn).toHaveBeenCalledTimes(1);
			});

			it("falls through to queryFn when cached value is malformed JSON", async () => {
				// This tests that JSON.parse errors are caught in the try block
				redis.get.mockResolvedValue("not valid json {{{");
				const queryFn = mock(() => Promise.resolve({ fresh: true }));

				const result = await cache.withCache({
					key: "malformed-json",
					queryFn,
				});

				// Should fall through to queryFn since JSON.parse failed
				expect(result).toEqual({ fresh: true });
				expect(queryFn).toHaveBeenCalledTimes(1);
			});

			it("still returns result when redis.set fails", async () => {
				redis.set.mockRejectedValue(new Error("Redis write failed"));
				const queryFn = mock(() => Promise.resolve({ data: "important" }));

				const result = await cache.withCache({
					key: "set-error",
					queryFn,
				});

				expect(result).toEqual({ data: "important" });
			});

			it("still returns result when tracking setup fails", async () => {
				redis.sadd.mockRejectedValue(new Error("SADD failed"));
				const queryFn = mock(() => Promise.resolve({ data: "value" }));

				const result = await cache.withCache({
					key: "tracking-error",
					tables: ["users"],
					queryFn,
				});

				expect(result).toEqual({ data: "value" });
			});
		});
	});

	describe("invalidateByTables", () => {
		it("does nothing when tables array is empty", async () => {
			await cache.invalidateByTables([]);

			expect(redis.sunion).not.toHaveBeenCalled();
			expect(redis.unlink).not.toHaveBeenCalled();
		});

		it("gets all keys from table dependency sets", async () => {
			redis.sunion.mockResolvedValue(["key1", "key2"]);

			await cache.invalidateByTables(["users", "posts"]);

			expect(redis.sunion).toHaveBeenCalledWith(
				"cache:dep:users",
				"cache:dep:posts"
			);
		});

		it("deletes dependency sets, cache keys, and reverse indexes", async () => {
			redis.sunion.mockResolvedValue(["user:1", "user:2"]);

			await cache.invalidateByTables(["users"]);

			expect(redis.unlink).toHaveBeenCalledWith(
				"cache:dep:users", // dependency set
				"cache:user:1", // cache key
				"cache:user:2", // cache key
				"cache:by-key:user:1", // reverse index
				"cache:by-key:user:2" // reverse index
			);
		});

		it("handles case when no keys are associated with tables", async () => {
			redis.sunion.mockResolvedValue([]);

			await cache.invalidateByTables(["empty_table"]);

			// Should still delete the dependency set itself
			expect(redis.unlink).toHaveBeenCalledWith("cache:dep:empty_table");
		});

		it("handles multiple tables with overlapping keys", async () => {
			// SUNION deduplicates on Redis side
			redis.sunion.mockResolvedValue(["shared:1", "unique:1"]);

			await cache.invalidateByTables(["table_a", "table_b"]);

			expect(redis.sunion).toHaveBeenCalledWith(
				"cache:dep:table_a",
				"cache:dep:table_b"
			);
		});
	});

	describe("invalidateByTags", () => {
		it("does nothing when tags array is empty", async () => {
			await cache.invalidateByTags([]);

			expect(redis.sunion).not.toHaveBeenCalled();
			expect(redis.unlink).not.toHaveBeenCalled();
		});

		it("gets all keys from tag sets", async () => {
			redis.sunion.mockResolvedValue(["dashboard:1"]);

			await cache.invalidateByTags(["dashboard", "widgets"]);

			expect(redis.sunion).toHaveBeenCalledWith(
				"cache:tag:dashboard",
				"cache:tag:widgets"
			);
		});

		it("deletes tag sets, cache keys, and reverse indexes", async () => {
			redis.sunion.mockResolvedValue(["report:1"]);

			await cache.invalidateByTags(["reports"]);

			expect(redis.unlink).toHaveBeenCalledWith(
				"cache:tag:reports", // tag set
				"cache:report:1", // cache key
				"cache:by-key:report:1" // reverse index
			);
		});
	});

	describe("invalidateByKey", () => {
		it("removes key from all containing sets", async () => {
			redis.smembers.mockResolvedValue([
				"cache:dep:users",
				"cache:tag:auth",
			]);

			await cache.invalidateByKey("user:1");

			expect(redis.smembers).toHaveBeenCalledWith("cache:by-key:user:1");
			expect(redis.srem).toHaveBeenCalledWith("cache:dep:users", "user:1");
			expect(redis.srem).toHaveBeenCalledWith("cache:tag:auth", "user:1");
		});

		it("deletes cache entry and reverse index", async () => {
			redis.smembers.mockResolvedValue([]);

			await cache.invalidateByKey("orphan:1");

			expect(redis.unlink).toHaveBeenCalledWith(
				"cache:orphan:1",
				"cache:by-key:orphan:1"
			);
		});

		it("handles key not in any sets", async () => {
			redis.smembers.mockResolvedValue([]);

			await cache.invalidateByKey("standalone");

			expect(redis.srem).not.toHaveBeenCalled();
			expect(redis.unlink).toHaveBeenCalledWith(
				"cache:standalone",
				"cache:by-key:standalone"
			);
		});
	});

	describe("cleanupEmptySets", () => {
		it("finds all dependency, tag, and by-key sets", async () => {
			redis.keys.mockImplementation((pattern: string) => {
				if (pattern.includes("dep:")) return Promise.resolve(["cache:dep:users"]);
				if (pattern.includes("tag:")) return Promise.resolve(["cache:tag:reports"]);
				if (pattern.includes("by-key:")) return Promise.resolve(["cache:by-key:old"]);
				return Promise.resolve([]);
			});
			redis.scard.mockResolvedValue(1); // All non-empty

			await cache.cleanupEmptySets();

			expect(redis.keys).toHaveBeenCalledWith("cache:dep:*");
			expect(redis.keys).toHaveBeenCalledWith("cache:tag:*");
			expect(redis.keys).toHaveBeenCalledWith("cache:by-key:*");
		});

		it("deletes only empty sets", async () => {
			redis.keys.mockImplementation((pattern: string) => {
				if (pattern.includes("dep:")) {
					return Promise.resolve(["cache:dep:empty", "cache:dep:full"]);
				}
				return Promise.resolve([]);
			});
			// First call (empty) returns 0, second (full) returns 5
			redis.scard
				.mockResolvedValueOnce(0)
				.mockResolvedValueOnce(5);

			await cache.cleanupEmptySets();

			expect(redis.unlink).toHaveBeenCalledWith("cache:dep:empty");
		});

		it("handles no sets to cleanup", async () => {
			redis.keys.mockResolvedValue([]);

			await cache.cleanupEmptySets();

			expect(redis.scard).not.toHaveBeenCalled();
			expect(redis.unlink).not.toHaveBeenCalled();
		});

		it("handles all sets being non-empty", async () => {
			redis.keys.mockResolvedValue(["cache:dep:users"]);
			redis.scard.mockResolvedValue(10);

			await cache.cleanupEmptySets();

			expect(redis.unlink).not.toHaveBeenCalled();
		});
	});

	describe("key formatting", () => {
		it("formats cache keys with namespace prefix", async () => {
			redis.get.mockResolvedValue(JSON.stringify("value"));

			await cache.withCache({
				key: "my-key",
				queryFn: async () => "value",
			});

			expect(redis.get).toHaveBeenCalledWith("cache:my-key");
		});

		it("formats dependency keys correctly", async () => {
			await cache.withCache({
				key: "item",
				tables: ["items"],
				queryFn: async () => ({}),
			});

			expect(redis.sadd).toHaveBeenCalledWith("cache:dep:items", "item");
		});

		it("formats tag keys correctly", async () => {
			await cache.withCache({
				key: "item",
				tag: "inventory",
				queryFn: async () => ({}),
			});

			expect(redis.sadd).toHaveBeenCalledWith("cache:tag:inventory", "item");
		});

		it("formats by-key index correctly", async () => {
			await cache.withCache({
				key: "item",
				tables: ["items"],
				queryFn: async () => ({}),
			});

			expect(redis.sadd).toHaveBeenCalledWith(
				"cache:by-key:item",
				"cache:dep:items"
			);
		});
	});
});
