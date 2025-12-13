import { Schema } from "effect"

/**
 * Error when cache storage connection fails or times out
 */
export class CacheConnectionError extends Schema.TaggedError<CacheConnectionError>()(
	"CacheConnectionError",
	{
		operation: Schema.String,
		cause: Schema.Defect,
	}
) {}

/**
 * Error when cache key is not found (distinct from null/empty value)
 */
export class CacheKeyNotFoundError extends Schema.TaggedError<CacheKeyNotFoundError>()(
	"CacheKeyNotFoundError",
	{
		key: Schema.String,
	}
) {}

/**
 * Error when serialization/deserialization fails
 */
export class CacheSerializationError extends Schema.TaggedError<CacheSerializationError>()(
	"CacheSerializationError",
	{
		key: Schema.String,
		operation: Schema.Literal("serialize", "deserialize"),
		cause: Schema.Defect,
	}
) {}

/**
 * Error when a cache operation times out
 */
export class CacheTimeoutError extends Schema.TaggedError<CacheTimeoutError>()(
	"CacheTimeoutError",
	{
		operation: Schema.String,
		timeoutMs: Schema.Number,
	}
) {}

/**
 * Union of all cache errors for exhaustive handling
 */
export const CacheError = Schema.Union(
	CacheConnectionError,
	CacheKeyNotFoundError,
	CacheSerializationError,
	CacheTimeoutError
)
export type CacheError = typeof CacheError.Type
