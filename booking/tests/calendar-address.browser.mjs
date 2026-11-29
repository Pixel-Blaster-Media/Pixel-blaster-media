// Exercise the actual shoot card -> quick view -> save -> refresh -> directions.
// External boundaries are in memory; no real booking, invite, maps key or mail.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {expect} from 'playwright/test';
const root=fileURLToPath(new URL('../',import.meta.url)), require=createRequire(import.meta.url);
require('tsx/cjs');
const config=require('../tailwind.config.ts').default;
config.content=[root+'app/**/*.{ts,tsx}'];
const css=(await require('postcss')([require('tailwindcss')(config)]).process(readFileSync(root+'app/globals.css','utf8'),{from:root+'app/globals.css'})).css;
const bundle=await build({stdin:{resolveDir:root,loader:'tsx',contents:`
 import React from 'react';import {createRoot} from 'react-dom/client';import Calendar from './app/admin/calendar/CalendarWeekView';
 const root=createRoot(document.getElementById('root'));
 window.repaint=()=>root.render(<Calendar days={window.days} items={[window.item]} catalogItems={[]} navigation={{search:'',previousHref:'#',nextHref:'#',todayHref:'#',weekValue:null,clearSearchHref:null}} calendarMenu={null}/>);
 window.repaint();`},bundle:true,write:false,jsx:'automatic',format:'iife',platform:'browser',
 define:{'process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY':JSON.stringify('AIza'+'0'.repeat(30))},tsconfig:root+'tsconfig.json',
 plugins:[{name:'in-memory-only',setup(b){
 b.onResolve({filter:/^next\/|\/actions$/},a=>({path:a.path,namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},a=>({resolveDir:root,contents:a.path==='next/link'
 ?'import React from "react";export default ({children,...p})=>React.createElement("a",p,children)'
 :`export const useRouter=()=>({refresh:()=>window.repaint()});
 export const updateBookingAddressFromCalendar=async(id,form)=>window.save(id,Object.fromEntries(form));
 const denied=()=>{throw Error("Unrelated action")};
 export const updateBookingServicesFromCalendar=denied,addCalendarBlock=denied,deleteCalendarBlock=denied,updateCalendarBlock=denied,createAdminShoot=denied,moveCalendarBlock=denied,rescheduleCalendarShoot=denied,searchRealtors=denied;`}));
 }}]});
function days(start){return Array.from({length:7},(_,i)=>{const d=new Date(start+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+i);const key=d.toISOString().slice(0,10);return {key,dateInput:key,label:key,shortLabel:['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][i],enabled:true,workStartMinutes:540,workEndMinutes:1020};});}
const address={street_address:'17 Fixture Road',unit_number:'403',city:'Burlington',province:'ON',postal_code:'L7R 1A1'};
const item={id:'synthetic-shoot',kind:'booking',title:address.street_address,subtitle:'Test shoot',startsAt:'2026-11-29T15:00:00Z',endsAt:'2026-11-29T16:00:00Z',localDate:'2026-11-29',href:'/fixture',bookingDetails:{address,lifecycleVersion:3,fullAddress:'17 Fixture Road, Unit 403, Burlington, ON, L7R 1A1',selectedCatalogItemIds:[],lineSnapshots:[],services:['Photo'],addOns:[],realtorName:'Fixture',realtorEmail:'',realtorNotificationsSuppressed:true}};
const browser=await chromium.launch({headless:true});
try {for(const width of [1280,390]){
 const page=await browser.newPage({viewport:{width,height:900},timezoneId:'America/Toronto'});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>{
   const url=new URL(r.request().url());
   // Intercept every synthetic Places request locally; do not send a real query.
   if(url.origin==='https://places.googleapis.com'){
     const route=url.pathname;
     if(route.endsWith(':autocomplete')){
       const input=r.request().postDataJSON().input;
       const number=input.startsWith('71')?'71':'17';
       return r.fulfill({json:{suggestions:[{placePrediction:{placeId:number,text:{text:number+' Fixture Road, Burlington'}}}]}});
     }
     return r.fulfill({json:{addressComponents:[['street_number',route.split('/').at(-1)],['route','Fixture Road'],
       ['locality','Burlington'],['administrative_area_level_1','ON'],['postal_code','L7R 1A1']]
       .map(([type,text])=>({types:[type],longText:text,shortText:text}))}});
   }
   if(url.origin!=='http://localhost'||r.request().method()!=='GET'){errors.push('Unexpected request');return r.abort();}
   if(url.pathname==='/api/admin/calendar/week'){const w=url.searchParams.get('week');return r.fulfill({json:{weekStart:w,days:days(w),items:[]}});}
   return r.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width"><div id="root"></div>'});
 });
 await page.goto('http://localhost/admin/calendar');
 await page.clock.setFixedTime(new Date('2026-11-29T15:00:00Z'));
 await page.evaluate(({fixture,columns})=>{
   window.item=fixture;window.days=columns;window.calls=[];
   window.save=(id,fields)=>{
     window.calls.push({id,fields});const {admin_request_id,lifecycle_version,...address}=fields;
     if(lifecycle_version!=='3')throw Error('Wrong version');
     const fullAddress=[address.street_address,'Unit '+address.unit_number,address.city,address.province,address.postal_code].join(', ');
     window.item={...window.item,title:address.street_address,bookingDetails:{...window.item.bookingDetails,lifecycleVersion:4,address,fullAddress}};
     return {ok:true,lifecycleVersion:4};
   };
 },{fixture:item,columns:days('2026-11-29')});
 await page.addStyleTag({content:css});await page.addScriptTag({content:bundle.outputFiles[0].text});
 const open=title=>page.getByText(title,{exact:true}).filter({visible:true}).first().click();
 await open('17 Fixture Road');
 const dialog=page.getByRole('dialog'), edit=dialog.getByRole('button',{name:'Edit address'});
 await edit.click();
 const form=dialog.getByRole('form',{name:'Edit shoot address'});
 await expect(form.getByLabel('Unit / suite')).toHaveValue('403');
 await form.getByLabel('Unit / suite').fill('999');
 await form.getByRole('button',{name:'Cancel'}).click();await edit.click();
 await expect(form.getByLabel('Unit / suite')).toHaveValue('403');
 const pick=async number=>{
   await form.getByRole('combobox').fill(number+' Fixture');
   await form.getByRole('button',{name:number+' Fixture Road, Burlington'}).click();
   await expect(form.getByRole('combobox')).toHaveValue(number+' Fixture Road');
 };
 await pick('17');await expect(form.getByLabel('Unit / suite')).toHaveValue('403');
 await pick('71');await expect(form.getByLabel('Unit / suite')).toHaveValue('');
 await form.getByLabel('Unit / suite').fill('503');
 await form.getByRole('button',{name:'Save address'}).click();
 await expect(dialog).toHaveCount(0);await open('71 Fixture Road');
 const expected='71 Fixture Road, Unit 503, Burlington, ON, L7R 1A1';
 await expect(dialog.getByText(expected,{exact:true})).toBeVisible();
 await expect(dialog.getByRole('link',{name:'Directions'})).toHaveAttribute('href','https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(expected));
 const calls=await page.evaluate(()=>window.calls);assert.equal(calls.length,1);assert.equal(calls[0].id,'synthetic-shoot');
 assert.deepEqual(Object.keys(calls[0].fields).sort(),['street_address','unit_number','city','province','postal_code','admin_request_id','lifecycle_version'].sort());
 assert.deepEqual(errors,[]);await page.close();console.log('PASS: calendar address editor '+width+'px');
}} finally {await browser.close();}
