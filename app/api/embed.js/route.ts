import { appBaseUrl } from "@/lib/config";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const clinic = url.searchParams.get("clinic") || url.searchParams.get("clinicId") || "northstar";
  const language = url.searchParams.get("lang") || "en";
  const position = url.searchParams.get("position") || "bottom-right";
  const base = appBaseUrl();
  const config = JSON.stringify({ base, clinic, language, position });
  const script = `(function(){
  var cfg=${config};
  var existing=document.getElementById('medibook-widget');
  if(existing) return;
  var wrap=document.createElement('div');
  wrap.id='medibook-widget';
  wrap.style='position:fixed;z-index:2147483000;'+cfg.position.split('-').join(':')+';';
  var iframe=document.createElement('iframe');
  iframe.src=cfg.base+'/widget?clinic='+encodeURIComponent(cfg.clinic)+'&lang='+encodeURIComponent(cfg.language);
  iframe.title='MediBook AI appointment assistant';
  iframe.setAttribute('allow','clipboard-write');
  iframe.style='width:min(400px,calc(100vw - 24px));height:min(680px,calc(100vh - 24px));border:0;border-radius:18px;box-shadow:0 18px 60px rgba(0,0,0,.22);background:#fff;';
  wrap.appendChild(iframe);
  document.body.appendChild(wrap);
})();`;
  return new Response(script, {
    headers: {
      "Content-Type": "text/javascript; charset=utf-8",
      "Cache-Control": "public, max-age=300",
    },
  });
}
