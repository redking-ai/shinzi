
import { adminDb } from "./_lib/firebaseAdmin.js";
import { decryptRefreshToken } from "./_lib/driveOAuth.js";

const avatarMemoryCache = new Map<string, { buffer: Buffer; mimeType: string }>();

function isValidImageBuffer(buf: Buffer): boolean {
  if (!buf || buf.length < 12) return false;
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return true;
  // GIF
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return true;
  // WebP: RIFF....WEBP
  if (
    buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
    buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
  ) return true;
  // MP4 / WebM
  if (buf.length >= 8 && (buf.toString("ascii", 4, 8) === "ftyp" || buf.toString("ascii", 0, 4) === "webm")) return true;
  return false;
}

function withTimeout<T>(promise: Promise<T>, ms = 8000): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error("Firestore timeout")), ms)
    ),
  ]);
}

function notFoundResponse(status = 404): Response {
  return new Response("Avatar unavailable", {
    status,
    headers: {
      "Cache-Control": "no-store, no-cache, must-revalidate",
      "Access-Control-Allow-Origin": "*",
    },
  });
}

function serveDataUriPreview(dataUri?: unknown): Response | null {
  if (typeof dataUri !== "string" || !dataUri.startsWith("data:image/")) {
    return null;
  }
  const commaIdx = dataUri.indexOf(",");
  if (commaIdx === -1) return null;
  const header = dataUri.slice(0, commaIdx);
  const b64 = dataUri.slice(commaIdx + 1);
  if (!b64) return null;
  const mime = header.split(";")[0].replace("data:", "") || "image/jpeg";
  const buf = Buffer.from(b64, "base64");
  if (!isValidImageBuffer(buf)) return null;
  return new Response(new Uint8Array(buf), {
    status: 200,
    headers: {
      "Content-Type": mime,
      "Content-Length": String(buf.length),
      "Cache-Control": "public, max-age=3600, s-maxage=86400",
      "Access-Control-Allow-Origin": "*",
    },
  });
}

export default {
  async fetch(request: Request): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
          "Access-Control-Allow-Headers": "Authorization, Content-Type, Range",
        },
      });
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed", { status: 405 });
    }

    let targetUid: string | null = null;
    let targetAssetId: string | null = null;

    try {
      const url = new URL(request.url);
      const uid = url.searchParams.get("uid");
      const username = url.searchParams.get("u");
      const assetId = url.searchParams.get("assetId");

      targetUid = uid;
      targetAssetId = assetId;

      // Instant RAM return if already assembled
      if (targetAssetId && avatarMemoryCache.has(targetAssetId)) {
        const cached = avatarMemoryCache.get(targetAssetId)!;
        if (isValidImageBuffer(cached.buffer)) {
          return new Response(new Uint8Array(cached.buffer), {
            status: 200,
            headers: {
              "Content-Type": cached.mimeType,
              "Content-Length": String(cached.buffer.length),
              "Cache-Control": "public, max-age=31536000, s-maxage=31536000, stale-while-revalidate=86400, immutable",
              "CDN-Cache-Control": "public, s-maxage=31536000",
              "Access-Control-Allow-Origin": "*",
            },
          });
        } else {
          avatarMemoryCache.delete(targetAssetId);
        }
      }

      if (!targetUid && username) {
        try {
          const snap = await withTimeout(
            adminDb
              .collection("users")
              .where("username", "==", username.toLowerCase().trim())
              .limit(1)
              .get()
          );
          if (!snap.empty) {
            targetUid = snap.docs[0].id;
            targetAssetId = snap.docs[0].data()?.profileAssetId;
          }
        } catch (uErr) {
          console.warn("Username lookup failed:", uErr);
        }
      }

      if (targetAssetId && avatarMemoryCache.has(targetAssetId)) {
        const cached = avatarMemoryCache.get(targetAssetId)!;
        if (isValidImageBuffer(cached.buffer)) {
          return new Response(new Uint8Array(cached.buffer), {
            status: 200,
            headers: {
              "Content-Type": cached.mimeType,
              "Content-Length": String(cached.buffer.length),
              "Cache-Control": "public, max-age=31536000, s-maxage=31536000, stale-while-revalidate=86400, immutable",
              "CDN-Cache-Control": "public, s-maxage=31536000",
              "Access-Control-Allow-Origin": "*",
            },
          });
        } else {
          avatarMemoryCache.delete(targetAssetId);
        }
      }

      if (!targetUid && !targetAssetId) {
        return notFoundResponse(400);
      }

      // Check if user has a direct photoURL in firestore
      if (targetUid && !targetAssetId) {
        try {
          const userDoc = await withTimeout(adminDb.collection("users").doc(targetUid).get());
          if (userDoc.exists) {
            const udata = userDoc.data();
            if (udata?.photoURL && typeof udata.photoURL === "string") {
              if (udata.photoURL.startsWith("http")) {
                return Response.redirect(udata.photoURL, 302);
              }
              if (udata.photoURL.startsWith("data:")) {
                const [header, b64] = udata.photoURL.split(",");
                const mime = header.split(";")[0].replace("data:", "") || "image/jpeg";
                return new Response(new Uint8Array(Buffer.from(b64, "base64")), {
                  headers: {
                    "Content-Type": mime,
                    "Cache-Control": "public, max-age=86400, s-maxage=604800",
                    "Access-Control-Allow-Origin": "*",
                  },
                });
              }
            }
            targetAssetId = udata?.profileAssetId;
          }
        } catch (userErr) {
          console.warn("User doc lookup failed (quota or network):", userErr);
        }
      }

      if (!targetAssetId) {
        return notFoundResponse(404);
      }

      if (avatarMemoryCache.has(targetAssetId)) {
        const cached = avatarMemoryCache.get(targetAssetId)!;
        return new Response(new Uint8Array(cached.buffer), {
          status: 200,
          headers: {
            "Content-Type": cached.mimeType,
            "Content-Length": String(cached.buffer.length),
            "Cache-Control": "public, max-age=31536000, s-maxage=31536000, stale-while-revalidate=86400, immutable",
            "CDN-Cache-Control": "public, s-maxage=31536000",
            "Access-Control-Allow-Origin": "*",
          },
        });
      }

      let assetDoc;
      try {
        assetDoc = await withTimeout(adminDb.collection("assets").doc(targetAssetId).get());
      } catch (assetErr) {
        return notFoundResponse(503);
      }

      if (!assetDoc || !assetDoc.exists) {
        return notFoundResponse(404);
      }

      const asset = assetDoc.data();
      const providerFileId = asset?.providerFileId;
      const ownerUid = asset?.ownerUid || targetUid;
      const mimeType = asset?.mimeType || "image/jpeg";

      // 1. If media is stored via Firestore chunks (supports GIFs / media up to 10MB)
      if (asset?.chunkCount && typeof asset.chunkCount === "number" && asset.chunkCount > 0) {
        let fullBuffer: Buffer = Buffer.alloc(0);
        try {
          const chunkCount = asset.chunkCount;
          const chunkDocs = await withTimeout(
            Promise.all(
              Array.from({ length: chunkCount }, (_, i) =>
                adminDb.collection("mediaChunks").doc(`${targetAssetId}_${i}`).get()
              )
            ),
            3000
          );

          const buffers = chunkDocs.map((doc) => {
            const raw = doc.data()?.data;
            if (Buffer.isBuffer(raw)) return raw;
            if (raw && typeof (raw as any).toBuffer === "function") return (raw as any).toBuffer();
            if (raw instanceof Uint8Array) return Buffer.from(raw);
            if (typeof raw === "string") return Buffer.from(raw, "base64");
            return Buffer.alloc(0);
          });

          fullBuffer = Buffer.concat(buffers);
          if (fullBuffer.length > 0) {
            avatarMemoryCache.set(targetAssetId, { buffer: fullBuffer, mimeType });
          }
        } catch (cErr) {
          console.warn("Failed to read chunks within timeout:", cErr);
          const previewRes = serveDataUriPreview(asset?.dataUriPreview);
          if (previewRes) return previewRes;
          return notFoundResponse(503);
        }

        const totalLength = fullBuffer.length;
        if (totalLength === 0) {
          const previewRes = serveDataUriPreview(asset?.dataUriPreview);
          if (previewRes) return previewRes;
          return notFoundResponse(404);
        }
        const rangeHeader = request.headers.get("Range") || request.headers.get("range");

        if (rangeHeader && rangeHeader.startsWith("bytes=")) {
          const parts = rangeHeader.replace(/bytes=/, "").split("-");
          const start = parseInt(parts[0], 10);
          const end = parts[1] ? parseInt(parts[1], 10) : totalLength - 1;

          if (!isNaN(start) && start < totalLength) {
            const chunkEnd = Math.min(end, totalLength - 1);
            const chunk = fullBuffer.subarray(start, chunkEnd + 1);
            return new Response(new Uint8Array(chunk), {
              status: 206,
              headers: {
                "Content-Range": `bytes ${start}-${chunkEnd}/${totalLength}`,
                "Accept-Ranges": "bytes",
                "Content-Length": String(chunk.length),
                "Content-Type": mimeType,
                "Cache-Control": "public, max-age=31536000, s-maxage=31536000, stale-while-revalidate=86400, immutable",
                "CDN-Cache-Control": "public, s-maxage=31536000",
                "Access-Control-Allow-Origin": "*",
              },
            });
          }
        }

        return new Response(new Uint8Array(fullBuffer), {
          status: 200,
          headers: {
            "Content-Type": mimeType,
            "Content-Length": String(totalLength),
            "Accept-Ranges": "bytes",
            "Cache-Control": "public, max-age=31536000, s-maxage=31536000, stale-while-revalidate=86400, immutable",
            "CDN-Cache-Control": "public, s-maxage=31536000",
            "Access-Control-Allow-Origin": "*",
          },
        });
      }

      // 2. If media has a direct URL or data URI stored
      if (asset?.mediaUrl && typeof asset.mediaUrl === "string") {
        if (asset.mediaUrl.startsWith("http")) {
          return Response.redirect(asset.mediaUrl, 302);
        }
        if (asset.mediaUrl.startsWith("data:")) {
          const [header, b64] = asset.mediaUrl.split(",");
          const mime = header.split(";")[0].replace("data:", "") || mimeType;
          return new Response(new Uint8Array(Buffer.from(b64, "base64")), {
            headers: {
              "Content-Type": mime,
              "Cache-Control": "public, max-age=31536000, s-maxage=31536000, stale-while-revalidate=86400, immutable",
              "CDN-Cache-Control": "public, s-maxage=31536000",
              "Access-Control-Allow-Origin": "*",
            },
          });
        }
      }

      // Check if asset has a direct dataUriPreview stored as backup
      if (asset?.dataUriPreview && typeof asset.dataUriPreview === "string" && asset.dataUriPreview.startsWith("data:")) {
        const [header, b64] = asset.dataUriPreview.split(",");
        const mime = header.split(";")[0].replace("data:", "") || mimeType;
        const buf = Buffer.from(b64, "base64");
        if (isValidImageBuffer(buf)) {
          avatarMemoryCache.set(targetAssetId, { buffer: buf, mimeType: mime });
          return new Response(new Uint8Array(buf), {
            headers: {
              "Content-Type": mime,
              "Cache-Control": "public, max-age=31536000, s-maxage=31536000, stale-while-revalidate=86400, immutable",
              "CDN-Cache-Control": "public, s-maxage=31536000",
              "Access-Control-Allow-Origin": "*",
            },
          });
        }
      }

      if (!providerFileId) {
        return new Response("Provider file ID not found", { status: 404 });
      }

      if (!ownerUid) {
        return new Response("Owner UID not found", { status: 404 });
      }

      // Fetch owner's encrypted refresh token
      const tokenDoc = await adminDb
        .collection("privateDriveTokens")
        .doc(ownerUid)
        .get();

      if (!tokenDoc.exists) {
        return Response.redirect(`https://lh3.googleusercontent.com/d/${encodeURIComponent(String(providerFileId))}=s800`, 302);
      }

      const encryptedToken = tokenDoc.data()?.encryptedRefreshToken;
      const clientId = process.env.GOOGLE_CLIENT_ID;
      const clientSecret = process.env.GOOGLE_CLIENT_SECRET;

      if (!encryptedToken || !clientId || !clientSecret) {
        return Response.redirect(`https://lh3.googleusercontent.com/d/${encodeURIComponent(String(providerFileId))}=s800`, 302);
      }

      let accessToken: string | null = null;
      try {
        const refreshToken = decryptRefreshToken(encryptedToken);
        const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({
            client_id: clientId,
            client_secret: clientSecret,
            refresh_token: refreshToken,
            grant_type: "refresh_token",
          }),
        });

        if (tokenRes.ok) {
          const tokenData = await tokenRes.json();
          accessToken = tokenData.access_token || null;
        }
      } catch (tokenErr) {
        console.warn("Token refresh error in avatar API:", tokenErr);
      }

      let driveRes: Response | null = null;
      if (accessToken) {
        try {
          driveRes = await fetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(providerFileId)}?alt=media`,
            {
              headers: {
                Authorization: `Bearer ${accessToken}`,
              },
            }
          );
        } catch (fetchErr) {
          console.warn("Drive API fetch error in avatar API:", fetchErr);
        }
      }

      if (!driveRes || !driveRes.ok) {
        // Fallback: Try public Google CDN URL (strictly require image content-type, reject HTML login pages)
        try {
          const publicRes = await fetch(
            `https://lh3.googleusercontent.com/d/${encodeURIComponent(providerFileId)}=s800`,
            { redirect: "manual" }
          );
          const cType = publicRes.headers.get("content-type") || "";
          if (publicRes.ok && cType.toLowerCase().startsWith("image/")) {
            const arrayBuffer = await publicRes.arrayBuffer();
            const fullBuffer = Buffer.from(arrayBuffer);
            if (fullBuffer.length > 0 && isValidImageBuffer(fullBuffer)) {
              avatarMemoryCache.set(targetAssetId, { buffer: fullBuffer, mimeType: cType });
              return new Response(new Uint8Array(fullBuffer), {
                status: 200,
                headers: {
                  "Content-Type": cType,
                  "Content-Length": String(fullBuffer.length),
                  "Cache-Control": "public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400",
                  "CDN-Cache-Control": "public, s-maxage=604800",
                  "Access-Control-Allow-Origin": "*",
                },
              });
            }
          }
        } catch {}

        const previewRes = serveDataUriPreview(asset?.dataUriPreview);
        if (previewRes) return previewRes;
        return notFoundResponse(502);
      }

      const driveContentType = driveRes.headers.get("content-type") || "";
      if (driveContentType && !driveContentType.toLowerCase().startsWith("image/") && !driveContentType.toLowerCase().startsWith("video/") && !driveContentType.toLowerCase().startsWith("application/octet-stream")) {
        const previewRes = serveDataUriPreview(asset?.dataUriPreview);
        if (previewRes) return previewRes;
        return notFoundResponse(502);
      }

      const arrayBuffer = await driveRes.arrayBuffer();
      const fullBuffer = Buffer.from(arrayBuffer);
      if (!isValidImageBuffer(fullBuffer)) {
        const previewRes = serveDataUriPreview(asset?.dataUriPreview);
        if (previewRes) return previewRes;
        return notFoundResponse(502);
      }
      const totalLength = fullBuffer.length;
      const rangeHeader = request.headers.get("Range") || request.headers.get("range");

      if (rangeHeader && rangeHeader.startsWith("bytes=")) {
        const parts = rangeHeader.replace(/bytes=/, "").split("-");
        const start = parseInt(parts[0], 10);
        const end = parts[1] ? parseInt(parts[1], 10) : totalLength - 1;

        if (!isNaN(start) && start < totalLength) {
          const chunkEnd = Math.min(end, totalLength - 1);
          const chunk = fullBuffer.subarray(start, chunkEnd + 1);
          return new Response(new Uint8Array(chunk), {
            status: 206,
            headers: {
              "Content-Range": `bytes ${start}-${chunkEnd}/${totalLength}`,
              "Accept-Ranges": "bytes",
              "Content-Length": String(chunk.length),
              "Content-Type": mimeType,
              "Cache-Control": "public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400",
              "CDN-Cache-Control": "public, s-maxage=604800",
              "Access-Control-Allow-Origin": "*",
            },
          });
        }
      }

      return new Response(new Uint8Array(fullBuffer), {
        status: 200,
        headers: {
          "Content-Type": mimeType,
          "Content-Length": String(totalLength),
          "Accept-Ranges": "bytes",
          "Cache-Control": "public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400",
          "CDN-Cache-Control": "public, s-maxage=604800",
          "Access-Control-Allow-Origin": "*",
        },
      });
    } catch (e: any) {
      console.error("Avatar endpoint error:", e);
      if (targetAssetId && avatarMemoryCache.has(targetAssetId)) {
        const cached = avatarMemoryCache.get(targetAssetId)!;
        if (isValidImageBuffer(cached.buffer)) {
          return new Response(new Uint8Array(cached.buffer), {
            status: 200,
            headers: {
              "Content-Type": cached.mimeType,
              "Content-Length": String(cached.buffer.length),
              "Cache-Control": "public, max-age=31536000, s-maxage=31536000, stale-while-revalidate=86400, immutable",
              "CDN-Cache-Control": "public, s-maxage=31536000",
              "Access-Control-Allow-Origin": "*",
            },
          });
        } else {
          avatarMemoryCache.delete(targetAssetId);
        }
      }
      return notFoundResponse(500);
    }
  },
};
