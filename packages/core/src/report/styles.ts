export const styles = `
:root{color-scheme:light dark;--bg:#fbfbfa;--panel:#fff;--ink:#1c1f23;--soft:#5d646d;--line:#dfe1e4;--code:#f1f2f3;--good:#16704a;--warn:#8a5a00;--bad:#b3261e;--tool:#50569b}
@media(prefers-color-scheme:dark){:root{--bg:#15171a;--panel:#1d2024;--ink:#eceef0;--soft:#a0a7b0;--line:#33383e;--code:#272b30;--good:#63c698;--warn:#e0ad4c;--bad:#ff8d84;--tool:#a9b0f5}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.55 system-ui,sans-serif}
header,main{max-width:1000px;margin:0 auto;padding:0 20px}header{padding-top:32px}main{padding-bottom:80px}
.brand{margin:0;font-weight:600;color:var(--soft)}h1{font-size:30px;line-height:1.2;margin:4px 0}.meta{color:var(--soft);margin:0;overflow-wrap:anywhere}
h2{font-size:20px;margin:40px 0 12px}h3{font-size:17px;margin:0 0 4px}h4{font-size:14px;margin:16px 0 6px}p{margin:0 0 8px}a{color:inherit}
.scroll{overflow-x:auto}table{width:100%;border-collapse:collapse}th,td{text-align:left;vertical-align:top;padding:12px 12px 12px 0;border-bottom:1px solid var(--line)}
th small{display:block;font-weight:400;color:var(--soft)}thead th{font-size:13px;color:var(--soft)}
.badge{font-size:13px;font-weight:600;white-space:nowrap;color:var(--good)}.badge.flaky{color:var(--warn)}.badge.blocked{color:var(--bad)}.badge.error{color:var(--tool)}
.badge::before{content:"";display:inline-block;width:8px;height:8px;border-radius:50%;background:currentColor;margin-right:6px}
.issue{background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:18px 20px;margin-bottom:16px}
.where{font-size:13px;color:var(--soft)}.where::first-letter{text-transform:uppercase}.critical .where,.high .where{color:var(--bad)}
.evidence{margin:0;padding:0;list-style:none}.evidence li,.problem{font:13px/1.5 ui-monospace,monospace;background:var(--code);padding:6px 10px;border-radius:4px;margin-bottom:4px;overflow-wrap:anywhere}
.prompt{position:relative}.prompt pre{margin:0;background:var(--code);border-radius:6px;padding:44px 14px 14px;white-space:pre-wrap;overflow-wrap:anywhere;font:13px/1.55 ui-monospace,monospace}
.prompt button{position:absolute;top:8px;right:8px;font:inherit;font-size:13px;padding:3px 10px;border:1px solid var(--line);border-radius:5px;background:var(--panel);color:var(--ink);cursor:pointer}
.check{padding:20px 0;border-bottom:1px solid var(--line);scroll-margin-top:12px}.device{font-weight:400;color:var(--soft);margin:0 8px}
details{margin-top:8px}summary{cursor:pointer;font-weight:600}summary span{font-weight:400;color:var(--soft);margin-left:6px}
.session{padding-top:12px}video{display:block;width:100%;max-width:640px;border:1px solid var(--line);border-radius:6px;background:#000}.mobile video{max-width:260px}
.session ol{padding-left:26px;margin:16px 0 0}.session li{padding:12px 0 12px 4px;border-top:1px solid var(--line)}.session li>div{min-width:0}
.session li{display:grid;grid-template-columns:minmax(0,1fr) 180px;gap:20px;position:relative;counter-increment:step}.session ol{list-style:none;counter-reset:step}
.session li::before{content:counter(step);position:absolute;left:-24px;color:var(--soft)}.trouble::before{color:var(--bad)!important;font-weight:700}
.session li p{margin-bottom:4px;color:var(--soft)}.session li .action{font-weight:600;color:var(--ink);overflow-wrap:anywhere}.session li .outcome{color:var(--warn)}.trouble .problem{color:var(--bad)!important}
.session code{font-weight:400;background:var(--code);padding:1px 5px;border-radius:3px}img{display:block;max-width:100%;max-height:200px;border:1px solid var(--line);border-radius:4px}
@media(max-width:560px){.session li{grid-template-columns:1fr}}
`;
