import { readState } from "../../server/cloud-state.mjs";
import { dispatchDueTodayPush } from "../../server/web-push.mjs";

export default {
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(
      (async () => {
        for (let step = 0; step < 3; step++) {
          if (step > 0) {
            await new Promise((resolve) => setTimeout(resolve, 10000));
          }
          const { state } = await readState(env.DB);
          const result = await dispatchDueTodayPush(env.DB, state, env, {
            onlyUserId: null,
            forceTest: false,
          });
          console.log(
            JSON.stringify({
              event: "luciana_cron_push",
              step,
              ...result,
            }),
          );
          if (!result.dueTodayCount || result.noSubscriptions) break;
        }
      })(),
    );
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health") {
      return Response.json({
        ok: true,
        worker: "luciana-notifier",
        vapid_configured: Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY),
      });
    }
    return new Response("Luciana Scheduled Push Notifier", { status: 200 });
  },
};
