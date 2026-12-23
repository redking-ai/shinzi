import { adminDb } from "./_lib/firebaseAdmin.js";
import musicHandler from "./_lib/musicHandler.js";
import searchHandler from "./_lib/searchHandler.js";
import instagramWebhook from "./_lib/instagramWebhook.js";

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.searchParams.get("action") === "ig_webhook" || url.searchParams.has("hub.mode")) {
      return instagramWebhook.fetch(request);
    }
    if (url.pathname.startsWith("/api/search") || url.searchParams.has("mode")) {
      return searchHandler.fetch(request);
    }
    if (url.searchParams.has("action")) {
      return musicHandler.fetch(request);
    }
    const checkFirebase = url.searchParams.get("firebase") === "1" || url.searchParams.get("check") === "firebase";

    if (checkFirebase) {
      try {
        await adminDb.listCollections();
        return Response.json({
          ok: true,
          service: "shinzi-backend",
          firebaseAdmin: "connected",
          firestore: "connected",
        });
      } catch (error) {
        return Response.json(
          {
            ok: false,
            service: "shinzi-backend",
            error: error instanceof Error ? error.message : "Unknown error",
          },
          { status: 500 }
        );
      }
    }

    return Response.json({
      ok: true,
      service: "shinzi-backend",
    });
  },
};
