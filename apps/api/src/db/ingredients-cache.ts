import { parseRecipe, type RecipeDoc } from '@openskillet/format';
import type { Sql } from 'postgres';

/** One line per ingredient, as `ingredients_cache` holds them: the item, no amounts. */
export function ingredientsCacheOf(doc: RecipeDoc): string {
  return doc.frontmatter.ingredients.map((ing) => ing.item).join('\n');
}

/**
 * Fills `ingredients_cache` on rows written before it existed.
 *
 * Run after every migration rather than as a one-off backfill, because a deploy
 * runs migrations and nothing else: a column left empty there would leave every
 * older recipe out of "cook from what you have" until somebody remembered.
 * Only null rows are read, so once they are filled this is one empty query.
 */
export async function fillIngredientsCache(client: Sql): Promise<number> {
  const rows = await client<{ id: string; content: string }[]>`
    select r.id, v.content from recipes r
    join versions v on v.id = r.head_version_id
    where r.ingredients_cache is null`;
  let filled = 0;
  for (const row of rows) {
    let cache = '';
    try {
      cache = ingredientsCacheOf(parseRecipe(row.content));
    } catch {
      // A head that no longer parses has nothing to search by; leave it empty
      // rather than null, so it is not read again on every start.
    }
    await client`update recipes set ingredients_cache = ${cache} where id = ${row.id}`;
    filled++;
  }
  return filled;
}
