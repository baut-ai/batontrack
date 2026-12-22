// The tracker's stylesheet, on the approved design: one dark look,
// light grey text, muted accents, status colours only inside badges. Controls
// are 32 px with a mouse and 44 px on a touch screen. Every value is a design
// token (tokens.json, through tokens.js): a rule writes var(--<name>) and a
// media query bp(<name>), never a literal; engine/scripts/check-tokens.mjs
// refuses one.
import { bp, tokensCss } from "./tokens.js";

const BASE =
  "*{box-sizing:border-box}" +
  "body{margin:0;background:var(--bg);color:var(--text);font:var(--fs-14_5px)/var(--lh-1_55) var(--ui);overflow-x:hidden}" +
  "a{color:var(--accent)}p{margin:0}" +
  "h1{font-size:var(--fs-15);font-weight:var(--w-600);color:var(--strong);margin:0}" +
  ".key{font-family:var(--mono);font-weight:var(--w-500);font-size:var(--fs-13);color:var(--accent);font-variant-numeric:tabular-nums;white-space:nowrap;text-decoration:none}" +
  ".dim{color:var(--muted)}.faint{color:var(--faint)}" +
  ".tk-main{padding:var(--sp-16) max(var(--sp-16),env(safe-area-inset-right,0px)) var(--sp-48) max(var(--sp-16),env(safe-area-inset-left,0px));display:grid;gap:var(--sp-4);min-width:0}" +
  ".section-label{font-size:var(--fs-11);font-weight:var(--w-600);letter-spacing:var(--ls-0_08);text-transform:uppercase;color:var(--muted);display:flex;align-items:center;gap:var(--sp-8);margin:var(--sp-18) 0 var(--sp-8)}" +
  ".section-label .count{color:var(--faint);font-family:var(--mono);letter-spacing:0}" +
  ".section-label .btn{margin-left:auto;letter-spacing:0;text-transform:none}" +
  ".empty{background:var(--surface);border:var(--sp-1) dashed var(--line);border-radius:var(--radius);padding:var(--sp-14);color:var(--muted);font-size:var(--fs-14)}" +
  ".note{font-size:var(--fs-13);color:var(--muted);background:var(--surface);border:var(--sp-1) dashed var(--line);border-radius:var(--radius-s);padding:var(--sp-6) var(--sp-10)}" +
  ".table-wrap{overflow-x:auto;-webkit-overflow-scrolling:touch;min-width:0}";

const CHROME =
  ".app-top{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-6);padding:var(--sp-8) max(var(--sp-14),env(safe-area-inset-right,0px)) var(--sp-8) max(var(--sp-14),env(safe-area-inset-left,0px));border-bottom:var(--sp-1) solid var(--line-soft);background:var(--surface)}" +
  ".app-top .who-am-i{font-size:var(--fs-12);color:var(--faint);white-space:nowrap}" +
  ".top-tools{display:flex;flex:1 1 var(--sp-260);justify-content:flex-end;align-items:center;gap:var(--sp-8);margin-left:auto;min-width:0}" +
  ".top-tools .btn.new{border-color:var(--accent);font-weight:var(--w-600)}" +
  ".top-tools .btn.new[aria-current]{background:color-mix(in srgb,var(--accent) 34%,transparent)}" +
  ".nav{display:flex;flex-wrap:wrap;gap:var(--sp-2)}" +
  ".nav a{display:inline-flex;align-items:center;gap:var(--sp-6);min-height:var(--ctl);padding:0 var(--sp-10);border-radius:var(--radius-s);color:var(--muted);text-decoration:none;font-size:var(--fs-14)}" +
  ".nav a:hover{color:var(--strong)}.nav a[aria-current]{color:var(--strong);background:var(--raised)}" +
  ".nav a.back{color:var(--faint)}" +
  "form.search{display:flex;flex:0 1 var(--sp-320);min-width:0;margin:0}" +
  ".search input{flex:1;min-width:0;min-height:var(--ctl);padding:0 var(--sp-10);border:var(--sp-1) solid var(--line);border-radius:var(--radius-s);background:var(--bg);color:var(--text);font:inherit;font-size:var(--fs-13)}" +
  ".search input::placeholder{color:var(--faint)}" +
  ".verdict{display:flex;gap:var(--sp-8);align-items:baseline;border:var(--sp-1) solid color-mix(in srgb,var(--ok) 35%,transparent);background:color-mix(in srgb,var(--ok) 8%,var(--surface));border-radius:var(--radius);padding:var(--sp-8) var(--sp-12);font-size:var(--fs-14);margin-bottom:var(--sp-8)}" +
  ".verdict.bad{border-color:color-mix(in srgb,var(--bad) 40%,transparent);background:color-mix(in srgb,var(--bad) 8%,var(--surface))}" +
  ".verdict .rule{font-family:var(--mono);font-size:var(--fs-12);color:var(--faint)}";

const MARKS =
  ".badge{display:inline-flex;align-items:center;gap:var(--sp-5);height:var(--sp-22);padding:0 var(--sp-8);border-radius:var(--radius-11);font-size:var(--fs-12);font-weight:var(--w-500);white-space:nowrap;" +
  "color:var(--c,var(--muted));background:color-mix(in srgb,var(--c,var(--muted)) 14%,transparent)}" +
  ".badge::before{content:'';width:var(--sp-6);height:var(--sp-6);border-radius:50%;background:currentColor}" +
  ".s-selected{--c:var(--muted)}.s-in-progress{--c:var(--accent)}.s-in-review{--c:var(--violet)}.s-qa{--c:var(--teal)}.s-done{--c:var(--ok)}" +
  ".badge.flag{--c:var(--bad)}" +
  ".badge.flag::before{width:0;height:0;border-radius:0;background:none;border-left:var(--sp-6) solid currentColor;border-top:var(--sp-4) solid transparent;border-bottom:var(--sp-4) solid transparent}" +
  ".label{display:inline-flex;align-items:center;height:var(--sp-22);padding:0 var(--sp-7);border:var(--sp-1) solid var(--line);border-radius:var(--radius-s);font-size:var(--fs-12);color:var(--muted);white-space:nowrap}" +
  ".label.you{color:var(--you);border-color:color-mix(in srgb,var(--you) 45%,transparent);background:color-mix(in srgb,var(--you) 12%,transparent)}" +
  ".labels{display:flex;flex-wrap:wrap;gap:var(--sp-4)}" +
  ".labels .rvwr{margin-left:auto}" +
  // The field editor's label chips (controls.js, labelEditor): a box behind each chip, its cross the toggle.
  // The add menu hangs from the row's left edge, not from the plus, which can sit anywhere in it: it stays inside the panel.
  ".chips{position:relative;display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-6)}.chips .menu{position:static}.chips .menu-list{left:0;right:auto}" +
  ".chip{position:relative;display:inline-flex;align-items:center;gap:var(--sp-6);min-height:var(--ctl);padding:0 var(--sp-4) 0 var(--sp-9);border:var(--sp-1) solid var(--line);border-radius:var(--radius-s);font-size:var(--fs-13);color:var(--text);cursor:pointer;user-select:none}" +
  ".chip[hidden]{display:none}" +
  // Specific enough to beat `.field input`, which would stretch these boxes to the form's width.
  ".chips .chip input{position:absolute;opacity:0;width:var(--sp-1);height:var(--sp-1);min-height:0;padding:0;border:0;margin:0}" +
  ".chips .label-picks input{width:var(--sp-14);height:var(--sp-14);min-height:0;padding:0;margin:0;accent-color:var(--accent)}" +
  ".chip .x{display:inline-grid;place-items:center;width:var(--sp-20);height:var(--sp-20);border-radius:var(--radius-s);color:var(--faint);font-size:var(--fs-16);line-height:var(--lh-1)}" +
  ".chip:hover .x{color:var(--bad);background:color-mix(in srgb,var(--bad) 12%,transparent)}" +
  ".chip:has(input:focus-visible){outline:var(--sp-2) solid var(--accent);outline-offset:var(--sp-1)}" +
  ".chip:has(input:not(:checked)){color:var(--faint);text-decoration:line-through;border-style:dashed}" +
  ".chip:has(input:not(:checked)) .x{transform:rotate(45deg)}" +
  ".chip.new{border-color:color-mix(in srgb,var(--accent) 45%,transparent);background:color-mix(in srgb,var(--accent) 10%,transparent)}" +
  ".chip.plus{justify-content:center;width:var(--ctl);padding:0;color:var(--muted);font-size:var(--fs-16);list-style:none}" +
  ".label-picks .opt{display:flex;align-items:center;gap:var(--sp-8);min-height:var(--ctl);padding:0 var(--sp-10);border-radius:var(--radius-s);font-size:var(--fs-13);color:var(--text);cursor:pointer;white-space:nowrap}" +
  ".label-picks .opt:hover,.label-picks .opt:has(input:checked){background:color-mix(in srgb,var(--accent) 14%,transparent)}" +
  ".prio{display:inline-flex;align-items:center;gap:var(--sp-4);font-size:var(--fs-13);color:var(--muted);white-space:nowrap}" +
  ".prio svg{width:var(--sp-16);height:var(--sp-16);flex:none}" +
  ".p-highest svg,.p-high svg{color:var(--p-up)}.p-medium svg{color:var(--p-mid)}.p-low svg,.p-lowest svg{color:var(--p-down)}" +
  ".who{display:inline-flex;align-items:center;gap:var(--sp-6);font-size:var(--fs-13);white-space:nowrap}" +
  ".ava{width:var(--sp-20);height:var(--sp-20);border-radius:50%;flex:none;display:block;background:var(--raised)}" +
  ".ava.lg{width:var(--sp-26);height:var(--sp-26)}" +
  ".mono-av{display:inline-grid;place-items:center;width:var(--sp-20);height:var(--sp-20);border-radius:50%;background:var(--raised);color:var(--muted);font-size:var(--fs-10);font-weight:var(--w-600);text-transform:uppercase;flex:none}" +
  ".mono-av.lg{width:var(--sp-26);height:var(--sp-26);font-size:var(--fs-11)}" +
  ".epic{display:inline-flex;align-items:center;gap:var(--sp-6);max-width:100%;height:var(--sp-22);padding:0 var(--sp-7);border:var(--sp-1) solid color-mix(in srgb,var(--ec) 45%,transparent);border-radius:var(--radius-s);font-size:var(--fs-12);color:var(--text);min-width:0;text-decoration:none}" +
  ".epic::before{content:'';width:var(--sp-9);height:var(--sp-9);border-radius:var(--radius-2);background:var(--ec);flex:none}" +
  ".epic span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}" +
  ".ec0{--ec:var(--e0)}.ec1{--ec:var(--e1)}.ec2{--ec:var(--e2)}.ec3{--ec:var(--e3)}.ec4{--ec:var(--e4)}.ec5{--ec:var(--e5)}" +
  ".tk-ico{width:var(--sp-14);height:var(--sp-14);border:var(--sp-1_5) solid var(--accent);border-radius:var(--radius-3);display:inline-grid;place-items:center;flex:none}" +
  ".tk-ico::after{content:'';width:var(--sp-6);height:var(--sp-3);border-left:var(--sp-1_5) solid var(--accent);border-bottom:var(--sp-1_5) solid var(--accent);transform:translateY(var(--sp-n1)) rotate(-45deg)}";

const CONTROLS =
  ".btn{display:inline-flex;align-items:center;justify-content:center;gap:var(--sp-6);min-height:var(--ctl);padding:0 var(--sp-12);border-radius:var(--radius-s);font:var(--w-500) var(--fs-13) var(--ui);" +
  "border:var(--sp-1) solid var(--line);background:transparent;color:var(--text);cursor:pointer;white-space:nowrap;text-decoration:none}" +
  ".btn:hover{background:var(--raised)}" +
  ".btn:focus-visible,a:focus-visible,summary:focus-visible{outline:var(--sp-2) solid var(--accent);outline-offset:var(--sp-2)}" +
  ".btn.primary{background:color-mix(in srgb,var(--accent) 22%,transparent);border-color:color-mix(in srgb,var(--accent) 40%,transparent);color:var(--strong)}" +
  ".btn.primary:hover{background:color-mix(in srgb,var(--accent) 30%,transparent)}" +
  ".btn.danger{color:var(--bad);border-color:color-mix(in srgb,var(--bad) 35%,transparent)}" +
  ".btn.quiet{border-color:transparent;color:var(--muted)}" +
  ".btn.on{border-color:color-mix(in srgb,var(--accent) 45%,transparent);color:var(--strong)}" +
  ".caret{font-size:var(--fs-10);color:var(--faint)}" +
  ".btnrow{display:flex;flex-wrap:wrap;gap:var(--sp-8);align-items:center}" +
  ".menu{position:relative;display:inline-block}" +
  ".menu>summary{list-style:none}.menu>summary::-webkit-details-marker{display:none}" +
  ".menu-list{position:absolute;z-index:5;top:calc(100% + var(--sp-4));left:0;min-width:var(--sp-190);max-width:calc(100vw - var(--sp-32));max-height:60vh;overflow-y:auto;background:var(--raised);border:var(--sp-1) solid var(--line);border-radius:var(--radius);padding:var(--sp-4);box-shadow:var(--shadow-menu);display:grid}" +
  ".menu-list.right{left:auto;right:0}" +
  ".menu-list a,.menu-list button{display:flex;align-items:center;justify-content:space-between;gap:var(--sp-10);min-height:var(--ctl);padding:0 var(--sp-10);border:0;border-radius:var(--radius-s);background:none;color:var(--text);text-decoration:none;font:inherit;font-size:var(--fs-13);text-align:left;cursor:pointer;white-space:nowrap}" +
  ".menu-list a:hover,.menu-list button:hover,.menu-list a[aria-current]{background:color-mix(in srgb,var(--accent) 14%,transparent)}" +
  ".menu-list .sep{height:var(--sp-1);background:var(--line-soft);margin:var(--sp-4) var(--sp-2)}" +
  ".menu-list .danger{color:var(--bad)}" +
  "label.field,div.field{display:grid;gap:var(--sp-4);font-size:var(--fs-12);color:var(--muted);min-width:0}" +
  ".field input,.field select,.field textarea{width:100%;min-height:var(--ctl);padding:var(--sp-6) var(--sp-10);border:var(--sp-1) solid var(--line);border-radius:var(--radius-s);background:var(--bg);color:var(--text);font:inherit;font-size:var(--fs-14)}" +
  ".field textarea{min-height:var(--sp-5_5rem);resize:vertical}" +
  ".grid2{display:grid;gap:var(--sp-10);grid-template-columns:repeat(auto-fit,minmax(var(--sp-13rem),1fr))}" +
  "fieldset.picks{border:var(--sp-1) solid var(--line-soft);border-radius:var(--radius);padding:var(--sp-8);margin:0;display:flex;flex-wrap:wrap;gap:var(--sp-6);min-width:0}" +
  ".picks legend{font-size:var(--fs-12);color:var(--muted);padding:0 var(--sp-4)}" +
  "label.pick{display:inline-flex;align-items:center;gap:var(--sp-6);min-height:var(--ctl);padding:0 var(--sp-8);border:var(--sp-1) solid var(--line);border-radius:var(--radius-s);font-size:var(--fs-13);cursor:pointer}" +
  ".pick input{margin:0}";

const LISTS =
  ".rows{display:grid;gap:var(--sp-6)}" +
  ".row{position:relative;display:grid;grid-template-columns:minmax(0,1fr);gap:var(--sp-4);padding:var(--sp-10) var(--sp-12);background:var(--surface);border:var(--sp-1) solid var(--line-soft);border-radius:var(--radius);min-width:0}" +
  ".row:hover,.card:hover,.lcard:hover{border-color:var(--line)}" +
  "a.cover{position:absolute;inset:0;border-radius:inherit;z-index:1}" +
  ".row .top{display:flex;gap:var(--sp-8);align-items:baseline;min-width:0}" +
  ".row .sum{color:var(--strong);min-width:0;overflow-wrap:anywhere}" +
  ".row .meta{display:flex;flex-wrap:wrap;gap:var(--sp-6) var(--sp-10);align-items:center;color:var(--muted);font-size:var(--fs-13)}" +
  ".row .quote{color:var(--muted);font-size:var(--fs-13);border-left:var(--sp-2) solid var(--line);padding-left:var(--sp-8);overflow-wrap:anywhere}" +
  ".row .top>.badge{margin-left:auto;align-self:center}" +
  "table{width:100%;border-collapse:collapse}" +
  "table.counts{font-size:var(--fs-13);font-variant-numeric:tabular-nums}" +
  ".counts th{font-weight:var(--w-500);color:var(--faint);text-align:right;padding:var(--sp-6) var(--sp-8);white-space:nowrap;font-size:var(--fs-11);text-transform:uppercase;letter-spacing:var(--ls-0_06)}" +
  ".counts th:first-child,.counts td:first-child{text-align:left}" +
  ".counts td{padding:0;text-align:right;border-top:var(--sp-1) solid var(--line-soft)}" +
  ".counts td a,.counts td span{display:flex;align-items:center;justify-content:flex-end;gap:var(--sp-6);min-height:var(--ctl);padding:0 var(--sp-8);color:var(--text);text-decoration:none}" +
  ".counts td:first-child a{justify-content:flex-start}" +
  ".counts td a:hover{background:var(--raised)}.counts td .z{color:var(--faint)}" +
  "table.list{font-size:var(--fs-13)}" +
  ".list th{position:sticky;top:0;background:var(--surface);text-align:left;font-weight:var(--w-500);color:var(--faint);font-size:var(--fs-11);text-transform:uppercase;letter-spacing:var(--ls-0_06);padding:var(--sp-8) var(--sp-12);white-space:nowrap;border-bottom:var(--sp-1) solid var(--line)}" +
  ".list td{padding:var(--sp-9) var(--sp-12);border-bottom:var(--sp-1) solid var(--line-soft);vertical-align:middle;white-space:nowrap}" +
  ".list td.sum{white-space:normal;min-width:var(--sp-16rem);color:var(--strong);overflow-wrap:anywhere}" +
  ".list td.sum .legacy{color:var(--faint);font-family:var(--mono);font-size:var(--fs-12);margin-left:var(--sp-6)}" +
  ".list tbody tr{position:relative}.list tbody tr:hover td{background:var(--surface)}" +
  ".list td:first-child a::after{content:'';position:absolute;inset:0}" +
  ".list td:first-child a:focus-visible{outline:none}.list tr:focus-within td{background:var(--surface)}" +
  ".num{font-variant-numeric:tabular-nums;color:var(--muted)}";

const BOARD =
  ".toolbar{position:relative;display:flex;flex-wrap:wrap;gap:var(--sp-8);align-items:center;padding:var(--sp-4) 0 var(--sp-12)}" +
  // On a phone a menu spans its row (the toolbar, the issue's actions), so one
  // opened near either edge stays on screen.
  "@media (max-width:" + bp("narrow") + "){.toolbar,.btnrow{position:relative}.toolbar .menu,.btnrow .menu{position:static}" +
  ".toolbar .menu-list,.btnrow .menu-list,.chips .menu-list{left:0;right:0;top:auto;min-width:0}}" +
  ".toolbar .total{margin-left:auto;color:var(--muted);font-size:var(--fs-13);font-variant-numeric:tabular-nums}" +
  ".k{color:var(--faint)}" +
  ".viewtoggle{display:inline-flex;border:var(--sp-1) solid var(--line);border-radius:var(--radius-s);overflow:hidden}" +
  ".viewtoggle a{display:inline-flex;align-items:center;min-height:var(--ctl);padding:0 var(--sp-12);color:var(--muted);text-decoration:none;font-size:var(--fs-13)}" +
  ".viewtoggle a[aria-current]{background:var(--raised);color:var(--strong)}" +
  ".avatars{display:flex;align-items:center;padding-left:var(--sp-6)}" +
  ".avatars a{display:inline-grid;place-items:center;width:var(--sp-30);height:var(--ctl);margin-left:var(--sp-n6);text-decoration:none}" +
  ".avatars .ava,.avatars .mono-av{width:var(--sp-26);height:var(--sp-26);border:var(--sp-2) solid var(--bg);box-sizing:content-box}" +
  ".avatars a[aria-current] .ava,.avatars a[aria-current] .mono-av{border-color:var(--accent)}" +
  ".kanban{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(var(--sp-232),1fr);gap:var(--sp-12);overflow-x:auto;scroll-snap-type:x mandatory;align-items:start;padding-bottom:var(--sp-8)}" +
  ".col{scroll-snap-align:start;background:var(--surface);border:var(--sp-1) solid var(--line-soft);border-radius:var(--radius-10);display:grid;grid-template-columns:minmax(0,1fr);gap:var(--sp-8);padding:var(--sp-8);align-content:start;min-width:0}" +
  ".col-head{display:flex;align-items:center;gap:var(--sp-8);padding:var(--sp-4) var(--sp-6) var(--sp-2);font-size:var(--fs-12);font-weight:var(--w-600);letter-spacing:var(--ls-0_06);text-transform:uppercase;color:var(--muted)}" +
  ".col-head .count{font-family:var(--mono);color:var(--faint);letter-spacing:0;font-weight:var(--w-500)}" +
  ".card{position:relative;display:grid;grid-template-columns:minmax(0,1fr);gap:var(--sp-8);padding:var(--sp-10) var(--sp-12);background:var(--raised);border:var(--sp-1) solid var(--line-soft);border-radius:var(--radius);min-width:0}" +
  ".card .t{color:var(--strong);font-size:var(--fs-14);line-height:var(--lh-1_4);display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}" +
  ".card .foot{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-6) var(--sp-8);min-width:0}" +
  ".card .foot .key{display:inline-flex;align-items:center;gap:var(--sp-5)}" +
  ".card .foot .right{margin-left:auto;display:flex;align-items:center;gap:var(--sp-8)}" +
  ".card.flagged{border-color:color-mix(in srgb,var(--bad) 45%,transparent);background:color-mix(in srgb,var(--bad) 7%,var(--raised))}" +
  ".card.done .t{color:var(--muted)}" +
  ".col-more{display:block;text-align:center;font-size:var(--fs-12);color:var(--faint);padding:var(--sp-6);text-decoration:none}" +
  ".col-more:hover{color:var(--text)}" +
  "@media (pointer:coarse){.kanban{grid-auto-columns:min(82vw,var(--sp-300))}}";

// The issue page: the task card, the side cards, the comments as cards on a
// thread line. Each block is a card a step lighter than the page; the task's
// a step lighter still, with its status's colour along the top edge.
const ISSUE =
  ".issue{display:grid;gap:var(--sp-16);min-width:0}" +
  "@media (min-width:" + bp("wide") + "){.issue{grid-template-columns:minmax(0,1fr) var(--sp-300);grid-template-rows:auto 1fr;gap:var(--sp-20);align-items:start}" +
  ".issue>aside{grid-column:2;grid-row:1/span 2;position:sticky;top:var(--sp-12)}}" +
  ".issue>aside{display:grid;gap:var(--sp-12);min-width:0;align-content:start}" +
  ".head{display:grid;gap:var(--sp-8);min-width:0}" +
  ".head .line{display:flex;flex-wrap:wrap;gap:var(--sp-6);align-items:center}" +
  ".head .was{font-family:var(--mono);font-size:var(--fs-12);color:var(--faint)}" +
  ".head .title{font-size:var(--fs-18);font-weight:var(--w-600);color:var(--strong);line-height:var(--lh-1_35);text-wrap:balance;margin:0;overflow-wrap:anywhere}" +
  ".btnrow:empty{display:none}" +
  ".task{position:relative;min-width:0;background:var(--card-hi);border:var(--sp-1) solid var(--line);border-radius:var(--radius-l);box-shadow:var(--shadow)}" +
  ".task::before{content:'';position:absolute;top:var(--sp-n1);left:var(--sp-n1);right:var(--sp-n1);height:var(--sp-3);border-radius:var(--radius-l) var(--radius-l) 0 0;" +
  "background:linear-gradient(90deg,var(--c,var(--muted)),transparent)}" +
  ".task>.head{padding:var(--sp-18) var(--sp-20) var(--sp-16)}" +
  ".task .title{font-size:var(--fs-21);line-height:var(--lh-1_3);letter-spacing:var(--ls-n0_01)}" +
  ".flagbar{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-8) var(--sp-10);margin:0 var(--sp-20) var(--sp-16);padding:var(--sp-6) var(--sp-8) var(--sp-6) var(--sp-12);border-radius:var(--radius);font-size:var(--fs-13);" +
  "color:var(--bad);background:color-mix(in srgb,var(--bad) 9%,transparent);border:var(--sp-1) solid color-mix(in srgb,var(--bad) 30%,transparent)}" +
  ".flagbar svg{width:var(--sp-14);height:var(--sp-14);flex:none;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}" +
  ".flagbar b{font-weight:var(--w-600)}" +
  ".flagbar .btn{margin-left:auto;color:var(--text);border-color:color-mix(in srgb,var(--bad) 35%,transparent)}" +
  ".zone{padding:var(--sp-14) var(--sp-20) var(--sp-18);border-top:var(--sp-1) solid var(--line-soft);min-width:0}" +
  ".zone>.section-label:first-child,.side>.section-label:first-child{margin-top:0}" +
  ".section-label svg{width:var(--sp-14);height:var(--sp-14);flex:none;fill:none;stroke:var(--faint);stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}" +
  ".zone .group{font-size:var(--fs-12);color:var(--muted);margin:var(--sp-14) 0 var(--sp-6)}.zone .group:first-of-type{margin-top:0}" +
  ".zone .group .count{font-family:var(--mono);color:var(--faint)}" +
  ".side{min-width:0;padding:var(--sp-14) var(--sp-16) var(--sp-16);background:var(--card);border:var(--sp-1) solid var(--line-soft);border-radius:var(--radius-l);box-shadow:var(--shadow)}" +
  ".side.folds{padding:0 var(--sp-16)}" +
  ".fields{display:grid;grid-template-columns:max-content 1fr;gap:var(--sp-10) var(--sp-14);font-size:var(--fs-13);margin:0}" +
  ".fields dt{color:var(--faint)}.fields dd{margin:0;min-width:0}" +
  ".prose{font-size:var(--fs-14);overflow-wrap:anywhere}" +
  ".prose p,.prose ul,.prose ol{margin:0 0 var(--sp-8)}.prose>:last-child{margin-bottom:0}.prose h4,.prose h5,.prose h6{margin:var(--sp-12) 0 var(--sp-6);color:var(--strong)}" +
  ".prose pre{overflow-x:auto;background:var(--surface);padding:var(--sp-8);border-radius:var(--radius-s);white-space:pre}" +
  ".prose code{font-family:var(--mono);font-size:var(--fs-0_8125em)}" +
  ".prose :not(pre)>code{background:var(--raised);padding:var(--sp-1) var(--sp-5);border-radius:var(--radius-4)}" +
  ".task .prose{font-size:var(--fs-15);line-height:var(--lh-1_6)}" +
  ".progress-row{display:flex;align-items:center;gap:var(--sp-10);margin-bottom:var(--sp-10)}" +
  ".progress{flex:1;height:var(--sp-6);border-radius:var(--radius-3);background:var(--line-soft);overflow:hidden}" +
  ".progress i{display:block;height:100%;border-radius:var(--radius-3);background:var(--ok)}" +
  ".progress-row .pct{font-family:var(--mono);font-size:var(--fs-12);color:var(--muted)}" +
  "form.check{margin:0}" +
  ".check ul{list-style:none;margin:0;padding:0;display:grid;gap:var(--sp-6)}" +
  ".check li{display:grid;grid-template-columns:auto 1fr;gap:var(--sp-12);padding:var(--sp-9) var(--sp-12);border:var(--sp-1) solid var(--line-soft);border-radius:var(--radius);" +
  "background:color-mix(in srgb,var(--bg) 45%,transparent);font-size:var(--fs-14)}" +
  ".check li:has(label):hover{border-color:var(--line)}" +
  ".check label{display:contents;cursor:pointer}" +
  ".check input{appearance:none;margin:0;width:var(--sp-1em);height:var(--sp-1em);margin-top:calc((1lh - var(--sp-1em)) / 2);border:var(--sp-1_5) solid var(--faint);border-radius:var(--radius-4);display:grid;place-items:center;cursor:pointer;background:transparent}" +
  ".check input::after{content:'';width:var(--sp-0_45em);height:var(--sp-0_24em);border-left:var(--sp-1_6) solid var(--accent-ink);border-bottom:var(--sp-1_6) solid var(--accent-ink);transform:translateY(var(--sp-n0_06em)) rotate(-45deg);opacity:0}" +
  ".check input:checked{background:var(--ok);border-color:var(--ok)}.check input:checked::after{opacity:1}" +
  ".check input:checked+span{color:var(--faint);text-decoration:line-through;text-decoration-color:var(--line)}" +
  ".check span{overflow-wrap:anywhere}" +
  ".check .state{color:var(--faint);font-size:var(--fs-12);width:var(--sp-1em)}" +
  ".links{display:grid;gap:var(--sp-6)}" +
  ".lcard{position:relative;display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:var(--sp-2) var(--sp-10);align-items:center;padding:var(--sp-8) var(--sp-10);border:var(--sp-1) solid var(--line-soft);border-radius:var(--radius);background:color-mix(in srgb,var(--bg) 45%,transparent)}" +
  ".lcard .rel{grid-column:1/-1;font-size:var(--fs-11);font-weight:var(--w-600);color:var(--warn);text-transform:uppercase;letter-spacing:var(--ls-0_06)}" +
  ".lcard .sum{font-size:var(--fs-13);color:var(--strong);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}" +
  // Remove sits on the relation's line, above the card's cover link.
  ".lcard .unlink{grid-row:1;grid-column:3;justify-self:end;z-index:2}.lcard .unlink>summary{padding:0 var(--sp-8);font-size:var(--fs-12)}" +
  ".unlink .ask{margin:0;padding:var(--sp-6) var(--sp-10);font-size:var(--fs-13);color:var(--muted);white-space:normal}" +
  "button.lcard{width:100%;text-align:left;font:inherit;color:inherit;cursor:pointer}button.lcard:hover{border-color:var(--accent)}" +
  ".lcard .meta{grid-column:1/-1;font-size:var(--fs-12);color:var(--muted)}" +
  "#links details.fold{margin-top:var(--sp-10)}#links form.edit+form{margin-top:var(--sp-8)}" +
  ".comments{display:grid;gap:var(--sp-12);min-width:0}" +
  ".thread-head{display:flex;align-items:center;gap:var(--sp-10);padding:var(--sp-4) var(--sp-2) 0}" +
  ".thread-head h2{margin:0;font-size:var(--fs-15);font-weight:var(--w-600);color:var(--strong)}" +
  ".thread-head .count{font-family:var(--mono);font-size:var(--fs-12);color:var(--muted);background:var(--raised);border-radius:var(--radius-10);padding:var(--sp-1) var(--sp-8)}" +
  ".thread{list-style:none;margin:0;padding:0;display:grid;gap:var(--sp-14);position:relative}" +
  ".thread::before{content:'';position:absolute;left:var(--sp-12);top:var(--sp-14);bottom:var(--sp-14);width:var(--sp-2);background:var(--line-soft)}" +
  ".cmt,.reply{display:grid;grid-template-columns:var(--sp-26) minmax(0,1fr);gap:var(--sp-12);min-width:0}" +
  ".cmt>.ava,.cmt>.mono-av,.reply>.ava,.reply>.mono-av{position:relative;z-index:1;margin-top:var(--sp-9);box-shadow:0 0 0 var(--sp-4) var(--bg)}" +
  ".bubble{position:relative;min-width:0;background:var(--card);border:var(--sp-1) solid var(--line-soft);border-radius:var(--radius-l);box-shadow:var(--shadow)}" +
  ".bubble::before{content:'';position:absolute;left:var(--sp-n6);top:var(--sp-16);width:var(--sp-10);height:var(--sp-10);background:inherit;border:solid var(--line-soft);border-width:0 0 var(--sp-1) var(--sp-1);transform:rotate(45deg)}" +
  ".bubble header{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-4) var(--sp-8);padding:var(--sp-10) var(--sp-14) 0;font-size:var(--fs-13);color:var(--muted)}" +
  ".bubble header b{color:var(--strong);font-weight:var(--w-600)}" +
  ".bubble .tag{display:inline-flex;align-items:center;height:var(--sp-18);padding:0 var(--sp-6);border:var(--sp-1) dashed var(--line);border-radius:var(--radius-9);font-size:var(--fs-11)}" +
  ".bubble .fresh{display:inline-flex;align-items:center;gap:var(--sp-5);font-size:var(--fs-11);font-weight:var(--w-600);color:var(--accent);text-transform:uppercase;letter-spacing:var(--ls-0_06)}" +
  ".bubble .fresh::before{content:'';width:var(--sp-6);height:var(--sp-6);border-radius:50%;background:currentColor;box-shadow:0 0 0 var(--sp-3) color-mix(in srgb,var(--accent) 25%,transparent)}" +
  ".bubble .perma{margin-left:auto;color:var(--faint);text-decoration:none;font-family:var(--mono);font-size:var(--fs-12)}" +
  ".bubble .perma:hover{color:var(--accent)}" +
  ".bubble>.prose{padding:var(--sp-6) var(--sp-14) var(--sp-12)}" +
  ".bubble footer{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-6);padding:var(--sp-7) var(--sp-14);border-top:var(--sp-1) solid var(--line-soft);font-size:var(--fs-12);color:var(--faint)}" +
  ".seen{display:inline-flex;align-items:center;height:var(--sp-20);padding:0 var(--sp-7);border-radius:var(--radius-10);color:var(--ok);background:color-mix(in srgb,var(--ok) 10%,transparent)}" +
  ".cmt.new .bubble,.cmt.new .bubble::before{border-color:color-mix(in srgb,var(--accent) 40%,var(--line-soft))}" +
  ".cmt.service .bubble{background:transparent;border:var(--sp-1) dashed var(--line);box-shadow:none}" +
  ".cmt.service .bubble::before{display:none}" +
  ".cmt.service .prose{font-family:var(--mono);font-size:var(--fs-12_48);line-height:var(--lh-1_6);color:var(--muted)}" +
  ".composer{border:var(--sp-1) solid var(--line);border-radius:var(--radius-l);background:var(--card);overflow:hidden;min-width:0}" +
  ".composer textarea{display:block;width:100%;min-height:var(--sp-84);resize:vertical;border:0;background:transparent;color:var(--text);font:inherit;font-size:var(--fs-14);padding:var(--sp-12) var(--sp-14)}" +
  ".composer textarea:focus{outline:none}" +
  ".composer:focus-within{border-color:color-mix(in srgb,var(--accent) 55%,var(--line))}" +
  ".composer .bar{display:flex;flex-wrap:wrap;gap:var(--sp-8);justify-content:flex-end;align-items:center;padding:var(--sp-8);border-top:var(--sp-1) solid var(--line-soft)}" +
  ".composer .bar .hint{margin-right:auto;padding-left:var(--sp-6);font-size:var(--fs-12);color:var(--faint)}" +
  ".history{list-style:none;margin:0;padding:0;font-size:var(--fs-12);color:var(--muted);display:grid;gap:var(--sp-4)}" +
  ".history b{color:var(--text);font-weight:var(--w-500)}" +
  // The Roadmap: an entry's head, its progress and its blockers.
  ".rm-entry{display:grid;gap:var(--sp-8);margin:0 0 var(--sp-18)}.rm-head{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-8)}" +
  ".rm-chain{font-family:var(--mono);font-size:var(--fs-12)}.rm-progress{display:inline-flex;align-items:center;gap:var(--sp-8);margin-left:auto;font-size:var(--fs-13)}" +
  ".rm-bar{width:var(--sp-84);height:var(--sp-6);accent-color:var(--ok)}.rm-blockers{display:inline-flex;flex-wrap:wrap;gap:var(--sp-6)}" +
  ".s-cancelled{--c:var(--faint)}" +
  "details.fold{border-top:var(--sp-1) solid var(--line-soft)}details.fold:first-child{border-top:0}" +
  "details.fold>summary{min-height:var(--sp-44);display:flex;align-items:center;cursor:pointer;color:var(--muted);font-size:var(--fs-13);list-style:none}" +
  "details.fold>summary::-webkit-details-marker{display:none}" +
  "details.fold>summary::after{content:'▾';margin-left:auto;font-size:var(--fs-10);color:var(--faint)}" +
  "form.edit{display:grid;gap:var(--sp-10);margin:var(--sp-6) 0 var(--sp-16)}" +
  // A phone: tighter cards, and the bubble's tail goes.
  "@media (max-width:" + bp("narrow") + "){.task>.head{padding:var(--sp-16)}.zone{padding:var(--sp-12) var(--sp-16) var(--sp-16)}.flagbar{margin:0 var(--sp-16) var(--sp-14)}" +
  ".task .title{font-size:var(--fs-19)}.cmt,.reply{gap:var(--sp-8)}.bubble::before{display:none}" +
  ".bubble header,.bubble>.prose,.bubble footer{padding-left:var(--sp-12);padding-right:var(--sp-12)}}";

// The account pages: one narrow column, centred; the account itself wider.
const ACCOUNT =
  "main.account{max-width:var(--sp-320);margin:0 auto;padding:var(--sp-48) var(--sp-16);display:grid;gap:var(--sp-14)}main.account.wide{max-width:var(--sp-600)}" +
  "main.account h1{font-size:var(--fs-21)}main.account form.edit{margin:0}main.account form{margin:0}" +
  "main.account .side{display:grid;gap:var(--sp-10)}main.account pre{margin:0;padding:var(--sp-8);background:var(--surface);border-radius:var(--radius-s);white-space:pre-wrap;overflow-wrap:anywhere;user-select:all}main.account .account-ends{justify-content:flex-end}main.account .side.folds{display:block}main.account .person{padding:var(--sp-8) 0;min-width:0;overflow-wrap:anywhere}main.account .person b{color:var(--strong)}main.account .manage{display:grid;gap:var(--sp-10);padding-bottom:var(--sp-14)}main.account .qr{width:var(--sp-232);height:var(--sp-232);border-radius:var(--radius)}main.account .secret{white-space:normal;overflow-wrap:anywhere}main.account .codes{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:1fr 1fr;gap:var(--sp-8)}main.account .invite{justify-content:space-between}";

// The Dependencies page draws the panel's canvas (dependency-canvas.js): its
// rules, with the panel's token names mapped onto this sheet's.
const REDUCED_MOTION = "@media (prefers-reduced-motion:reduce){*{transition:none!important;scroll-behavior:auto!important}}";

/** The whole stylesheet; `extra` holds the host's own rules, placed before the reduced-motion rule. */
export function trackerStyle(extra = "") {
  return tokensCss + BASE + CHROME + MARKS + CONTROLS + LISTS + BOARD + ISSUE + ACCOUNT + extra + REDUCED_MOTION;
}
