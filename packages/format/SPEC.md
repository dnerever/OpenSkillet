# OpenRecipe document format

OpenRecipe is a YAML frontmatter and Markdown body document. It is
language-neutral and may be consumed by any implementation.

## Document structure

A document starts with `---`, followed by YAML frontmatter, a closing `---`,
and optionally Markdown body text. The closing delimiter may also be `...`.
Line endings are normalized to LF. UTF-8 byte order marks are ignored.

```yaml
---
schema: 1
title: Example
ingredients:
  - { qty: 100, unit: g, item: flour }
---
Mix and cook.
```

The body is Markdown. Recipe steps are derived from Markdown, never stored as
separate data. Frontmatter keys are case-sensitive.

## Fields

| Field         | Required | Meaning                                                           |
| ------------- | -------- | ----------------------------------------------------------------- |
| `schema`      | yes      | Integer format version.                                           |
| `title`       | yes      | Trimmed, non-empty recipe title.                                  |
| `description` | no       | Trimmed, non-empty summary.                                       |
| `image`       | no       | HTTPS URL or absolute uploaded image path beginning with `/`.     |
| `yield`       | no       | Object with positive `count` and non-empty `unit`.                |
| `time`        | no       | Object containing `prep`, `active`, `cook`, and/or `total`.       |
| `ingredients` | no       | Ordered array; defaults to empty.                                 |
| `equipment`   | no       | Ordered array of trimmed, non-empty strings.                      |
| `tags`        | no       | Array of trimmed strings; parser lowercases and de-duplicates it. |
| `source`      | no       | Object with optional `url` and `attribution`.                     |
| `license`     | no       | Trimmed, non-empty license identifier or text.                    |

Unknown fields are invalid. Implementations must reject unrecognized keys at
every strict object level.

## Ingredients

An ingredient is a strict object:

- `qty`: finite non-negative number or `null`; `null` means not scalable.
- `unit`: optional normalized unit string.
- `item`: required trimmed, non-empty text.
- `note`: optional trimmed, non-empty text.
- `group`: optional trimmed, non-empty text.

An ingredient with `qty: null` must not have a unit.

## Duration grammar

Duration values may be non-negative numbers or duration strings. Numbers are
minutes. Strings use decimal integer or fractional components with suffixes:

- `ms`, `s`, `min`, `m`, `h`, `d`, optionally separated with spaces
- Combined values such as `1h30m` and `2d 4h`

Parsed durations are integer minutes. `0.5h` is 30 minutes.

## Unit vocabulary

Units are normalized to canonical ASCII strings. Common vocabulary includes:
`g`, `kg`, `mg`, `ml`, `l`, `tsp`, `tbsp`, `cup`, `oz`, `lb`, `fl oz`, `pinch`,
`clove`, `piece`, `can`, `bunch`, `slice`, `package`, `sprig`, `stick`, and
`handful`. Implementations must follow `unit.ts` or an equivalent language
mapping; unknown unit names remain trimmed text but canonical aliases listed
by the reference implementation are normalized.

## Normalization

- Trim text fields.
- Normalize line endings and body trailing/leading spacing with the reference
  body normalizer.
- Lowercase and de-duplicate tags in first-seen order.
- Serialize positive, finite quantities in canonical JSON/YAML form.
- Fixed field order and canonical serialization are used for content hashing.

## Versioning policy

The `schema` field is required. Versions use semantic-version-style compatibility:

- Patch changes alter clarification or fixture text only.
- Minor changes add optional fields or non-meaning-changing transformations.
- Major changes remove fields or change the meaning of existing fields.

A producer may increase a major version only with an explicit upgrade function.
The reference reader upgrades stored documents in memory and does not rewrite
the immutable stored source. It starts from the declared source version and
applies every intermediate registered step to the latest supported version.
Missing upgrade paths fail closed. Unknown or missing versions are invalid.

## Changelog

### v1

- Initial explicit format version.
- YAML frontmatter plus Markdown body.
- Ingredient, yield, time, source, equipment, tags, image, and license fields.
