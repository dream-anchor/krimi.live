// Cloudflare-Worker „krimi-live-rebuild“, Cron 5 23 * * * (UTC).
// Stößt täglich den Neubau von krimi.live an, damit die Terminliste aktuell bleibt.
// Secret: DEPLOY_HOOK_URL (Deploy Hook des Pages-Projekts krimi-live, Branch main).
export default {
  async scheduled(_event, env) {
    const r = await fetch(env.DEPLOY_HOOK_URL, { method: 'POST' });
    if (!r.ok) throw new Error(`Deploy Hook antwortet mit HTTP ${r.status}`);
  },
};
