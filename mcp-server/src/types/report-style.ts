// Static CSS only. Reports work offline in a browser without scripts or fonts.
export const reportStyle = `
:root{--ink:#172944;--quiet:#52617c;--paper:#fff;--line:#dce4ef;--sea:#006d65;--mint:#78f3cd;--violet:#5143bd;--honey:#ffdb73}
*{box-sizing:border-box}
body{margin:0;color:var(--ink);background:#eff3f9;font:15px/1.53 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-variant-numeric:tabular-nums;overflow-wrap:anywhere;-webkit-print-color-adjust:exact;print-color-adjust:exact}
main{width:min(1140px,100%);margin:auto;padding:20px}
a{color:var(--violet);text-decoration-thickness:1px;text-underline-offset:3px}
h1,h2,h3,h4,p{margin:0 0 .6em}h1,h2,h3{line-height:1.13;letter-spacing:-.03em}
h1{font-size:clamp(30px,5.3vw,54px);max-width:23ch;margin:.2em 0}
h2{font-size:clamp(24px,3vw,32px)}h3{font-size:21px;margin-top:22px}h4{font-size:16px;margin-top:18px}
p{max-width:95ch}ul{padding-left:20px}li{margin:5px 0}
header,section{border:1px solid var(--line);border-radius:20px;background:white;padding:clamp(16px,3vw,32px);margin-bottom:18px;scroll-margin-top:12px}
header{background:linear-gradient(112deg,#152641 10%,#29346d 66%,#5746b3);border:0;color:white;position:relative;overflow:hidden;padding-bottom:24px}
header:before{content:"";position:absolute;inset:-390px -250px auto auto;transform:rotate(-27deg);height:570px;width:810px;border-radius:48%;box-shadow:0 0 0 2px #ffffff25,0 0 0 21px #1f26562b,0 0 0 23px #ffffff30,0 0 0 42px #1f26562b,0 0 0 44px #ffffff30,0 0 0 63px #1f26562b,0 0 0 65px #ffffff30}
header>*{position:relative}header p{color:#e0e6ff;margin:0}
.kicker{font-size:11px;font-weight:800;letter-spacing:.13em;text-transform:uppercase;color:var(--sea)}
header .kicker{color:var(--mint)}header .kicker:before{content:"";background:repeating-linear-gradient(90deg,var(--mint) 0 4px,transparent 4px 7px);display:inline-block;width:19px;height:11px;margin-right:10px;transform:skew(-27deg);vertical-align:-1px}
nav{display:flex;flex-wrap:wrap;gap:8px;margin-top:22px}nav a{display:flex;gap:7px;align-items:center;color:white;text-decoration:none;background:#10173970;border:1px solid #d5deff50;border-radius:36px;padding:4px 13px 4px 4px;font-size:13px;font-weight:650}
nav a:hover,nav a:focus-visible{background:#5651ad}
.art{flex-shrink:0;display:block;background-position:center;background-repeat:no-repeat;background-size:cover;background-color:#e4e6f4;border-radius:10px;position:relative;overflow:hidden}
.face{border-radius:50%;width:74px;aspect-ratio:1;border:2px solid white;box-shadow:0 0 0 1px #cfdaea}
nav .face{width:36px;border:0;box-shadow:none}.missing{background:#dce4ef;color:#53617e;display:grid;place-items:center;font-size:11px;font-weight:700}
.runner{display:flex;gap:16px;align-items:center;margin-bottom:16px}
.runner h2{margin:3px 0}.runner small,.muted,small{font-size:13px;color:var(--quiet)}
.scroll{overflow-x:auto;margin:8px 0 18px;max-width:100%;border:1px solid var(--line);border-radius:10px}
table{width:100%;border-spacing:0;border-collapse:collapse;font-size:13px;line-height:1.45}
th,td{padding:10px 12px;text-align:left;vertical-align:top}th{background:#edf1f8;font-size:12px;color:#425372;white-space:nowrap}td{border-top:1px solid #e6ecf4}
tbody tr:nth-child(even){background:#f8fafd}tr:hover td{background:#f1f8fb}
.numeric td,.numeric th{white-space:nowrap;text-align:right}.numeric td:first-child,.numeric th:first-child{text-align:left}
.words{min-width:500px}.words td:last-child{min-width:220px}
.track{height:7px;border-radius:6px;min-width:120px;background:#dce3f2;position:relative;margin:7px 0}
.track i,.track b{position:absolute;height:100%;background:#53bca7;border-radius:4px}
.track b{height:15px;top:-4px;width:3px;background:#19294d}
.runners td{vertical-align:middle}.runners a{display:flex;align-items:center;gap:10px;font-weight:700;text-decoration:none}.runners .face{width:43px}.runners small{display:block;font-weight:400}.runners td:nth-child(2){font-size:17px;font-weight:750;color:var(--sea)}
.deck{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:10px;margin:17px 0 22px}
.deck a{text-decoration:none;min-width:0;color:var(--ink);font-size:13px;font-weight:700;line-height:1.28}
.deck .art{aspect-ratio:4/5;margin-bottom:8px;border:1px solid #0001;background-position:center 25%}
.deck small{display:block;margin:4px 0;font-size:12px}.rental .art{outline:3px solid #efa723;outline-offset:-2px}
.rental .art:after{content:"★ RENTAL";position:absolute;bottom:0;left:0;padding:4px 8px;font-size:10px;background:var(--honey);color:#553300;border-top-right-radius:9px}
details{border:1px solid var(--line);border-radius:12px;padding:0 15px;margin-top:12px;background:white}
summary{cursor:pointer;color:var(--violet);font-weight:700;padding:14px 0;overflow-wrap:anywhere}
details[open]{padding-bottom:12px}details[open]>summary{border-bottom:1px solid var(--line);margin-bottom:15px}
details:target,section:target{border-color:#8981da}
.callout{border-left:4px solid #53bca7;padding:12px 16px;background:#edf9f6;max-width:100%;border-radius:0 9px 9px 0;margin:13px 0}
.top{display:inline-block;margin-top:20px;font-size:13px;font-weight:600}
.refart{width:80px;aspect-ratio:4/5;float:right;margin:0 0 10px 14px}
@media(max-width:700px){main{padding:8px}header,section{border-radius:14px;margin-bottom:10px;padding:15px}header{padding:19px 16px}nav{gap:7px}nav a{font-size:12px}nav .face{width:30px}
.deck{grid-template-columns:repeat(3,minmax(0,1fr));gap:10px 7px}.deck a{font-size:12px}.runner{gap:11px}.face{width:56px}details{padding:0 10px}
th,td{padding:8px 9px}.scroll{border-radius:7px}.numeric th:first-child,.numeric td:first-child{position:sticky;left:0;z-index:1;max-width:145px;white-space:normal;box-shadow:1px 0 0 var(--line)}
.numeric td:first-child{background:white}.runners .face{width:33px}.runners a{gap:6px}.runners small{font-size:11px}}
header .hero{position:absolute;width:270px;right:4%;bottom:0;height:100%;background-color:transparent;background-position:center 20%;background-size:cover;filter:drop-shadow(0 5px 10px #121e5770);border-radius:0}
header .hero.missing{display:none}header h1,header p{max-width:70%}header nav a{background:#122048df}header .coverage{color:var(--mint);font-weight:650;font-size:14px;margin-top:3px}
.strip{display:grid;grid-template-columns:repeat(6,1fr);gap:8px;max-width:570px;margin-bottom:12px}
.strip .art{aspect-ratio:4/5}.strip .loan{outline:3px solid #efa723;outline-offset:-2px}
.evidence{display:inline-block;margin-bottom:13px;font-weight:650;font-size:13px}
@media(max-width:850px){header .hero{display:none}header h1,header p{max-width:100%}}
@media(max-width:700px){
.numeric:not(.runners) :is(td,th):first-child{min-width:112px;max-width:135px;white-space:normal;overflow-wrap:break-word}
.runners{border-collapse:separate}.runners thead{display:none}
.runners,.runners tbody{display:block;width:100%}
.runners tr{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));align-items:center;padding:11px 12px;gap:4px 5px}
.runners tr+tr{border-top:1px solid var(--line)}
.runners tr td,.runners tr td:first-child{position:static;max-width:none;min-width:0;box-shadow:none;background:transparent;border:0;padding:0;white-space:normal;text-align:center;grid-column:span 2}
.runners tr td:nth-child(1){grid-column:span 4;text-align:left}.runners tr td:nth-child(2){text-align:right;font-size:16px}.runners tr td:nth-child(3){grid-column:1/-1}
.runners tr td:nth-child(7),.runners tr td:nth-child(8){grid-column:span 3;font-size:12px;color:var(--quiet);margin-top:5px}
.runners td:before{display:block;color:var(--quiet);font-size:10px;font-weight:600;letter-spacing:.03em}
.runners td:nth-child(2):before{content:"MEAN"}.runners td:nth-child(4):before{content:"P10"}.runners td:nth-child(5):before{content:"P50"}.runners td:nth-child(6):before{content:"P90"}
.runners td:nth-child(7):before{content:"P10 SP"}.runners td:nth-child(8):before{content:"RENTAL"}.runners .face{width:42px}
}
@media print{body{background:white;font-size:10pt}main{padding:0}section{break-before:page;border:0;padding:0}header+section{break-before:auto}nav,.top{display:none}.scroll{overflow:visible}.words{min-width:0}table{font-size:8pt}td,th{padding:4px}tr,.deck,.runner{break-inside:avoid}details::details-content{display:block;content-visibility:visible}}
`;
