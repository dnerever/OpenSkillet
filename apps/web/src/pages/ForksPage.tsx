import { diffRecipes, summarizeDiff } from '@openskillet/core';
import { parseRecipe } from '@openskillet/format';
import { useQuery } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { DiffView } from '../components/DiffView.tsx';
import { LoadFailure, Loading, NO_SUCH_RECIPE } from '../components/LoadState.tsx';
import { RecipeCard } from '../components/RecipeCard.tsx';
import { RecipeCrumb, useRecipeTitle } from '../components/RecipeCrumb.tsx';
import { fetchForks, fetchRecipe } from '../lib/api.ts';
import { useTitle } from '../lib/use-title.ts';

/**
 * Ancestry downward. The list is filtered on the server to what this viewer may
 * see, so a private fork is absent rather than redacted — see §5.1 rule 7.
 */
type Address = { handle: string; slug: string };

/**
 * Every change a fork made, not the card's first two, in the words History
 * uses for a version. Worked out here from the two recipes, since both are
 * ones this reader can already open.
 */
function ForkComparison({ original, fork }: { original: Address; fork: Address }) {
  const before = useQuery({
    queryKey: ['recipe', original.handle, original.slug],
    queryFn: () => fetchRecipe(original.handle, original.slug),
  });
  const after = useQuery({
    queryKey: ['recipe', fork.handle, fork.slug],
    queryFn: () => fetchRecipe(fork.handle, fork.slug),
  });

  if (before.error || after.error) {
    return (
      <LoadFailure error={before.error ?? after.error} missing="That fork is no longer here." />
    );
  }
  if (!before.data || !after.data) return <Loading shape="text" />;

  const beforeDoc = parseRecipe(before.data.content);
  const afterDoc = parseRecipe(after.data.content);
  const semantic = summarizeDiff(diffRecipes(beforeDoc, afterDoc), beforeDoc, afterDoc);

  return (
    <section className="panel" aria-live="polite">
      <h2>@{fork.handle}’s copy, against the original</h2>
      <DiffView semantic={semantic} identical={semantic.length === 0} />
    </section>
  );
}

export function ForksPage() {
  const { handle, slug } = useParams({ from: '/$handle/$slug/forks' });

  const { data, isPending, error } = useQuery({
    queryKey: ['forks', handle, slug],
    queryFn: () => fetchForks(handle, slug),
    retry: false,
  });
  useTitle(`Forks · ${useRecipeTitle(handle, slug) ?? slug}`);
  const [comparing, setComparing] = useState<{ handle: string; slug: string } | null>(null);

  if (isPending) return <Loading />;

  if (error) return <LoadFailure error={error} missing={NO_SUCH_RECIPE} />;

  return (
    <section>
      <RecipeCrumb handle={handle} slug={slug} />
      <h1>Forks</h1>

      {data.forks.length === 0 ? (
        <p className="lede">
          Nobody has forked this yet. Forking copies it into your own catalog, where you can change
          it without touching the original.
        </p>
      ) : (
        <>
          <p className="lede">
            {data.forks.length === 1
              ? 'One cook has made their own copy of this recipe.'
              : `${data.forks.length} cooks have made their own copies of this recipe.`}{' '}
            Each one says how it differs from the original.
          </p>
          <ul className="cards">
            {data.forks.map((fork) => (
              <RecipeCard
                key={`${fork.owner.handle}/${fork.slug}`}
                recipe={fork}
                handle={fork.owner.handle}
                changes={{ lines: fork.changes, count: fork.changeCount }}
                action={
                  fork.changeCount > 0 && (
                    <button
                      type="button"
                      className="linkish"
                      aria-expanded={
                        comparing?.handle === fork.owner.handle && comparing.slug === fork.slug
                      }
                      onClick={() =>
                        setComparing((was) =>
                          was?.handle === fork.owner.handle && was.slug === fork.slug
                            ? null
                            : { handle: fork.owner.handle, slug: fork.slug },
                        )
                      }
                    >
                      Compare
                    </button>
                  )
                }
              />
            ))}
          </ul>
          {comparing && <ForkComparison original={{ handle, slug }} fork={comparing} />}
        </>
      )}
    </section>
  );
}
