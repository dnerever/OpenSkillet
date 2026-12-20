/**
 * @openskillet/core — pure recipe-document logic.
 *
 * No I/O, no database, no network. Everything here is a pure function over a
 * recipe document, so the parser and the merge engine stay cheap
 * to test and reusable by a future CLI. Keep it that way.
 */

export {
  SCHEMA_VERSION,
  FrontmatterSchema,
  type ParsedFrontmatter,
  RecipeParseError,
  type Position,
  type RecipeIssue,
  parseRecipe,
  safeParseRecipe,
  type ParseResult,
  serializeRecipe,
  normalizeBody,
  parseDuration,
  formatDuration,
  humanizeDuration,
  formatClock,
  normalizeUnit,
  unitSystem,
  unitBase,
  unitRegion,
  prefersFractions,
  type UnitSystem,
  type MeasurementSystem,
  DEFAULT_CONTENT_LICENSE,
  licenseNameFor,
  licenseUrlFor,
  upgradeRecipeFrontmatter,
  upgradeRecipeText,
  SUPPORTED_SCHEMA_VERSIONS,
  type UpgradeResult,
  type Frontmatter,
  type Ingredient,
  type Phase,
  type RecipeDoc,
  type Source,
  type Step,
  type Times,
  type Yield,
} from '@openskillet/format';
export { hashContent, hashRecipe } from './hash.ts';
export { deriveSteps, countSteps } from './steps.ts';
export {
  diffText,
  diffHunks,
  diffRecipes,
  summarizeDiff,
  hydration,
  scaleFactor,
  isUnchanged,
  type LineChange,
  type SemanticChange,
  type IngredientField,
} from './diff.ts';
export { describeChange, isHeadline } from './describe-change.ts';
export {
  mergeDocuments,
  containsConflictMarkers,
  CONFLICT_START,
  CONFLICT_DIVIDER,
  CONFLICT_END,
  type MergeKind,
  type MergeLabels,
  type MergeOutcome,
  type ConflictHunk,
} from './merge.ts';
export { mergeBase, ancestorsOf, isAncestor, type VersionNode } from './ancestry.ts';
export {
  scaleRecipe,
  scaleFrontmatter,
  scaleToYield,
  scaleToIngredient,
  yieldFactor,
  ingredientFactor,
  scalableIngredients,
  formatQuantity,
  formatUnit,
} from './scale.ts';
export {
  detectSystem,
  convertQuantity,
  convertIngredient,
  convertFrontmatter,
  convertRecipe,
  expressBaseAmount,
  roundQuantity,
} from './convert.ts';
export { findTimers, splitOnTimers, type StepTimer, type StepSegment } from './timers.ts';
export { findQuantities, restateQuantity, type StepQuantity } from './quantities.ts';
export {
  buildShoppingList,
  mergeShoppingItems,
  formatShoppingList,
  formatShoppingItem,
  type ShoppingAmount,
  type ShoppingItem,
} from './shopping.ts';
