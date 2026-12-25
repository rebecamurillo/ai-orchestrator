import { expect, type Locator, type Page } from '@playwright/test';

/**
 * Shared locators for the `run-detail-*` specs revised onto `/runs/{id}` (story 7,
 * 2026-12-14): the request in Now replaces the old stop body, its choices the old signal
 * buttons and their inline confirms.
 */

export const runPageUrl = (runId: string): string => `/runs/${runId}`;

/** Opens the run page and waits for the island's first detail read to render. */
export async function openRunPage(page: Page, runId: string): Promise<void> {
  await page.goto(runPageUrl(runId));
  await expect(page.getByTestId('run-page')).toBeVisible();
}

export const requestForm = (page: Page): Locator => page.locator('#request');

/** The request's card for one signal kind, found by its radio's value. */
export const choice = (page: Page, kind: string): Locator =>
  page.locator(`#request input[name="request-choice"][value="${kind}"]`);

export const choiceCard = (page: Page, kind: string): Locator =>
  page
    .locator('#request .rp-choice-card')
    .filter({ has: page.locator(`input[name="request-choice"][value="${kind}"]`) });

export const sendAnswer = (page: Page): Locator =>
  requestForm(page).getByRole('button', { name: /^Send answer/ });

export const cancelRun = (page: Page): Locator => page.getByRole('button', { name: 'Cancel run…' });

export const pauseButton = (page: Page): Locator =>
  page.getByRole('region', { name: 'State' }).getByRole('button', { name: 'Pause' });
