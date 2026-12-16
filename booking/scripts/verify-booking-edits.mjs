import assert from "node:assert/strict";

export function auditCatalog(template) {
  const rows = [
    ["blue_print", "The Blue Print", 35000, 80, {kind: "bundle", is_photo: true, is_iguide: true}],
    ["social_media_special", "Social Media Special", 60000, 120, {kind: "bundle", is_photo: true, is_iguide: true, is_aerial: true, is_video: true}],
    ["residential_photography", "Residential Photography", 20000, 45, {is_photo: true}],
    ["aerial_photography", "Aerial Photography", 20000, 60, {is_photo: true, is_aerial: true}],
    ["iguide_measurements", "iGuide + Measurements", 20000, 30, {is_iguide: true}],
    ["aerial_add_on", "Drone photos", 10000, 30, {kind: "addon", is_aerial: true, exclude_has_aerial: true, require_has_media: true}],
  ];
  return rows.map(([slug, name, price_cents, duration_minutes, flags], index) => ({
    ...template, slug, name, price_cents, duration_minutes, is_video: false, ...flags,
    id: `00000000-0000-4000-8000-00000000011${index}`, display_order: index + 2,
    sqft_pricing_enabled: flags.kind === "bundle", included_sqft: 2500,
    overage_increment_sqft: 500, overage_price_cents: 4000,
    video_overage_price_cents: flags.is_video ? 5000 : 0,
  }));
}

export async function checkWizardEdits(page, origin) {
  const button = name => page.getByRole("button", {name, exact: typeof name === "string"});
  const field = name => page.locator(`[name="${name}"]`);
  const summary = page.getByRole("region", {name: "Booking selection"});
  const query = () => new URL(page.url()).searchParams;
  const heading = async text => {
    await page.getByRole("heading", {level: 1, name: text}).waitFor();
    assert.equal(await page.locator("h1:visible").count(), 1);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const robots = await page.locator('meta[name=robots]').first().getAttribute("content");
    assert.match(robots, /noindex/);
  };
  const chooseTime = async () => {
    await page.waitForURL(/\/book\/schedule/);
    await heading("Date & time");
    assert.equal(query().has("slot"), false);
    await button(/— \d+ available times?/).first().click();
    await button(/ at .*\(America\/Toronto\)/).first().click();
    await page.waitForURL(/\/book\/confirm/);
    await heading("Your shoot");
    assert.match(await page.locator("body").innerText(), /Eastern time/);
  };

  await page.goto(origin + "/book/success?address=FAKE&when=tomorrow&manage=FAKE");
  await heading("Check your booking status");
  assert.doesNotMatch(await page.locator("body").innerText(), /FAKE|Booking confirmed|on the calendar|on the way/i);

  await page.goto(origin + "/book");
  assert.equal(await page.locator('link[rel=canonical]').first().getAttribute("href"), "https://pixelblastermedia.com/book");
  assert.doesNotMatch(await page.locator('meta[name=robots]').first().getAttribute("content"), /noindex/);
  await button(/Build a custom order/).click();
  await button("Add service: Residential Photography").click();
  await page.waitForTimeout(150);
  await button("Add service: Aerial Photography").click();
  assert.equal(query().get("services"), "residential_photography,aerial_photography");
  await summary.getByRole("link", {name:"Continue"}).click();
  await heading("The listing");
  assert.equal(query().get("services"), "residential_photography,aerial_photography");
  await page.goBack();
  await summary.waitFor();
  assert.equal(query().get("services"), "residential_photography,aerial_photography");
  assert.match(await summary.innerText(), /\$400/);
  await page.goForward();
  await heading("The listing");
  await page.goBack();
  await page.reload();
  assert.match(await summary.innerText(), /\$400/);
  assert.match(await summary.innerText(), /1h 45min/);
  await button("Added: Aerial Photography (remove service)").click();
  assert.match(await summary.innerText(), /\$200/);
  assert.match(await summary.innerText(), /1h/);
  await button("Add service: iGuide + Measurements").click();
  await button(/Back to packages/).click();
  await button("Choose package: The Blue Print").click();
  assert.equal(query().get("services"), "blue_print");
  await button("À la carte").click();
  assert.equal(await button(/Residential Photography included/).isDisabled(), true);
  assert.match(await summary.innerText(), /\$350/);

  await button("Compare packages").click();
  await page.getByRole("dialog", {name:"Compare packages"}).waitFor();
  await button("Select Social Media Special").click();
  assert.equal(query().get("services"), "social_media_special");
  assert.equal(await button("Selected Social Media Special").getAttribute("aria-pressed"), "true");
  await summary.getByRole("link", {name: "Continue"}).click();
  await heading("The listing");
  await field("address").fill("11 Synthetic Street");
  await field("city").fill("Hamilton");
  await field("sqft").fill("3200");
  await button("Continue").click();
  await chooseTime();
  assert.match(await page.locator("body").innerText(), /\$730/);
  await page.getByRole("link", {name: "Property", exact: true}).click();
  await heading("The listing");
  await field("address").fill("");
  await button("Confirm").press("Enter");
  await page.locator("form").getByRole("alert").waitFor();
  await page.waitForFunction(() => document.activeElement?.getAttribute("name") === "address");
  await field("address").fill("22 Updated Street");
  await field("city").fill("Burlington");
  await field("sqft").fill("1000001");
  await button("Confirm").click();
  await page.getByText("Enter a valid square footage or leave it blank.", {exact:true}).waitFor();
  assert.equal(new URL(page.url()).pathname, "/book/property");
  await field("sqft").fill("2000");
  await button("Confirm").press("Enter");
  await chooseTime();
  const review = await page.locator("body").innerText();
  assert.match(review, /22 Updated Street/);
  assert.match(review, /Burlington/);
  assert.match(review, /\$600/);
  assert.doesNotMatch(review, /11 Synthetic Street|\$730/);
  await page.getByRole("link", {name: "Property", exact: true}).click();
  await field("sqft").fill("2501");
  await button("When").click();
  await chooseTime();
  assert.match(await page.locator("body").innerText(), /\$690/);

  await page.goto(origin + "/book/property?org=pixelblastermedia&services=blue_print");
  await heading("The listing");
  await field("address").fill("33 Synthetic Street");
  await field("city").fill("Hamilton");
  await field("sqft").fill("3200");
  await page.getByText("Yes, shoot the basement", {exact: true}).click();
  await button("Continue").click();
  await chooseTime();
  assert.match(await page.locator("body").innerText(), /\$430/);
  const fields = {contact_name: "Fixture Buyer", contact_email: "buyer@example.invalid", contact_phone: "555-0123", brokerage: "Fixture Studio", notes: "Please capture the garden"};
  for (const [name, value] of Object.entries(fields)) await field(name).fill(value);
  await field("password").fill("transient-password");
  await button(/Add drone photos/).click();
  await chooseTime();
  assert.match(await page.locator("body").innerText(), /\$530/);
  assert.match(await page.locator("body").innerText(), /125 min/i);
  for (const [name, value] of Object.entries(fields)) assert.equal(await field(name).inputValue(), value, name);
  assert.equal(await field("password").inputValue(), "");
  assert.doesNotMatch(page.url(), /buyer|garden|passw|Synthetic/);
  const persisted = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage, history.state]));
  assert.doesNotMatch(persisted, /buyer@example|capture the garden|transient-password/);
}
