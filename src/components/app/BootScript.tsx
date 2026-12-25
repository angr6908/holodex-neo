"use client";

import { useEffect } from "react";

import { CHANNELS_VIEW_KEY } from "@/lib/channels-view";
import {
  APP_BOOT_COOKIE,
  BOOT_SETTING_KEYS,
  FAVORITE_HEARTS_STYLE_ID,
  HOME_STATE_COOKIE,
  MULTIVIEW_STORAGE_KEY,
} from "@/lib/cookie-codec";
import { DEFAULT_THEME_COLOR } from "@/lib/themes";
import { NO_TOP_NAV_PATTERN } from "@/lib/top-nav";

// Minified theme-palette injector — must stay in sync with buildThemeCss() in themes.ts.
// Key points:
//   • Tints are PROPORTIONAL to brand chroma (_C) so vivid colours like Sora's
//     blue saturate surfaces visibly, while near-grey colours stay neutral.
//   • Selectors use :root[data-theme] / .dark[data-theme] (specificity 0-2-0)
//     which beats the plain :root / .dark in globals.css (0-1-0) regardless of
//     stylesheet injection order (including Next.js dev-mode HMR re-injections).
const themeBootSnippet = `try{
var tc=localStorage.getItem('theme-color');
if(!(tc&&/^#[0-9a-f]{6}$/i.test(tc)))tc='${DEFAULT_THEME_COLOR}';
var _r=parseInt(tc.slice(1,3),16)/255,_g=parseInt(tc.slice(3,5),16)/255,_b=parseInt(tc.slice(5,7),16)/255;
var _lin=function(c){return c<=0.04045?c/12.92:Math.pow((c+0.055)/1.055,2.4)};
var _lr=_lin(_r),_lg=_lin(_g),_lb=_lin(_b);
var _l=Math.cbrt(0.4122214708*_lr+0.5363325363*_lg+0.0514459929*_lb);
var _m=Math.cbrt(0.2119034982*_lr+0.6806995451*_lg+0.1073969566*_lb);
var _s=Math.cbrt(0.0883024619*_lr+0.2817188376*_lg+0.6299787005*_lb);
var _L=0.2104542553*_l+0.793617785*_m-0.0040720468*_s;
var _A=1.9779984951*_l-2.428592205*_m+0.4505937099*_s;
var _B=0.0259040371*_l+0.7827717662*_m-0.808675766*_s;
var _C=Math.sqrt(_A*_A+_B*_B);
var _H=((Math.atan2(_B,_A)*180/Math.PI)+360)%360;
var f=function(l,c){return'oklch('+l.toFixed(3)+' '+c.toFixed(4)+' '+_H.toFixed(1)+')'};
var tc2=function(fr,cap){return Math.min(_C*fr,cap)};
var surfT=tc2(0.15,0.045),subT=tc2(0.12,0.036),fgT=tc2(0.10,0.025),mutFgT=tc2(0.25,0.060),bdrT=tc2(0.10,0.028),secLT=tc2(0.07,0.020),sidLT=tc2(0.05,0.015);
var lp=f(Math.max(0.28,Math.min(0.50,_L)),_C);
var dp=f(Math.max(0.62,Math.min(0.82,_L+0.28)),_C);
var lFg=f(0.145,fgT),lSec=f(0.970,secLT),lSFg=f(0.205,fgT),lMFg=f(0.556,mutFgT),lBdr=f(0.922,bdrT),lSid=f(0.985,sidLT);
var dBg=f(0.145,surfT),dFg=f(0.985,fgT),dCd=f(0.205,surfT),dSec=f(0.269,subT),dMFg=f(0.708,mutFgT);
var css=':root[data-theme]{'
+'--background:oklch(1 0 0);--foreground:'+lFg+';'
+'--card:oklch(1 0 0);--card-foreground:'+lFg+';'
+'--popover:oklch(1 0 0);--popover-foreground:'+lFg+';'
+'--primary:'+lp+';--primary-foreground:oklch(0.985 0 0);'
+'--secondary:'+lSec+';--secondary-foreground:'+lSFg+';'
+'--muted:'+lSec+';--muted-foreground:'+lMFg+';'
+'--accent:'+lSec+';--accent-foreground:'+lSFg+';'
+'--border:'+lBdr+';--input:'+lBdr+';--ring:'+lp+';'
+'--sidebar:'+lSid+';--sidebar-foreground:'+lFg+';'
+'--sidebar-primary:'+lp+';--sidebar-primary-foreground:oklch(0.985 0 0);'
+'--sidebar-accent:'+lSec+';--sidebar-accent-foreground:'+lSFg+';'
+'--sidebar-border:'+lBdr+';--sidebar-ring:'+lp
+'}.dark[data-theme]{'
+'--background:'+dBg+';--foreground:'+dFg+';'
+'--card:'+dCd+';--card-foreground:'+dFg+';'
+'--popover:'+dCd+';--popover-foreground:'+dFg+';'
+'--primary:'+dp+';--primary-foreground:oklch(0.145 0 0);'
+'--secondary:'+dSec+';--secondary-foreground:'+dFg+';'
+'--muted:'+dSec+';--muted-foreground:'+dMFg+';'
+'--accent:'+dSec+';--accent-foreground:'+dFg+';'
+'--border:oklch(1 0 0/10%);--input:oklch(1 0 0/15%);--ring:'+dp+';'
+'--sidebar:'+dCd+';--sidebar-foreground:'+dFg+';'
+'--sidebar-primary:'+dp+';--sidebar-primary-foreground:oklch(0.145 0 0);'
+'--sidebar-accent:'+dSec+';--sidebar-accent-foreground:'+dFg+';'
+'--sidebar-border:oklch(1 0 0/10%);--sidebar-ring:'+dp
+'}';
var st=document.getElementById('holodex-theme-vars');
if(!st){st=document.createElement('style');st.id='holodex-theme-vars';document.head.appendChild(st);}
st.textContent=css;
}catch(e){}`;

// A press on a control before React is running would do nothing: its handlers aren't attached yet,
// and on a slow phone that is the first second or so after the page shows. Links work without
// React and are left alone; presses on anything else that acts like a button are held, the browser
// kept from acting on them (a button in a link would follow it), and sent again once React has
// hydrated (replayEarlyPresses), event by event as the browser produced them, since menus and
// selects open on mousedown and tabs on pointerdown, not on the click.
const earlyPresses = `
try{
var held=[],press=null,live=false;
var CONTROL='button,[role="button"],[role="tab"],[role="combobox"],[role="switch"],[role="checkbox"],[role="radio"],[role="menuitem"],[role="option"]';
var hold=function(e){
if(live||e.button)return;
var t=e.target,el=t&&t.closest&&t.closest(CONTROL);
if(!el||el.disabled)return;
var a=t.closest('a[href]');if(a&&el.contains(a))return;
e.stopImmediatePropagation();
if(e.type==='mousedown'||e.type==='click')e.preventDefault();
if(e.type==='pointerdown'||!press||press.el!==el)press={el:el,events:[]};
press.events.push({type:e.type,pointerType:e.pointerType,clientX:e.clientX,clientY:e.clientY,detail:e.detail});
if(e.type==='click'){held.push(press);press=null;}
};
['pointerdown','mousedown','pointerup','mouseup','click'].forEach(function(type){addEventListener(type,hold,true)});
window.__replayEarlyPresses=function(){
live=true;
held.forEach(function(p){if(p.el.isConnected)p.events.forEach(function(ev){
var Event=ev.type.indexOf('pointer')===0&&window.PointerEvent?PointerEvent:MouseEvent;
p.el.dispatchEvent(new Event(ev.type,{bubbles:true,cancelable:true,composed:true,view:window,button:0,buttons:/down$/.test(ev.type)?1:0,detail:ev.detail,clientX:ev.clientX,clientY:ev.clientY,pointerId:1,pointerType:ev.pointerType,isPrimary:true}));
});});
held=[];
};
}catch(e){}`;

// Favorite channels' hearts are colored (see ChannelSocials) from the browser's saved favorites,
// which the server doesn't have: until the store has read them, a style made from them here
// colors them (see FAVORITE_HEARTS_STYLE_ID).
// React reveals the content of Suspense boundaries streamed after the first paint no sooner than
// 300ms after it, and after one another, timing them by $RT, which its runtime sets; without a
// number there, it reveals each on the next frame. Every fallback here stays hidden for its first
// 300ms (show-after-wait) instead, so content that arrives sooner shows at once with no flash.
const bootInit = `
(function(){
${earlyPresses}
try{Object.defineProperty(window,'$RT',{get:function(){},set:function(){}});}catch(e){}
try{
var h=document.documentElement;
if(!document.fullscreenEnabled)h.setAttribute('data-no-fullscreen','');
var parse=function(raw,fallback){try{return raw?JSON.parse(raw):fallback}catch(e){return fallback}};
var settings=parse(localStorage.getItem('holodex-v2-settings'),{});
if(settings.lang){document.cookie='locale='+encodeURIComponent(settings.lang)+'; Path=/; Max-Age=31536000; SameSite=Lax';}
var homeStateRaw=localStorage.getItem('holodex-home-state');
if(homeStateRaw){try{var homeState=JSON.parse(homeStateRaw);var cleanHomeState=JSON.stringify({viewMode:homeState.viewMode,isFavPage:homeState.isFavPage,tab:homeState.tab});localStorage.setItem('holodex-home-state',cleanHomeState);document.cookie='${HOME_STATE_COOKIE}='+encodeURIComponent(cleanHomeState)+'; Path=/; SameSite=Lax';}catch(e){}}
var app=parse(localStorage.getItem('holodex-v2-app'),{});
var home=parse(localStorage.getItem('holodex-v2-home'),{}),fav=parse(localStorage.getItem('holodex-v2-favorites'),{});
var countLive=function(list){return list.lastLiveUpdate?(list.live||[]).filter(function(v){return v&&v.status==='live'}).length:undefined};
try{var vw=window.innerWidth||1440;var boot={isMobile:vw<960,windowWidth:vw,windowHeight:window.innerHeight||900,channelsView:parse(localStorage.getItem('${CHANNELS_VIEW_KEY}'),undefined),timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone,currentOrg:app.currentOrg,selectedHomeOrgs:app.selectedHomeOrgs,orgFavorites:app.orgFavorites,currentGridSize:app.currentGridSize,homeLiveCount:countLive(home),favoritesLiveCount:countLive(fav),multiviewLayout:!!(parse(localStorage.getItem('${MULTIVIEW_STORAGE_KEY}'),{}).layout||[]).length,filtersVideos:!!((settings.blockedChannels||[]).length||(settings.ignoredTopics||[]).length||Object.keys(settings.hiddenGroups||{}).some(function(k){return (settings.hiddenGroups[k]||[]).length})),settings:{${BOOT_SETTING_KEYS.map((key) => `${key}:settings.${key}`).join(",")}}};document.cookie='${APP_BOOT_COOKIE}='+encodeURIComponent(JSON.stringify(boot))+'; Path=/; Max-Age=31536000; SameSite=Lax';}catch(e){}
var watched=parse(localStorage.getItem('holodex-watched-ids'),[]);
if(app.userdata&&app.userdata.jwt&&fav.favorites&&fav.favorites.length){var fs=document.createElement('style');fs.id='${FAVORITE_HEARTS_STYLE_ID}';fs.textContent=fav.favorites.map(function(c){return c&&c.id}).filter(function(id){return id&&/^[\\w-]+$/.test(id)}).map(function(id){return '[data-favorite-heart="'+id+'"]'}).join(',')+'{color:var(--color-primary)}';document.head.appendChild(fs);}
if(watched.length){var ws=document.createElement('style');ws.textContent=watched.slice(-500).filter(function(id){return /^[\\w-]+$/.test(id)}).map(function(id){return 'a.video-card-title:not(.grayscale)[href="/watch/'+id+'"]'}).join(',')+'{color:var(--watched-title-color);opacity:var(--watched-title-opacity)}';document.head.appendChild(ws);}
var path=location.pathname||'/';
var showTopBar=!(new RegExp('${NO_TOP_NAV_PATTERN}').test(path));
if(showTopBar){h.style.setProperty('--nav-header-height','52px');h.style.setProperty('--nav-total-height','56px');h.style.setProperty('--nav-h','52px');}else{h.style.setProperty('--nav-header-height','0px');h.style.setProperty('--nav-total-height','0px');h.style.setProperty('--nav-h','0px');}
var dark=settings.darkMode!==false;
if(settings.followSystemTheme){try{dark=window.matchMedia('(prefers-color-scheme: dark)').matches;}catch(e){}}
if(dark){h.classList.add('dark');h.style.colorScheme='dark';}else{h.classList.remove('dark');h.style.colorScheme='light';}
${themeBootSnippet}
}catch(e){}
})();`;

// The page's boot script, in the head (see the root layout). A plain script runs while the page is
// parsed, before its first paint. next/script's beforeInteractive would run it only once Next.js's
// scripts have loaded, so the page would first paint without the user's theme, light mode or nav
// height. Rendered by a client component, so its text is in a script file the browser keeps, not
// also in every page's hydration data, as a server component's would be.
export function BootScript() {
  // Runs once the page has hydrated: every control on it now has its handlers.
  useEffect(replayEarlyPresses, []);
  return <script id="holodex-boot-init" dangerouslySetInnerHTML={{ __html: bootInit }} />;
}

function replayEarlyPresses() {
  (window as { __replayEarlyPresses?: () => void }).__replayEarlyPresses?.();
}
