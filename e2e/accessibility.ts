import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

export async function checkAccessibility(page: Page, name: string): Promise<void> {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();

  const details = violations
    .map((violation) => {
      const nodes = violation.nodes
        .map((node) => `  ${node.target.join(', ')}: ${node.failureSummary?.trim() ?? ''}`)
        .join('\n');
      return `${violation.id} (${violation.impact}): ${violation.help}\n${nodes}`;
    })
    .join('\n');

  expect(violations, `${name} has WCAG accessibility violations:\n${details}`).toHaveLength(0);
}
