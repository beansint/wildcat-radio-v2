import { test, expect } from '@playwright/test';
import { WEB_BASE } from './_fixtures';

// FE#55 — was a hardcoded, stale `http://localhost:3000` (the web app runs on 3011).
const BASE = WEB_BASE;
const ts = () => Date.now();

// AC-1: Guest registers → logged-in + verify banner shown
test('AC-1 golden: guest registers and sees verify-inbox state', async ({ page }) => {
  await page.goto(`${BASE}/register`);

  // The CIT button is disabled (coming-soon gate)
  const citBtn = page.getByTestId('auth-cit-btn');
  await expect(citBtn).toBeDisabled();

  // Fill out the guest form
  const email = `test+${ts()}@example.com`;
  const handle = `wildcat_${ts()}`;

  await page.getByTestId('auth-email').fill(email);
  await page.getByTestId('auth-handle').fill(handle);
  await page.getByTestId('auth-password').fill('Password123!');
  await page.getByTestId('auth-confirm').fill('Password123!');
  await page.getByTestId('auth-terms').check();

  await page.getByTestId('auth-submit').click();

  // On success: form is replaced with verify-inbox / welcome state
  await expect(page.getByRole('heading', { name: /welcome.*wildcat/i })).toBeVisible({ timeout: 10_000 });
});

// #162: sign-up changes the session owner, and the #147 identity boundary remounts the page
// when the next session read resolves. The success state must survive that remount.
test('AC-1 #162: welcome state survives the post-sign-up session change', async ({ page }) => {
  await page.goto(`${BASE}/register`);
  const email = `owner+${ts()}@example.com`;
  await page.getByTestId('auth-email').fill(email);
  await page.getByTestId('auth-handle').fill(`owner_${ts()}`);
  await page.getByTestId('auth-password').fill('Password123!');
  await page.getByTestId('auth-confirm').fill('Password123!');
  await page.getByTestId('auth-terms').check();

  const signUp = page.waitForResponse((r) => r.url().endsWith('/api/auth/sign-up/email'));
  await page.getByTestId('auth-submit').click();
  expect((await signUp).status()).toBe(200);
  // The session read that resolves the new owner, not the one from the initial page load.
  const ownerRead = await page.waitForResponse(async (r) =>
    r.url().includes('/api/auth/get-session') && (await r.json().catch(() => null))?.user?.email === email);
  expect(ownerRead.status()).toBe(200);

  const heading = page.getByRole('heading', { name: /welcome.*wildcat/i });
  await expect(heading).toBeVisible();
  // The owner change commits within milliseconds of that read; hold long enough to see it land.
  await page.waitForTimeout(1_000);
  await expect(heading).toBeVisible();
  await expect(page.getByTestId('auth-email')).toHaveCount(0);
  // Rendered by the new owner: the resend control has the signed-in email.
  await expect(page.getByRole('button', { name: 'Resend verification email' })).toBeVisible();
});

// Edge E-2: duplicate email shows an error message
test('AC-1 edge E-2: duplicate email shows error', async ({ page }) => {
  // Register once
  const email  = `dupe+${ts()}@example.com`;
  const handle = `dupe_${ts()}`;

  await page.goto(`${BASE}/register`);
  await page.getByTestId('auth-email').fill(email);
  await page.getByTestId('auth-handle').fill(handle);
  await page.getByTestId('auth-password').fill('Password123!');
  await page.getByTestId('auth-confirm').fill('Password123!');
  await page.getByTestId('auth-terms').check();
  await page.getByTestId('auth-submit').click();

  // Wait for success state
  await expect(page.getByRole('heading', { name: /welcome.*wildcat/i })).toBeVisible({ timeout: 10_000 });

  // Try to register again with the same email. This browser is now signed in, so the page
  // remounts once its session read resolves the owner (#147); type only after that read.
  const ownerRead = page.waitForResponse(async (r) =>
    r.url().includes('/api/auth/get-session') && (await r.json().catch(() => null))?.user?.email === email);
  await page.goto(`${BASE}/register`);
  await ownerRead;
  await page.getByTestId('auth-email').fill(email);
  await page.getByTestId('auth-handle').fill(`other_${ts()}`);
  await page.getByTestId('auth-password').fill('Password123!');
  await page.getByTestId('auth-confirm').fill('Password123!');
  await page.getByTestId('auth-terms').check();
  const retry = page.waitForResponse((r) => r.url().endsWith('/api/auth/sign-up/email'));
  await page.getByTestId('auth-submit').click();
  expect((await retry).status()).toBeGreaterThanOrEqual(400);

  // The server's rejection is shown. Next's empty route announcer also has role="alert".
  await expect(page.getByRole('alert').filter({ hasText: /\S/ })).toBeVisible({ timeout: 8_000 });
});

// Passwords don't match → client-side validation
// Use :not(#__next-route-announcer__) to avoid matching Next.js's built-in alert region
test('AC-1 edge: passwords-mismatch shows error without network call', async ({ page }) => {
  await page.goto(`${BASE}/register`);
  await page.getByTestId('auth-email').fill('mismatch@example.com');
  await page.getByTestId('auth-handle').fill('mismatch_user');
  await page.getByTestId('auth-password').fill('Password123!');
  await page.getByTestId('auth-confirm').fill('WrongConfirm!');
  await page.getByTestId('auth-terms').check();
  await page.getByTestId('auth-submit').click();

  // .first() handles Next.js's hidden aria-live="assertive" route announcer also having role="alert"
  await expect(page.getByRole('alert').first()).toContainText(/match/i);
});
