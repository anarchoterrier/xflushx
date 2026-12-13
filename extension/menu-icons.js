// SPDX-License-Identifier: GPL-3.0-only
// Shared outline icons for extension actions; use the surrounding text color.
globalThis.xflushxMenuIcon=function(kind){
 const ns='http://www.w3.org/2000/svg',icon=document.createElementNS(ns,'svg');
 for(const [key,value]of Object.entries({viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':'1.8','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true',focusable:'false'}))icon.setAttribute(key,value);
 icon.style.cssText='display:block;width:20px;height:20px;flex-shrink:0;';
 const paths={scan:'M4 8V4h4 M16 4h4v4 M20 16v4h-4 M8 20H4v-4 M8 10h8 M8 14h5',download:'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4 M7 10l5 5 5-5 M12 15V3',copy:'M9 9h12v12H9z M5 15H3V3h12v2',link:'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2 M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2',external:'M14 3h7v7 M10 14L21 3 M10 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5',camera:'M8 5l1-2h6l1 2h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h3z',animation:'M4 4h16v16H4z M10 8l6 4-6 4z'};
 const path=document.createElementNS(ns,'path');path.setAttribute('d',paths[kind]||paths.download);icon.append(path);
 if(kind==='camera'){const circle=document.createElementNS(ns,'circle');circle.setAttribute('cx','12');circle.setAttribute('cy','13');circle.setAttribute('r','4');icon.append(circle);}
 return icon;
};
