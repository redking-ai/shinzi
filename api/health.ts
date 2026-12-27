import { adminAuth, adminDb } from "./_lib/firebaseAdmin.js";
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
    if (url.searchParams.get("check") === "users") {
      const provided = (url.searchParams.get("token") || "").trim();
      const expected = (process.env.ADMIN_CHECK_TOKEN || process.env.IG_VERIFY_TOKEN || "").trim();
      if (!expected || provided !== expected) {
        return new Response("Forbidden", { status: 403 });
      }
      try {
        const [authRes, fsSnap] = await Promise.all([
          adminAuth.listUsers(1000),
          adminDb.collection("users").get(),
        ]);
        const fsMap = new Map<string, any>();
        fsSnap.forEach((docSnap) => {
          fsMap.set(docSnap.id, docSnap.data() || {});
        });

        const seen = new Set<string>();
        const users: any[] = [];

        for (const u of authRes.users) {
          seen.add(u.uid);
          const f = fsMap.get(u.uid) || {};
          users.push({
            uid: u.uid,
            username: f.username || "",
            displayName: f.displayName || u.displayName || "",
            email: u.email || f.email || "",
            createdAt: u.metadata?.creationTime || "",
            lastSignIn: u.metadata?.lastSignInTime || "",
            inAuth: true,
            inFirestore: fsMap.has(u.uid),
          });
        }

        // Include any Firestore-only user docs missing from Auth
        for (const [id, f] of fsMap.entries()) {
          if (seen.has(id)) continue;
          users.push({
            uid: id,
            username: f.username || "",
            displayName: f.displayName || "",
            email: f.email || "",
            createdAt: "",
            lastSignIn: "",
            inAuth: false,
            inFirestore: true,
          });
        }

        return Response.json({
          ok: true,
          totalAuthUsers: authRes.users.length,
          totalFirestoreUsers: fsSnap.size,
          totalUnique: users.length,
          users,
        });
      } catch (error) {
        return Response.json(
          {
            ok: false,
            error: error instanceof Error ? error.message : "Unknown error",
          },
          { status: 500 }
        );
      }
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
