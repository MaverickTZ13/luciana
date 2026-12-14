import { readState } from "../../server/cloud-state.mjs";
import { dispatchDueTodayPush } from "../../server/web-push.mjs";

export default {
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(
      (async () => {
        const { state } = await readState(env.DB);
        const result = await dispatchDueTodayPush(env.DB, state, env, {
          onlyUserId: null,
          forceTest: false,
          respectInterval: true,
        });
        console.log(
          JSON.stringify({
            event: "luciana_cron_push",
            interval_minutes: 10,
            ...result,
          }),
        );
      })(),
    );
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health") {
      return Response.json({
        ok: true,
        worker: "luciana-notifier",
        interval_minutes: 10,
        vapid_configured: Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY),
      });
    }
    return new Response("Luciana Scheduled Push Notifier (every 10 min)", {
      status: 200,
    });
  },
};
