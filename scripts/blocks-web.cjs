// The web half of scripts/blocks-check.sh: each fixture chat's page at phone size, full length.
const { chromium, devices } = require('playwright');
const [base, token, dir, ...ids] = process.argv.slice(2);
(async () => {
  const b = await chromium.launch();
  // A tall window: the page scrolls inside its own box, so a full-page shot alone would stop at the fold.
  const ctx = await b.newContext({
    ...devices['iPhone 13'],
    viewport: { width: 390, height: 3200 },
    ignoreHTTPSErrors: true,
  });
  const p = await ctx.newPage();
  for (const [n, id] of ids.entries()) {
    await p.goto(`${base}/chat/${id}#app=1&theme=light&t=${encodeURIComponent(token)}`);
    await p.waitForTimeout(5000);
    // Open what the iPhone check opens: the details and the check's right answer.
    for (const t of ['Why it works', 'Jupiter'])
      await p
        .getByText(t, { exact: true })
        .first()
        .click({ timeout: 1000 })
        .catch(() => {});
    await p.screenshot({ path: `${dir}/${n + 1}.png` });
  }
  await b.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
