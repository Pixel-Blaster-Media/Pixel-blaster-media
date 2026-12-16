import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadSource } from './helpers/source-module.mjs';
import {galleryDependencies} from './helpers/website-gallery-source.mjs';

const quote = loadSource('lib/booking/quote.ts');
const wizard = loadSource('lib/booking/wizard-state.ts');
const groups = loadSource('lib/booking/catalog-sample-groups.ts');
const description = loadSource('app/book/_components/package-description.ts');
const Total = loadSource('app/book/_components/BookingTotalBar.tsx', {
    '../_editorial/OrderCover': {default: () => null},
  'next/link': { default: ({ prefetch, ...props }) => React.createElement('a', props) },
  '@/lib/booking/quote': quote, 'react/jsx-runtime': jsxRuntime, react: React,
}).default;
const item = (extra = {}) => ({
  id: 'bundle', slug: 'bundle', name: 'Test package', kind: 'bundle', description: '',
  duration_minutes: 120, price_cents: 60000, sqft_pricing_enabled: false,
  is_photo: true, is_video: true, is_iguide: true, is_aerial: false,
  video_overage_threshold_sqft: 2500, video_overage_price_cents: 5000,
  examples: [], ...extra,
});
const sample = (extra = {}) => ({
  id: 'video', title: 'Film example', kind: 'video', sample_group_key: null,
  sample_group_label: null, external_url: null,
  embed_url: 'https://player.example.invalid/existing-video', ...extra,
});
const Query = React.createContext(null);
const Picker = loadSource('app/book/_components/PackageAccordion.tsx', {
  '../_editorial/Picker': loadSource('app/book/_editorial/Picker.tsx', {
    react: React, 'react/jsx-runtime': jsxRuntime,
    './Icon': loadSource('app/book/_editorial/Icon.tsx', {'react/jsx-runtime': jsxRuntime}),
    './cards.json': {default: JSON.parse(readFileSync(new URL('../app/book/_editorial/cards.json', import.meta.url), 'utf8'))},
    '@/lib/booking/quote': quote, '@/lib/booking/catalog-rules': loadSource('lib/booking/catalog-rules.ts'),
  }),
  ...galleryDependencies,
  react: React, 'react/jsx-runtime': jsxRuntime,
  'next/navigation': {useRouter: () => ({replace() { throw Error('render must not change selection'); }}), useSearchParams: () => React.useContext(Query)},
  '@/lib/booking/quote': quote, '@/lib/booking/wizard-state': wizard,
  '@/lib/booking/catalog-sample-groups': groups,
  '@/lib/booking/catalog-sample-viewer': loadSource('lib/booking/catalog-sample-viewer.ts'),
  '@/lib/booking/catalog-rules': loadSource('lib/booking/catalog-rules.ts'),
  './BookingTotalBar': {default: Total}, './package-description': description,
}).default;
const render = (bundles, extra = {}) => {
  const {selectedSlugs = ["bundle"], selectedAddOnSlugs = [], ...props} = extra;
  const value = new URLSearchParams({services: selectedSlugs.join(","), add_ons: selectedAddOnSlugs.join(",")});
  return renderToStaticMarkup(React.createElement(Query.Provider, {value}, React.createElement(Picker, {
    bundles, aLaCarte: [], addons: [], squareFootage: null, ...props,
  })));
};

test('details keep every catalog inclusion, including lines beyond the former eight-line limit', () => {
  const lines = Array.from({length: 12}, (_, i) => `Inclusion ${i + 1}`);
  const html = render([item({description: lines.join('\n')})]);
  for (const line of lines) assert.ok(html.includes(`<span>${line}</span>`), line);
  assert.match(html, /<details class="booking-refresh-details booking-refresh-details-desktop" open="">/);
  assert.match(html, /<details class="booking-refresh-details booking-refresh-details-mobile">/);
  assert.doesNotMatch(html, /<details class="booking-refresh-examples"[^>]*\bopen(?:\s|=|>)/);
  assert.doesNotMatch(html, /<article[^>]*tabindex|<iframe|<img/);
});

test('each existing sample opens unchanged in a separate tab with descriptive accessible text', () => {
  const html = render([item({examples: [sample(), sample({id:'tour',title:'Tour example',kind:'interactive',embed_url:null,external_url:'https://example.invalid/tour?view=2'})]})]);
  assert.match(html, /href="https:\/\/player.example.invalid\/existing-video" target="_blank" rel="noopener noreferrer"/);
  assert.match(html, /Film example — Video for Test package \(opens in a new tab\)/);
  assert.match(html, /Tour example — iGUIDE for Test package \(opens in a new tab\)/);
  assert.match(html, /Watch sample/);
  assert.match(html, /Explore iGUIDE/);
  assert.match(html, /aria-hidden="true">▶/);
  assert.doesNotMatch(html, /<iframe|<dialog[^>]*\bopen=/);
});

test('Cloudflare videos offer an on-site dialog without loading a player before interaction', () => {
  const src = 'https://customer-example.cloudflarestream.com/ae26683a8919895dabdb9b102e5679d3/iframe';
  const html = render([item({examples: [sample({embed_url:src,orientation:'portrait'})]})]);
  assert.match(html, /<button[^>]*aria-haspopup="dialog"[^>]*aria-label="Watch sample: Film example — Video for Test package \(opens video player\)"/);
  assert.match(html, /<dialog[^>]*aria-labelledby=/);
  assert.doesNotMatch(html, /<iframe|<dialog[^>]*\bopen=|cloudflarestream\.com|opens in a new tab/);
});

test('only exact Cloudflare Stream embed URLs can enter the on-site player', () => {
  for (const embed_url of [
    'https://customer-example.cloudflarestream.com.attacker.invalid/ae26683a8919895dabdb9b102e5679d3/iframe',
    'https://customer-example.cloudflarestream.com/ae26683a8919895dabdb9b102e5679d3/iframe?redirect=elsewhere',
    'https://customer-example.cloudflarestream.com/not-a-video/iframe',
  ]) {
    const html = render([item({examples:[sample({embed_url})]})]);
    assert.doesNotMatch(html, /aria-haspopup="dialog"/);
    assert.doesNotMatch(html, /<iframe/);
  }
});

test('only package details default open on desktop; mobile, services, add-ons and examples stay closed', () => {
  const html = render([item()], {
    aLaCarte: [item({id: 'service', slug: 'service', kind: 'a_la_carte'})],
    addons: [item({id: 'addon', slug: 'addon', kind: 'addon'})],
  });
  const disclosures = [...html.matchAll(/<details([^>]*)><summary><span>([^<]+)<\/span>/g)]
    .map(([, attributes, label]) => ({label, open: /\bopen=""/.test(attributes)}));
  assert.deepEqual(disclosures.filter(row => row.label.endsWith('details')), [
    {label: 'Package details', open: true},
    {label: 'Package details', open: false},
    {label: 'Service details', open: false},
    {label: 'Add-on details', open: false},
  ]);
  assert.ok(disclosures.filter(row => row.label === 'View examples').every(row => !row.open));
});

test('missing and unsafe sample destinations never become invented or active links', () => {
  const html = render([item({examples: [
    sample({id:'js',external_url:'javascript:alert(1)'}),
    sample({id:'data',external_url:'data:text/html,test'}),
    sample({id:'http',external_url:'http://example.invalid/'}),
    sample({id:'credentials',external_url:'https://user:password@example.invalid/'}),
    sample({id:'broken',external_url:'not a URL'}),
  ]})]);
  assert.match(html, /No example yet/);
  assert.equal((html.match(/target="_blank"/g) ?? []).length, 0);
  assert.doesNotMatch(html, /javascript:|data:text|user:password|href="#"/);
});

test('multiple samples retain individual titles and custom service groups', () => {
  const html = render([item({examples: [sample(),sample({id:'second',title:'Second film'}),sample({id:'details',title:'Detail photos example',kind:'link',sample_group_key:'custom_details',sample_group_label:'Detail photos',external_url:'https://example.invalid/details'})]})]);
  // CSS exposes one native viewport variant; both retain the configured links.
  assert.equal((html.match(/target="_blank"/g) ?? []).length, 6);
  assert.match(html, />Film example<\/span>/);
  assert.match(html, />Second film<\/span>/);
  assert.match(html, /Detail photos/);
});

test('selection footer waits for a service and uses the shared multiselect quote and once-only basement time', () => {
  const props = {items:[item(),item({id:'video',slug:'video',name:'Video',duration_minutes:60,price_cents:32500})],selectedSlugs:[],selectedAddOnSlugs:[],squareFootage:2501,includeBasement:true,href:'/book/property?services=bundle,video',selectionSummary:true};
  const empty = renderToStaticMarkup(React.createElement(Total,props));
  assert.match(empty, /Choose your services/);
  assert.match(empty, /<button[^>]*disabled/);
  assert.doesNotMatch(empty, /<a /);
  const selected = renderToStaticMarkup(React.createElement(Total,{...props,selectedSlugs:['bundle','video','bundle']}));
  assert.match(selected, /\$1025/);
  assert.match(selected, /3h 15min/);
  assert.equal((selected.match(/Includes 15 minutes for the finished basement/g)??[]).length,1);
  assert.match(selected, /aria-live="polite" aria-atomic="true"/);
  assert.match(selected, /Test package \+\$50 \(Video \+\$50\.00 once\), Video \+\$50 \(Video \+\$50\.00 once\)/);
  assert.match(selected, /href="\/book\/property\?services=bundle,video"/);
});

function visibleActionNames(markup) {
  markup = markup.replace(/<dialog\b[^>]*>[\s\S]*?<\/dialog>/g, '');
  return [...markup.matchAll(/<(button|a)\b([^>]*)>([\s\S]*?)<\/\1>/g)]
    .map((match) => ({
      visible: match[3].replace(/<([a-z]+)[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/\1>/g, '').replace(/<[^>]+>/g, '').trim(),
      name: match[2].match(/aria-label="([^"]+)"/)?.[1],
    })).filter((control) => control.name);
}

test('selected and unselected package/service/add-on names preserve the entire visible action', () => {
  for (const selected of [false, true]) {
    const html = render([item()], {
      selectedSlugs: selected ? ['bundle','service'] : [],
      selectedAddOnSlugs: selected ? ['addon'] : [],
      aLaCarte:[item({id:'service',slug:'service',name:'Individual service',kind:'a_la_carte'})],
      addons:[item({id:'addon',slug:'addon',name:'Extra service',kind:'addon'})],
    });
    const names = visibleActionNames(html);
    assert.equal(names.length,3);
    for (const control of names) assert.ok(control.name.startsWith(control.visible), JSON.stringify(control));
    assert.ok(names.some(control => control.visible === (selected ? 'Added' : 'Add service')));
    assert.ok(names.some(control => control.visible === (selected ? 'Added' : 'Add to booking')));
    if (selected) assert.ok(names.some(control => /remove service/.test(control.name)));
  }
});

test('single and multiple video, link and tour example names start with their visible labels', () => {
  for (const examples of [
    [sample()],
    [sample({kind:'interactive',external_url:'https://example.invalid/tour'})],
    [sample({kind:'link',external_url:'https://example.invalid/photos',sample_group_key:'photos',sample_group_label:'Photos'})],
    [sample(),sample({id:'second',title:'Second film'})],
  ]) {
    const names = visibleActionNames(render([item({examples})]));
    for (const control of names) assert.ok(control.name.startsWith(control.visible), JSON.stringify(control));
  }
});

test('direct photo examples become labelled lazy thumbnails; other photo links remain external',()=>{
 const html=render([item({examples:[sample({id:'photo',title:'Living room',kind:'link',sample_group_key:'photos',sample_group_label:'Photos',external_url:'https://samples.example.invalid/room.JPG',embed_url:null}),sample({id:'album',title:'External album',kind:'link',sample_group_key:'photos',sample_group_label:'Photos',external_url:'https://samples.example.invalid/album',embed_url:null})]})]);
 assert.match(html,/Enlarge Living room — Photos for Test package \(opens photo gallery\)/);
 assert.match(html,/<img[^>]*loading="lazy"[^>]*referrerPolicy="no-referrer"/);
 assert.match(html,/href="https:\/\/samples.example.invalid\/album" target="_blank" rel="noopener noreferrer"/);
 assert.doesNotMatch(html,/<iframe|<dialog[^>]*\bopen=/);
});
test('recognized configured iGUIDE links offer an on-site tour without preloading a provider',()=>{
 const html=render([item({examples:[sample({id:'tour',title:'Floor plan',kind:'interactive',embed_url:'https://youriguide.com/existing_tour?pano=5',external_url:'https://youriguide.com/existing_tour?pano=5'})]})]);
 assert.match(html,/opens iGUIDE tour/);
 assert.doesNotMatch(html,/<iframe|youriguide\.com/);
});

test('editorial picker uses live prices, actual package keys and the shared cart', () => {
  const slugs = ['blue_print','social_media_special','social_media_plus','ultimate','signature_property_campaign'];
  const packages = slugs.map((slug, index) => item({slug,id:slug,name:slug,price_cents: (551+index)*100}));
  const html = render(packages, {editorial:true, selectedSlugs:['social_media_plus'], aLaCarte:[item({kind:'a_la_carte',slug:'tour'})]});
  assert.equal(new Set([...html.matchAll(/<img[^>]+src="(\/book\/editorial\/[^"]+)"/g)].map(m => m[1])).size,5);
  for(let i=0;i<5;i++)assert.ok(html.includes('$'+(551+i)));
  assert.match(html,/Selected social_media_plus/);
  assert.match(html,/Build a custom order/);
  assert.match(html,/Compare packages/);
  assert.match(html,/\/book\/property\?services=social_media_plus/);
});
