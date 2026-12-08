import { expect, test, devices } from '@playwright/test';
import jsQR from 'jsqr';

const capitals = ['القاهرة', 'بغداد', 'دمشق', 'عمّان', 'الرياض', 'الرباط', 'تونس', 'الجزائر', 'بيروت', 'الدوحة'];

test('desktop and phone play a round with three teams and an ability from a scanned LAN QR', async ({ page, browser }, testInfo) => {
  const errors: Error[] = [];
  page.on('pageerror', error => errors.push(error));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(page.getByText('لا توجد أسئلة حاليًا')).toBeVisible();
  // Test-only questions in a temporary database (see playwright.config.ts).
  const imported = await page.request.post('/api/admin/import', { data: { questions: [
    { category: 'اختبار', text: 'عواصم عربية للاختبار', type: 'ranked', criterion: 'ترتيب تجريبي', reason: 'سبب تجريبي', answers: capitals },
    { category: 'اختبار', text: 'سؤال احتياطي للاختبار', type: 'list', answers: capitals.map(name => name + ' 2') }
  ] } });
  expect((await imported.json()).added).toBe(2);
  await page.reload();
  await page.screenshot({ path: testInfo.outputPath('landing.png') });
  await page.getByRole('button', { name: 'مباراة جديدة' }).click();
  await expect(page.getByRole('heading', { name: 'اربط هاتف الحكم' })).toBeVisible();
  const qr = page.getByRole('img', { name: /رمز QR/ });
  await expect(qr).toBeVisible();
  const bitmap = await qr.evaluate((img: HTMLImageElement) => {
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    return { rgba: Array.from(ctx.getImageData(0, 0, canvas.width, canvas.height).data), size: canvas.width };
  });
  const decoded = jsQR(new Uint8ClampedArray(bitmap.rgba), bitmap.size, bitmap.size)?.data;
  expect(decoded).toBe(await page.getByRole('link', { name: 'فتح رابط الحكم' }).getAttribute('href'));
  const phoneUrl = new URL(decoded!);
  expect(phoneUrl.hostname).not.toMatch(/^(localhost|127\.|0\.0\.0\.0$)/);
  await page.getByRole('button', { name: 'إظهار الرمز الخاص للمضيف' }).click();
  const pin = await page.locator('.pin b').innerText();
  await page.getByRole('button', { name: 'إخفاء الرمز الخاص' }).click();

  const { defaultBrowserType: _browserType, ...phoneOptions } = devices['iPhone 13'];
  const phoneContext = await browser.newContext(phoneOptions);
  try {
    const phone = await phoneContext.newPage();
    phone.on('pageerror', error => errors.push(error));
    await phone.goto(phoneUrl.href);
    await phone.getByLabel('رمز الاقتران الخاص').fill(pin);
    await phone.getByRole('button', { name: 'ربط الهاتف' }).click();
    await expect(page.getByText('الحكم متصل')).toBeVisible();
    expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(phoneOptions.viewport.width);
    await phone.getByRole('button', { name: 'زيادة عدد الفرق' }).click();
    await phone.getByLabel('عدد الجولات', { exact: true }).fill('1');
    await phone.getByRole('button', { name: 'بدء المباراة' }).click();
    await phone.getByLabel(/تغيير السؤال/).selectOption({ label: 'عواصم عربية للاختبار' });
    await phone.getByRole('button', { name: /بدء الجولة/ }).click();
    const board = page.locator('.board');
    await expect(page.locator('.answer-row')).toHaveCount(10);
    await expect(board).not.toContainText('القاهرة');
    expect(await page.content()).not.toContain('بغداد');

    // One tap reveals the answer, adds points and passes the turn.
    await phone.getByRole('button', { name: /القاهرة/ }).click();
    await expect(board).toContainText('القاهرة');
    await expect(page.locator('.stage-side .score.team-0 .score-value bdi')).toHaveText('100');
    await expect(page.locator('.stage-side .score.current')).toContainText('الفريق الثاني');
    await phone.getByRole('button', { name: /غلط/ }).click();
    await expect(page.locator('.wrong-flash')).toBeVisible();
    await expect(page.locator('.stage-side .score.current')).toContainText('الفريق الثالث');
    await expect(page.locator('.answer-row.revealed')).toHaveCount(1);

    // هات جوابين for the third team: the turn stays after the first correct answer.
    await phone.getByRole('button', { name: /هات جوابين/ }).click();
    await phone.getByRole('button', { name: 'تفعيل' }).click();
    await expect(page.locator('.ability-banner')).toContainText('0 / 2');
    await phone.getByRole('button', { name: /بغداد/ }).click();
    await expect(page.locator('.ability-banner')).toContainText('1 / 2');
    await expect(page.locator('.stage-side .score.current')).toContainText('الفريق الثالث');
    await expect(phone.getByRole('button', { name: /هات جوابين/ })).toBeDisabled();

    await page.setViewportSize({ width: 1920, height: 1080 });
    const footer = await page.locator('.stage-footer').boundingBox();
    expect(footer!.y + footer!.height).toBeLessThanOrEqual(1080);
    await page.screenshot({ path: testInfo.outputPath('stage.png') });
    await phone.screenshot({ path: testInfo.outputPath('judge.png'), fullPage: true });

    // Reconnect after reload, then undo the last move.
    await phone.reload();
    await expect(phone.getByRole('button', { name: /القاهرة/ })).toBeDisabled();
    await phone.getByRole('button', { name: /تراجع/ }).click();
    await expect(page.locator('.answer-row.revealed')).toHaveCount(1);
    await expect(page.locator('.ability-banner')).toContainText('0 / 2');

    await phone.getByRole('button', { name: 'إنهاء الجولة' }).click();
    await phone.getByRole('button', { name: 'تأكيد' }).click();
    await expect(page.locator('.answer-row.revealed')).toHaveCount(10);
    await phone.getByRole('button', { name: 'عرض النتيجة النهائية' }).click();
    await expect(page.getByRole('heading', { name: 'الفائز: الفريق الأول' })).toBeVisible();

    // Re-pairing revokes the old phone.
    await page.getByRole('button', { name: 'إدارة اقتران الحكم' }).click();
    await page.getByRole('button', { name: 'إلغاء وصول الهاتف وإعادة الاقتران' }).click();
    await page.getByRole('button', { name: 'تأكيد' }).click();
    await expect(phone.getByRole('heading', { name: 'أُلغيت صلاحية الهاتف' })).toBeVisible();
    await page.getByRole('button', { name: 'إظهار الرمز الخاص للمضيف' }).click();
    const newPin = await page.locator('.pin b').innerText();
    const newUrl = await page.getByRole('link', { name: 'فتح رابط الحكم' }).getAttribute('href');
    await phone.goto(newUrl!);
    await phone.getByLabel('رمز الاقتران الخاص').fill(newPin);
    await phone.getByRole('button', { name: 'ربط الهاتف' }).click();
    await expect(phone.getByRole('heading', { name: 'الفائز: الفريق الأول' })).toBeVisible();

    // The admin panel shows the question as used and the match in the archive.
    await page.goto('/admin');
    await page.getByLabel('الحالة').selectOption('used');
    await expect(page.locator('.data-table')).toContainText('عواصم عربية للاختبار');
    await page.getByRole('tab', { name: 'أرشيف المباريات' }).click();
    await expect(page.locator('.data-table')).toContainText('منتهية');
    await page.screenshot({ path: testInfo.outputPath('admin.png') });
    expect(errors).toEqual([]);
  } finally {
    await phoneContext.close();
  }
});
