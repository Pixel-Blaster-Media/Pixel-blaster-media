import { videoFiles, player, beforeVideos } from "./helpers/video-delivery-boundary.mjs";
import { floorPlanFiles, panelFile, beforeFloorPlans } from "./helpers/floor-plan-boundary.mjs";
import { beforeQuickBooks, quickBooksPaths } from "./helpers/quickbooks-boundary.mjs";
import { beforeBetaOnboarding, betaOnboardingPaths } from "./helpers/beta-onboarding-boundary.mjs";
import { beforeShootReview, shootReviewPaths } from "./helpers/shoot-review-boundary.mjs";
import { lightroomPaths, newLightroomFiles } from "./helpers/lightroom-cloud-boundary.mjs";
import { studioSettingsPaths } from "./helpers/studio-settings-boundary.mjs";
import { beforeStudioLists } from "./helpers/studio-lists.mjs";
import {beforeListingPreview, previewComponents, newPreviews} from "./helpers/listing-preview-boundary.mjs";
import {beforeIGuideRecovery, recoveryComponents} from "./helpers/iguide-recovery-boundary.mjs";
import {beforeWorkflow,workflowComponents,beforeDelivery,deliveryComponents} from "./helpers/listing-delivery-boundary.mjs";
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import {beforeIGuideUpload,uploadComponents} from './helpers/iguide-upload-ui-boundary.mjs';
import {beforeBookingDesignUi,bookingDesignUiPaths} from './helpers/booking-design-ui-boundary.mjs';
import {beforeFinalsUi} from './helpers/photo-finals-ui-boundary.mjs';
import {beforeBookingAuditUi,bookingAuditUiPaths} from './helpers/booking-audit-ui-boundary.mjs';
import {beforeStudioWorkspace,studioWorkspacePaths} from './helpers/studio-workspace-boundary.mjs';
import {beforeCustomerBookingNoticeUi,customerBookingNoticeUiPaths} from './helpers/customer-booking-notice-ui-boundary.mjs';
import {beforeWebsiteGalleryUi,websiteGalleryUiPaths} from './helpers/website-gallery-ui-boundary.mjs';
import { accessChanges, beforeAccessUi, beforeDecemberBookingUi, themeChanges, beforeThemeUi } from './helpers/booking-december-ui-boundary.mjs';
const base = '3039dbc357f78b3c9a97d5dbe1d5c0c54785f85f';
test("video delivery changes are isolated from the pre-video Booking UI", () => {
  const cwd = new URL("..", import.meta.url);
  assert.deepEqual([...videoFiles].sort(), [
    "app/admin/bookings/[id]/MediaWorkflow.tsx",
    "app/admin/bookings/[id]/VideoLinksSection.tsx",
    "app/admin/bookings/[id]/page.tsx",
    "app/listings/[slug]/page.tsx",
    "components/media/DeliveryView.tsx",
    player,
    "components/media/Videos.module.css",
  ]);
  for (const path of videoFiles) {
    const source = readFileSync(new URL(path, cwd), "utf8");
    assert.notEqual(beforeVideos(path, source), source, path);
  }
});
test("private 3D plans change only the booking screen, its media panel and the new controls", () => {
  const cwd = new URL("..", import.meta.url);
  assert.deepEqual([...floorPlanFiles].sort(), ["app/admin/bookings/[id]/MediaWorkflow.tsx", "app/admin/bookings/[id]/page.tsx", panelFile]);
  for (const path of floorPlanFiles) {
    const source = readFileSync(new URL(path, cwd), "utf8");
    assert.notEqual(beforeFloorPlans(path, source), source);
  }
});
test("QuickBooks changes are pinned against the pre-integration release", () => {
  const cwd = new URL("..", import.meta.url);
  for (const path of quickBooksPaths) {
    const source = readFileSync(new URL(path, cwd), "utf8");
    const prior = beforeQuickBooks(path, source);
    assert.notEqual(prior, source, path);
    if (path === "app/portal/invoices/[bookingId]/page.tsx") assert.equal(prior, "");
    else assert.ok(prior.length > 0, path);
  }
});
test("beta invitation changes preserve the earlier settings and presentation snapshots", () => {
  const cwd = new URL("..", import.meta.url);
  for (const path of betaOnboardingPaths) {
    const prior = beforeBetaOnboarding(path, beforeQuickBooks(path, readFileSync(new URL(path, cwd), "utf8")));
    if (path === "app/beta/help/page.tsx") {
      assert.equal(prior, "");
    } else if (studioSettingsPaths.includes(path)) {
      beforeListingPreview(path);
    } else {
      assert.equal(prior, execFileSync("git", ["show", base + ":booking/" + path], { cwd, encoding: "utf8" }), path);
    }
  }
});
test("shoot review preserves the preceding release and isolates the arrow tool", () => {
  for (const file of shootReviewPaths) {
    const prior = beforeShootReview(file, beforeQuickBooks(file, readFileSync(new URL("../" + file, import.meta.url), "utf8")));
    if (file === "tests/shoot/Markup.tsx") assert.equal(prior, "");
    else assert.ok(prior.length, file);
  }
});
test("only the scoped Lightroom UI changes are present", () => {
  for (const path of newLightroomFiles) assert.ok(lightroomPaths.includes(path), path);
  for (const path of lightroomPaths) beforeListingPreview(path);
});
test("studio settings changes match the scoped source snapshot", () => {
  for (const path of studioSettingsPaths) beforeListingPreview(path);
});
const read = p => beforeCustomerBookingNoticeUi(p,beforeWebsiteGalleryUi(p,beforeDecemberBookingUi(p,beforeIGuideUpload(p,beforeIGuideRecovery(p)))));
test('listing viewers and staging surfaces match the reviewed source', () => {
  for (const path of newPreviews) assert.ok(previewComponents.includes(path), path);
  for (const path of previewComponents) beforeListingPreview(path);
});
test('iGUIDE directory and recovery screens preserve the reviewed source changes', () => {
  for (const path of recoveryComponents) beforeIGuideRecovery(path);
});
test('booking upload controls match the exact functional change', () => {
  for (const path of uploadComponents) read(path);
});
test('the new delivery components match the reviewed listing slice',()=>{
  for (const path of deliveryComponents)beforeDelivery(path,beforeIGuideRecovery(path));
});
test('delivery workflow preserves its own source boundary',()=>{
  for (const path of workflowComponents) beforeWorkflow(path,beforeIGuideRecovery(path));
});
const changes = {
  'app/admin/bookings/[id]/BookingWorkspaceTabs.tsx': [['precision-panel ', ''], ['precision-shoot-tabs ', '']],
  'app/admin/bookings/[id]/MediaWorkflow.tsx': [['precision-shoot-planned ', '']],
  'app/admin/calendar/CalendarWeekView.tsx': [
    ['precision-panel ', ''],
    ['precision-calendar-event ', ''],
    ['precision-calendar-block ', ''],
    ['precision-calendar-drag ', ''],
    ['    case "confirmed":\n      return "precision-calendar-confirmed border-[#8ba98f] bg-[#dce9dc] text-realtor-text hover:bg-[#d2e1d2]";\n', ''],
  ],
  'app/admin/bookings/[id]/page.tsx': [
    ['precision-job-status ', ''],
    ['precision-shoot-workspace ', ''],
    ['precision-shoot-heading ', ''],
    ['precision-shoot-summary ', ''],
    ['precision-shoot-panel ', ''],
    ['Review delivery', 'Send delivery'],
  ],
  'app/admin/bookings/[id]/ListingWebsiteSection.tsx': [['precision-template-caption ', '']],
  'app/book/_components/BookingTotalBar.tsx': [['precision-panel ', '']],
  'app/book/layout.tsx': [['pixel-app-skin ', '']],
  'app/layout.tsx': [['import "./precision-skin.css";\n', ''], ['        data-pixel-default-palette={!user || user.organizationId === DEFAULT_ORGANIZATION_ID ? true : undefined}\n', '']],
  'app/admin/layout.tsx': [['pixel-app-skin ', ''], ['      data-pixel-default-palette={admin.organizationId === DEFAULT_ORGANIZATION_ID ? true : undefined}\n', '']],
  'app/portal/layout.tsx': [['pixel-app-skin ', ''], ['      data-pixel-default-palette={user.organizationId === DEFAULT_ORGANIZATION_ID ? true : undefined}\n', '']],
  'app/book/_components/BookingBrandHeader.tsx': [[' data-pixel-default-palette={organization.id === DEFAULT_ORGANIZATION_ID ? true : undefined}', '']],
};
const identityImport = 'import { DEFAULT_ORGANIZATION_ID } from "@/lib/organizations/default";\n';
changes['app/layout.tsx'].push(['import DownloadSessionBoundary from "./DownloadSessionBoundary";\n',''],["        <DownloadSessionBoundary enabled={process.env.PHOTO_FINALS_RESUMABLE_ENABLED === '1'} />\n",''],[' data-pixel-logout','']);
test('logout form lifecycle markers preserve the exact previous presentation',()=>{
 for(const file of ['app/_components/SiteHeaderMobileMenu.tsx','app/auth/no-workspace/page.tsx'])assert.equal(read(file).replace(' data-pixel-logout',''),execFileSync('git',['show',`ee376dac2e4cfe6eb23a52aa1f61611d3c083442:booking/${file}`],{cwd:new URL('..',import.meta.url),encoding:'utf8'}));
});
for (const file of ['app/layout.tsx', 'app/admin/layout.tsx', 'app/portal/layout.tsx', 'app/book/_components/BookingBrandHeader.tsx']) changes[file].push([identityImport, '']);
test('shared theme preserves every other byte of the released components', () => {
  const cwd = new URL('..', import.meta.url);
  for (const file of Object.keys(themeChanges)) {
    assert.equal(beforeThemeUi(file, readFileSync(new URL(file, cwd), 'utf8')),
      execFileSync('git', ['show', `0b34d9727a402720d9ccf96c4b1e2f8bd5c36363:booking/${file}`], {cwd, encoding:'utf8'}), file);
  }
});
test('booking access changes preserve every other byte from the published release', () => {
  const cwd = new URL('..', import.meta.url);
  for (const file of Object.keys(accessChanges)) {
    assert.equal(beforeAccessUi(file,readFileSync(new URL(file,cwd),'utf8')),
      execFileSync('git',['show',`ee62ee5c5f8da0359f3956476a21ee2bb791ab91:booking/${file}`],{cwd,encoding:'utf8'}),file);
  }
});
test('phone requests preserve every other byte of the realtor search and profile list', () => {
  const file = 'app/admin/realtors/page.tsx';
  const cwd = new URL('..', import.meta.url);
  let source = beforeStudioLists(file, readFileSync(new URL(file, cwd), 'utf8'));
  const delta = JSON.parse(readFileSync(new URL('./helpers/realtor-phone-inbox-ui-delta.json', import.meta.url), 'utf8'));
  for (const [addition, previous] of delta) {
    assert.equal(source.split(addition).length, 2);
    source = source.replace(addition, () => previous);
  }
  assert.equal(source, execFileSync('git',['show','9e1cdbf3331e5a2f6993ea419b093c968710bcdf:booking/'+file],{cwd,encoding:'utf8'}));
});
test('historical skin changes remain exact after bounded finals UI and OTP lifecycle slices', () => {
  const cwd = new URL('..', import.meta.url);
  const files = execFileSync('git', ['diff', '--name-only', base, '--', '*.tsx'], { cwd, encoding: 'utf8' }).trim().split('\n');
  // Finals UI and ConfirmForm's separately tested OTP lifecycle fix are not
  // part of the earlier presentation-only release.
  const presentationFiles = files.map(f => f.replace(/^booking\//, ''))
    .filter(f => f !== panelFile)
    .filter(f => f !== player && f !== "app/admin/bookings/[id]/VideoLinksSection.tsx")
    // Only the three billing-only screens pinned above have no older UI guard.
    .filter(f => !["app/admin/bookings/[id]/InvoiceSection.tsx", "app/admin/settings/integrations/ItemPicker.tsx",
      "app/portal/invoices/[bookingId]/page.tsx"].includes(f) || !quickBooksPaths.includes(f))
    // Each invitation surface is compared with its pre-beta version above.
    .filter(f => !betaOnboardingPaths.includes(f) || Object.hasOwn(changes, f))
    .filter(f => !["app/portal/[propertyId]/CopyLinkButton.tsx", "tests/shoot/Markup.tsx", "app/listings/[slug]/page.tsx"].includes(f) || !shootReviewPaths.includes(f))
    .filter(f => !newLightroomFiles.includes(f))
    .filter(f => !studioSettingsPaths.includes(f) || Object.hasOwn(changes, f))
    // Only the newly themed surfaces verified against the release above.
    .filter(f => !Object.hasOwn(themeChanges, f) || Object.hasOwn(changes, f))
    // The booking upload and setup controls have a separate exact source check above.
    .filter(f => !newPreviews.includes(f))
    .filter(f => !['app/admin/iguide/TourDirectory.tsx', 'app/admin/iguide/page.tsx'].includes(f))
    .filter(f => !uploadComponents.includes(f))
    .filter(f => !deliveryComponents.includes(f))
    .filter(f => !workflowComponents.includes(f) || Object.hasOwn(changes,f))
    // The editorial catalogue has separate interaction and pricing checks.
    .filter(f => !['Icon','Picker','Masthead','OrderCover'].some(name => f === 'app/book/_editorial/' + name + '.tsx'))
    // New sign-in controls and the exact auth changes checked above.
    .filter(f => !['app/book/confirm/ReturningClient.tsx', 'app/auth/password-updated/BookingNotice.tsx'].includes(f))
    .filter(f => !f.startsWith('app/auth/') || !Object.hasOwn(accessChanges, f))
    // Verified fallback and in-memory contact provider have independent behavior coverage.
    .filter(f => !['app/book/success/page.tsx', 'app/book/_components/BookingContact.tsx'].includes(f))
    // New functional gallery viewer has dedicated URL, validation and browser coverage.
    .filter(f => f !== 'components/WebsiteGalleryDialog.tsx')
    // The new photo editor is exercised by the Listing Studio component and HTTP tests.
    .filter(f => !['components/media/PhotoStudio.tsx', 'components/media/StageRoom.tsx'].includes(f))
    // Retired components are outside the old skin only while absent.
    .filter(f => !['app/start/StartCompanyForm.tsx', 'app/auth/oauth/OAuthButtons.tsx', 'app/admin/AdminBottomNav.tsx'].includes(f)
      || existsSync(new URL(f, cwd)))
    .filter(f => !['app/admin/VendorFields.tsx','app/admin/bookings/[id]/VendorInvites.tsx','app/admin/calendar/page.tsx'].includes(f))
    .filter(f => !customerBookingNoticeUiPaths.includes(f))
    // The resumable uploader is a new functional component, covered by its
    // dedicated lifecycle, route, protocol and real browser mock regressions.
    .filter(f => f !== 'app/admin/settings/pricing/CatalogVideoUploader.tsx')
    // The one-operation support page is a separately tested functional action;
    // its authentication, zero-byte request and retry/redaction boundaries are covered.
    .filter(f => !['app/admin/settings/pricing/upload-preparation/page.tsx',
      'app/admin/settings/pricing/upload-preparation/PreparationCheck.tsx'].includes(f))
    .filter(f=>!studioWorkspacePaths.includes(f) || Object.hasOwn(changes,f))
    .filter(f=>!bookingAuditUiPaths.includes(f) || Object.hasOwn(changes,f))
    .filter(f=>!bookingDesignUiPaths.includes(f) || Object.hasOwn(changes,f))
    // Admin phone review has its own exact page comparison and separate action tests.
    .filter(f => !['app/admin/realtors/page.tsx', 'app/admin/realtors/PhoneRequests.tsx'].includes(f))
    // New account management and the separately pinned admin contact description.
    .filter(f => !['app/portal/account/page.tsx', 'app/portal/account/ContactForm.tsx',
      'app/admin/realtors/RealtorProfileCard.tsx'].includes(f))
    // Listing cards now use the rebooking form, checked against the pre-maintenance release.
    .filter(f => f !== 'app/portal/page.tsx')
    .filter(f=>!['app/DownloadSessionBoundary.tsx','app/_components/SiteHeaderMobileMenu.tsx','app/auth/no-workspace/page.tsx','app/admin/bookings/[id]/LifecycleNotices.tsx','app/portal/book/RebookForm.tsx'].includes(f))
    .filter(f => !['app/portal/[propertyId]/page.tsx', 'components/media/PhotoFinalsWorkspace.tsx', 'components/media/ResumableDownload.tsx', 'components/media/FinalsGallery.tsx', 'components/media/FinalsNavigationOwner.tsx', 'app/book/confirm/ConfirmForm.tsx'].includes(f));
  assert.deepEqual(presentationFiles.sort(), Object.keys(changes).sort());
  for (const [file, replacements] of Object.entries(changes)) {
    let candidate = beforeFinalsUi(file,beforeBookingAuditUi(file,beforeBookingDesignUi(file,beforeStudioWorkspace(file,read(file)))));
    for (const [addition, removal] of replacements) {
      assert.ok(candidate.includes(addition), `Exact allowed addition missing: ${file}: ${addition}`);
      candidate = candidate.replaceAll(addition, removal);
    }
    assert.equal(candidate, execFileSync('git', ['show', `${base}:booking/${file}`], { cwd, encoding: 'utf8' }), file);
  }
});

test('website gallery integration preserves every other released editor and booking byte',()=>{
 for(const file of websiteGalleryUiPaths) assert.equal(
  beforeWebsiteGalleryUi(file,beforeDecemberBookingUi(file,readFileSync(new URL(`../${file}`,import.meta.url),'utf8'))),
  execFileSync('git',['show',`c23e96dbd71ed2ac8ff71fe01c90b09f6ba71c1b:booking/${file}`],{cwd:new URL('..',import.meta.url),encoding:'utf8'}),file);
});
test('functional booking audit UI slice preserves every other byte at the canonical source snapshot',()=>{
 for(const file of bookingAuditUiPaths) assert.equal(
  beforeBookingAuditUi(file,beforeBookingDesignUi(file,beforeStudioWorkspace(file,read(file)))),
  execFileSync('git',['show',`6346036961d38b4e9a0792f4fbc18519a4df4981:booking/${file}`],{cwd:new URL('..',import.meta.url),encoding:'utf8'}),file);
});
test('portal changes preserve the earlier finals handoff after the bounded private rebooking fix',()=>{
 const file='app/portal/[propertyId]/page.tsx';
 assert.equal(beforeFinalsUi(file,beforeBookingAuditUi(file,beforeBookingDesignUi(file,beforeStudioWorkspace(file,read(file))))),execFileSync('git',['show',`87caa61815dd9ca8db5f84c41d8615b4b8a7a210:booking/${file}`],{cwd:new URL('..',import.meta.url),encoding:'utf8'}));
});
test('default palette identity never falls back from failed brand loading', () => {
  for (const file of ['app/layout.tsx', 'app/admin/layout.tsx', 'app/portal/layout.tsx', 'app/book/_components/BookingBrandHeader.tsx']) {
    const markers = [...read(file).matchAll(/data-pixel-default-palette=\{([^}]+)\}/g)];
    assert.equal(markers.length, 1, file);
    assert.match(markers[0][1], /=== DEFAULT_ORGANIZATION_ID \? true : undefined$/);
    assert.doesNotMatch(markers[0][1], /brand|primaryColor|name|slug/);
  }
});

test('booking design presentation preserves the exact released source outside its reviewed UI slice',()=>{
 for(const file of bookingDesignUiPaths) assert.equal(
  beforeBookingDesignUi(file,beforeStudioWorkspace(file,read(file))),
  execFileSync('git',['show',`203f138d9f4347e1c201b18082d2cea61a72ce3f:booking/${file}`],{cwd:new URL('..',import.meta.url),encoding:'utf8'}),file);
});

// The notice feature is a bounded functional slice; all other UI bytes still
// compare against the exact marketing-launch baseline and older design guards.
test('notice controls preserve the released UI outside their exact functional hunks',()=>{
 for(const file of customerBookingNoticeUiPaths.filter(f=>!f.endsWith('BookingNoticeEditor.tsx'))) {
  assert.equal(read(file),execFileSync('git',['show',`148c38ab01ad3151062eebfc31385d40067b2795:booking/${file}`],{cwd:new URL('..',import.meta.url),encoding:'utf8'}),file);
 }
});
