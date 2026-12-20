import { useMutation } from '@tanstack/react-query';
import { Navigate, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { Loading } from '../components/LoadState.tsx';
import { RecipeEditor } from '../components/RecipeEditor.tsx';
import { RestoredDraft } from '../components/RestoredDraft.tsx';
import {
  ApiError,
  createRecipe,
  importRecipeFromUrl,
  type RecipeIssueWire,
  type Visibility,
} from '../lib/api.ts';
import { BLANK_SOURCE } from '../lib/recipe-draft.ts';
import { loadSavedDraft, useDraftAutosave } from '../lib/saved-draft.ts';
import { STARTER_RECIPE } from '../lib/starter-recipe.ts';
import { useLeaveGuard } from '../lib/use-leave-guard.tsx';
import { useCurrentUser } from '../lib/session.ts';
import { useTitle } from '../lib/use-title.ts';
import { useFeedback } from '../components/Feedback.tsx';

function toSafeExternalHttpUrl(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (trimmed === '') return undefined;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    // Invalid URL; fall through to undefined.
  }

  return undefined;
}

export function NewRecipePage() {
  useTitle('New recipe');
  const { user, isPending } = useCurrentUser();
  const [mode, setMode] = useState<'write' | 'import'>('write');

  if (isPending) return <Loading />;

  // Straight to the form, saying why, rather than a page that only links to it.
  // `replace`, so Back from sign-in returns to wherever "Write" was pressed.
  if (!user) {
    return <Navigate to="/signin" search={{ redirect: '/new', reason: 'write' }} replace />;
  }

  return (
    <section>
      <h1>New recipe</h1>
      <p className="lede">
        {mode === 'write'
          ? 'Write it down the way you’d tell a friend: what goes in, then what to do.'
          : "Paste a link to a recipe someone else published, and we'll read it off the page."}
      </p>

      <div className="segmented" role="group" aria-label="How to add a recipe">
        <button
          type="button"
          className={mode === 'write' ? 'on' : ''}
          onClick={() => setMode('write')}
        >
          Write it
        </button>
        <button
          type="button"
          className={mode === 'import' ? 'on' : ''}
          onClick={() => setMode('import')}
        >
          Import from a URL
        </button>
      </div>

      {mode === 'write' ? <WriteForm userId={user.id} /> : <ImportForm />}
    </section>
  );
}

/** Neither is worth keeping: one is empty and the other is our example. */
const PRISTINE = [BLANK_SOURCE, STARTER_RECIPE];

function WriteForm({ userId }: { userId: string }) {
  const navigate = useNavigate();
  const { announce } = useFeedback();
  // Per account, so a shared computer does not hand one cook's draft to the next.
  const draftKey = `new:${userId}`;
  const [restored, setRestored] = useState(() => loadSavedDraft(draftKey, 'new'));
  const [content, setContent] = useState(restored?.content ?? BLANK_SOURCE);
  const autosave = useDraftAutosave({ key: draftKey, base: 'new', content, pristine: PRISTINE });
  const allowLeave = useLeaveGuard(
    !PRISTINE.includes(content),
    'This recipe isn’t published yet. Leave anyway? A copy stays in this browser.',
  );
  const [slug, setSlug] = useState('');
  const [visibility, setVisibility] = useState<Visibility>('public');
  const [serverIssues, setServerIssues] = useState<RecipeIssueWire[] | undefined>();

  const mutation = useMutation({
    mutationFn: () =>
      createRecipe({
        content,
        ...(slug.trim() ? { slug: slug.trim() } : {}),
        visibility,
      }),
    onSuccess: (data) => {
      autosave.finish();
      allowLeave();
      announce('Published.');
      void navigate({
        to: '/$handle/$slug',
        params: { handle: data.recipe.owner.handle, slug: data.recipe.slug },
      });
    },
    onError: (err) => {
      setServerIssues(err instanceof ApiError ? err.issues : undefined);
    },
  });

  return (
    <>
      {restored && (
        <RestoredDraft
          draft={restored}
          what="a recipe you hadn’t published"
          onDiscard={() => {
            autosave.discard();
            setRestored(null);
            setContent(BLANK_SOURCE);
          }}
        />
      )}
      <RecipeEditor value={content} onChange={setContent} serverIssues={serverIssues} fresh />

      <div className="publish">
        <label>
          Slug <span className="hint">optional, we’ll take it from the title</span>
          <input
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            placeholder="my-first-loaf"
            autoComplete="off"
          />
        </label>

        <VisibilityFieldset value={visibility} onChange={setVisibility} />

        <div className="row">
          <button type="button" onClick={() => mutation.mutate()} disabled={mutation.isPending}>
            {mutation.isPending ? 'Publishing…' : 'Publish recipe'}
          </button>
        </div>

        {mutation.isError && !serverIssues && <p className="bad">{mutation.error.message}</p>}
        {serverIssues && (
          <p className="bad">The server rejected this recipe. See the issues above.</p>
        )}
      </div>
    </>
  );
}

/** Fetches a draft first; saving is a separate action after review. */
function ImportForm() {
  const navigate = useNavigate();
  const [url, setUrl] = useState('');
  const [content, setContent] = useState('');
  const safeSourceUrl = toSafeExternalHttpUrl(url);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [hasImportRights, setHasImportRights] = useState(false);
  const [visibility, setVisibility] = useState<Visibility>('private');
  const [serverIssues, setServerIssues] = useState<RecipeIssueWire[] | undefined>();
  const allowLeave = useLeaveGuard(
    content !== '',
    'This imported recipe has not been saved. Leave anyway?',
  );

  const importMutation = useMutation({
    mutationFn: () => importRecipeFromUrl({ url: url.trim() }),
    onSuccess: (data) => {
      setContent(data.content);
      setWarnings(data.warnings);
      setHasImportRights(false);
      setServerIssues(undefined);
    },
  });
  const saveMutation = useMutation({
    mutationFn: () => createRecipe({ content, visibility }),
    onSuccess: (data) => {
      allowLeave();
      void navigate({
        to: '/$handle/$slug',
        params: { handle: data.recipe.owner.handle, slug: data.recipe.slug },
      });
    },
    onError: (err) => setServerIssues(err instanceof ApiError ? err.issues : undefined),
  });

  return (
    <div className="publish">
      <label>
        Recipe URL
        <input
          type="url"
          inputMode="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://example.com/some-recipe"
          autoComplete="off"
        />
      </label>

      <div className="row">
        <button
          type="button"
          onClick={() => importMutation.mutate()}
          disabled={importMutation.isPending || url.trim() === ''}
        >
          {importMutation.isPending ? 'Reading page…' : content ? 'Import again' : 'Read recipe'}
        </button>
      </div>

      {importMutation.isError && <p className="bad">{importMutation.error.message}</p>}

      {content && (
        <>
          <aside className="panel" aria-label="Recipe import notice">
            <p>
              <strong>Review before saving.</strong> Importing does not grant permission to copy or
              share someone else’s work. Only import this recipe if you have the right to do so.
              Your draft will not be published automatically.
            </p>
            {warnings.length > 0 && <p className="hint">Please check: {warnings.join('; ')}.</p>}
            <p className="muted">
              Source:{' '}
              {safeSourceUrl ? (
                <a href={safeSourceUrl} rel="noreferrer noopener" target="_blank">
                  {url}
                </a>
              ) : (
                <span>{url}</span>
              )}
            </p>
          </aside>

          <RecipeEditor value={content} onChange={setContent} serverIssues={serverIssues} />

          <label>
            <input
              type="checkbox"
              checked={hasImportRights}
              onChange={(event) => setHasImportRights(event.target.checked)}
            />{' '}
            I have the right to import this recipe.
          </label>

          <VisibilityFieldset value={visibility} onChange={setVisibility} />
          <div className="row">
            <button
              type="button"
              onClick={() => saveMutation.mutate()}
              disabled={!hasImportRights || saveMutation.isPending || content.trim() === ''}
            >
              {saveMutation.isPending
                ? 'Saving…'
                : visibility === 'public'
                  ? 'Publish recipe'
                  : 'Save privately'}
            </button>
          </div>

          {saveMutation.isError && !serverIssues && (
            <p className="bad">{saveMutation.error.message}</p>
          )}
          {serverIssues && (
            <p className="bad">The server rejected this recipe. See the issues above.</p>
          )}
        </>
      )}
    </div>
  );
}

function VisibilityFieldset(props: { value: Visibility; onChange: (v: Visibility) => void }) {
  return (
    <fieldset className="vis">
      <legend>Who can see this?</legend>
      {(['public', 'private'] as const).map((v) => (
        <label key={v} className="radio">
          <input
            type="radio"
            name="visibility"
            value={v}
            checked={props.value === v}
            onChange={() => props.onChange(v)}
          />
          <span>
            <strong>{v === 'public' ? 'Public' : 'Private'}</strong>
            <em>{v === 'public' ? 'Anyone can read and fork it' : 'Only you'}</em>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
