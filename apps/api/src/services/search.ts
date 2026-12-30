import { and, asc, desc, eq, sql as raw, type SQL } from 'drizzle-orm';
import type { Db } from '../db/index.ts';
import { recipes, users } from '../db/schema.ts';
import { forkParentsOf, indexed, serializeRecipeSummary } from './recipes.ts';
import { publicUserColumns } from './users.ts';

/**
 * Search takes no viewer, for the same reason the browse index doesn't: it
 * returns public recipes and nothing else, ever. A search that could be talked
 * into returning a private recipe is a worse leak than a listing that could,
 * because the attacker gets to choose the query.
 *
 * It also lists what the browse index lists: a fork of a public recipe is the
 * original again under another name, so it is found through the original's
 * fork count rather than as a second, identical result.
 */

export type SearchSort = 'relevance' | 'recent' | 'popular';

export type SearchQuery = {
  q?: string | undefined;
  tags?: string[] | undefined;
  /**
   * What the cook has: ingredients, any one of which is enough for a recipe
   * to show. Recipes that use more of them rank first.
   */
  have?: string[] | undefined;
  sort?: SearchSort | undefined;
  limit?: number | undefined;
  offset?: number | undefined;
};

/**
 * `websearch_to_tsquery` rather than `plainto_tsquery`: it understands quoted
 * phrases, `or`, and a leading `-` to exclude, and — the part that matters for
 * a search box — it never raises on malformed input. A user typing `(` gets no
 * results, not a 500.
 */
const toQuery = (q: string) => raw`websearch_to_tsquery('english', ${q})`;

/**
 * Ranking is computed here rather than read from the stored vector.
 *
 * The stored `search_vector` has to be IMMUTABLE, which forces
 * `array_to_tsvector` for the tags — and that emits lexemes with no positions,
 * so `setweight` has nothing to mark and every rank comes back 0. At query time
 * none of that applies, so we build a fully positional, properly weighted
 * vector over the rows the index already selected. The index does the
 * selective work; this only ever runs on what matched.
 */
const rank = (q: string): SQL<number> => raw<number>`ts_rank(
    setweight(to_tsvector('english', ${recipes.titleCache}), 'A') ||
    setweight(to_tsvector('english', array_to_string(${recipes.tagsCache}, ' ')), 'B') ||
    setweight(to_tsvector('english', coalesce(${recipes.descriptionCache}, '')), 'C'),
    ${toQuery(q)})`;

/**
 * Each thing the cook has, as its own query: `plainto_tsquery` so "olive oil"
 * means both words, in the one ingredient line or across two, and stemmed so
 * "eggs" finds "egg". Blank entries drop out, since an empty query matches
 * nothing and would only be noise in the count.
 */
const haveQueries = (have: string[] | undefined): SQL[] =>
  (have ?? []).map((item) => raw`plainto_tsquery('english', ${item})`);

/** How many of the cook's ingredients a recipe uses. */
const usedCount = (have: string[]): SQL<number> =>
  raw<number>`(${raw.join(
    haveQueries(have).map((q) => raw`(${recipes.ingredientVector} @@ ${q})::int`),
    raw` + `,
  )})`;

/**
 * The recipe's ingredient lines that none of the cook's ingredients account
 * for: what they would still have to buy. Worked out per line, so "olive oil"
 * covers "extra virgin olive oil" but not "oil" and "olives" on two lines.
 */
const stillNeeded = (have: string[]): SQL<string[]> =>
  raw<string[]>`array(
    select line from unnest(string_to_array(coalesce(${recipes.ingredientsCache}, ''), E'\n')) as line
    where line <> '' and not (to_tsvector('english', line) @@ (${raw.join(haveQueries(have), raw` || `)}))
  )`;

function conditions({ q, tags, have }: SearchQuery): SQL[] {
  const where: SQL[] = [indexed!];
  if (q) where.push(raw`${recipes.searchVector} @@ ${toQuery(q)}`);
  if (have?.length) {
    where.push(raw`${recipes.ingredientVector} @@ (${raw.join(haveQueries(have), raw` || `)})`);
  }
  // Built as an explicit ARRAY[…] rather than binding the JS array: drizzle
  // spreads an array parameter into one placeholder per element, which
  // Postgres then reads as a record, not a text[].
  if (tags?.length) {
    const literal = raw.join(
      tags.map((t) => raw`${t}`),
      raw`, `,
    );
    where.push(raw`${recipes.tagsCache} @> ARRAY[${literal}]::text[]`);
  }
  return where;
}

function ordering(sort: SearchSort, { q, have }: SearchQuery): SQL[] {
  // Every ordering ends on id so a tie can never reorder between pages, which
  // is the failure that makes offset pagination skip or repeat a row.
  const tiebreak = [desc(recipes.updatedAt), desc(recipes.id)];
  // Using more of what is in the kitchen comes before any other order: a
  // recipe that takes the eggs and the spinach answers the question better
  // than a newer one that takes only the eggs.
  if (have?.length) {
    return [desc(usedCount(have)), ...ordering(sort, { q })];
  }
  if (sort === 'popular') {
    return [desc(recipes.starCount), desc(recipes.forkCount), ...tiebreak];
  }
  if (sort === 'relevance' && q) return [desc(rank(q)), ...tiebreak];
  return tiebreak;
}

export async function searchRecipes(db: Db, query: SearchQuery) {
  const limit = Math.min(Math.max(query.limit ?? 24, 1), 50);
  const offset = Math.max(query.offset ?? 0, 0);
  // Relevance is meaningless without a query, so an empty box browses instead.
  const sort: SearchSort = query.sort ?? (query.q ? 'relevance' : 'recent');
  const where = and(...conditions(query));

  /**
   * Offset, not the keyset the browse index uses.
   *
   * Keyset exists there to stop a recipe updated mid-scroll from shifting rows
   * across a page boundary — a real hazard on an unbounded feed sorted by
   * recency. A search result set is small, and its relevance order is stable
   * for a fixed query, so the hazard is not worth a cursor that has to encode a
   * float rank.
   */
  const [rows, [counted]] = await Promise.all([
    db
      .select({
        recipe: recipes,
        owner: publicUserColumns,
        ...(query.have?.length ? { missing: stillNeeded(query.have) } : {}),
      })
      .from(recipes)
      .innerJoin(users, eq(users.id, recipes.ownerId))
      .where(where)
      .orderBy(...ordering(sort, query))
      .limit(limit)
      .offset(offset),
    db
      .select({ count: raw<number>`count(*)::int` })
      .from(recipes)
      .where(where),
  ]);

  const total = counted?.count ?? 0;
  const parents = await forkParentsOf(
    db,
    rows.map((row) => row.recipe),
  );
  return {
    recipes: rows.map((row) => ({
      ...serializeRecipeSummary(row.recipe, parents),
      owner: row.owner,
      ...('missing' in row ? { missing: row.missing } : {}),
    })),
    total,
    sort,
    nextOffset: offset + rows.length < total ? offset + rows.length : null,
  };
}

/**
 * The tag cloud. Counts come from the same denormalized array the cards read,
 * so browsing by tag never parses YAML either.
 */
export async function listTags(db: Db, limit = 40) {
  const tag = raw<string>`unnest(${recipes.tagsCache})`;
  return db
    .select({ tag, count: raw<number>`count(*)::int` })
    .from(recipes)
    .where(indexed)
    .groupBy(tag)
    .orderBy(raw`count(*) desc`, asc(tag))
    .limit(Math.min(Math.max(limit, 1), 200));
}
