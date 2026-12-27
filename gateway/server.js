/**
 * gateway/server.js  -  API Gateway (SOA katman 6: Entegrasyon katmanı)
 *
 * Vue.js ön yüzün konuşacağı TEK giriş noktası. Arkadaki servisleri çağırır:
 *   talep      -> http://localhost:8001  (Python/FastAPI, REST)
 *   envanter   -> http://localhost:8002  (Python/FastAPI, REST; gRPC eklenecek)
 *   eslestirme -> http://localhost:8003  (Python/FastAPI, REST)
 * Ayrıca hazır (dış) API kullanır: AFAD deprem servisi.
 *
 * Çalıştırma (gateway klasöründe, cmd'de):
 *   npm install
 *   npm start          -> http://localhost:3000/api/health
 */
const path = require("path");
const express = require("express");
const cors = require("cors");
const soap = require("soap");
const grpc = require("@grpc/grpc-js");
const protoLoader = require("@grpc/proto-loader");

const PORT = process.env.PORT || 3000;
const TALEP_URL = process.env.TALEP_URL || "http://localhost:8001";
const ENVANTER_URL = process.env.ENVANTER_URL || "http://localhost:8002";
const ESLESTIRME_URL = process.env.ESLESTIRME_URL || "http://localhost:8003";
const BILDIRIM_URL = process.env.BILDIRIM_URL || "http://localhost:8004";
const ENVANTER_GRPC = process.env.ENVANTER_GRPC || "127.0.0.1:50051";
const PROTO_YOLU =
  process.env.PROTO_YOLU || path.join(__dirname, "..", "proto", "envanter.proto");
const AFAD_URL = "https://deprem.afad.gov.tr/apiv2/event/filter";

const app = express();
app.use(cors());
app.use(express.json());

// ----------------------------------------------------------------------
// gRPC istemcisi: envanter servisiyle gRPC üzerinden konuşur
// Sözleşme: ../proto/envanter.proto (Python sunucusuyla ortak)
// ----------------------------------------------------------------------
const paketTanimi = protoLoader.loadSync(PROTO_YOLU, {
  keepCase: true, // alan adları snake_case kalır
  longs: Number,
  defaults: true,
});
const envanterPaketi = grpc.loadPackageDefinition(paketTanimi).envanter;
const envanterGrpc = new envanterPaketi.EnvanterService(
  ENVANTER_GRPC,
  grpc.credentials.createInsecure()
);

const grpcCagir = (metot, istek) =>
  new Promise((resolve, reject) => {
    envanterGrpc[metot](istek, { deadline: Date.now() + 5000 }, (hata, yanit) =>
      hata ? reject(hata) : resolve(yanit)
    );
  });

const GRPC_HTTP = {
  [grpc.status.NOT_FOUND]: 404,
  [grpc.status.FAILED_PRECONDITION]: 409,
  [grpc.status.INVALID_ARGUMENT]: 422,
  [grpc.status.UNAVAILABLE]: 503,
  [grpc.status.DEADLINE_EXCEEDED]: 504,
};
const grpcHata = (res, hata) =>
  res.status(GRPC_HTTP[hata.code] ?? 500).json({
    detail: hata.code === grpc.status.UNAVAILABLE
      ? `Envanter gRPC servisine ulaşılamadı (${ENVANTER_GRPC})`
      : hata.details || hata.message,
    protokol: "gRPC",
    grpcKod: hata.code,
  });

// ----------------------------------------------------------------------
// SOAP istemcisi: bildirim servisiyle SOAP üzerinden konuşur
// Sözleşme: ../services/bildirim/bildirim.wsdl (servisin kendi adresinden okunur)
// ----------------------------------------------------------------------
let bildirimIstemci = null;
async function bildirimSoap() {
  if (!bildirimIstemci) {
    bildirimIstemci = await soap.createClientAsync(`${BILDIRIM_URL}/bildirim?wsdl`, {
      wsdl_options: { timeout: 4000 },
    });
    bildirimIstemci.setEndpoint(`${BILDIRIM_URL}/bildirim`);
  }
  return bildirimIstemci;
}
const soapHata = (e) =>
  e?.root?.Envelope?.Body?.Fault?.Reason?.Text || e?.message || "Bilinmeyen SOAP hatası";

// ----------------------------------------------------------------------
// Yönlendirme yardımcısı: isteği ilgili servise iletir, yanıtı olduğu gibi döner
// ----------------------------------------------------------------------
const ilet = (base, hedef) => async (req, res) => {
  const yol = hedef.replace(/:(\w+)/g, (_, k) => encodeURIComponent(req.params[k]));
  const sorgu = new URLSearchParams(req.query).toString();
  const url = `${base}${yol}${sorgu ? "?" + sorgu : ""}`;
  const govdeVar = !["GET", "HEAD"].includes(req.method);
  try {
    const r = await fetch(url, {
      method: req.method,
      headers: { "Content-Type": "application/json" },
      body: govdeVar ? JSON.stringify(req.body ?? {}) : undefined,
      signal: AbortSignal.timeout(8000),
    });
    const metin = await r.text();
    res
      .status(r.status)
      .type(r.headers.get("content-type") || "application/json")
      .send(metin);
  } catch (hata) {
    res.status(503).json({ detail: `Servise ulaşılamadı: ${base}` });
  }
};

// ----------------------------------------------------------------------
// Sağlık kontrolü: tüm servislere bakar
// ----------------------------------------------------------------------
app.get("/api/health", async (req, res) => {
  const servisler = {
    talep: TALEP_URL,
    envanter: ENVANTER_URL,
    eslestirme: ESLESTIRME_URL,
  };
  const sonuc = { gateway: "ok" };
  await Promise.all(
    Object.entries(servisler).map(async ([ad, url]) => {
      try {
        const r = await fetch(`${url}/health`, { signal: AbortSignal.timeout(3000) });
        sonuc[ad] = r.ok ? "ok" : `hata (${r.status})`;
      } catch {
        sonuc[ad] = "ulaşılamıyor";
      }
    })
  );
  res.json(sonuc);
});

// ----------------------------------------------------------------------
// Talep servisi
// ----------------------------------------------------------------------
app.get("/api/requests", ilet(TALEP_URL, "/requests"));
app.post("/api/requests", ilet(TALEP_URL, "/requests"));
app.get("/api/requests/:id", ilet(TALEP_URL, "/requests/:id"));
app.patch("/api/requests/:id/status", ilet(TALEP_URL, "/requests/:id/status"));
app.delete("/api/requests/:id", ilet(TALEP_URL, "/requests/:id"));

// ----------------------------------------------------------------------
// Envanter servisi (stok uçları ileride gRPC'ye taşınacak)
// ----------------------------------------------------------------------
app.post("/api/stock", ilet(ENVANTER_URL, "/stock")); // REST

// --- gRPC ile çalışan uçlar ---
app.get("/api/stock", async (req, res) => {
  try {
    const yanit = await grpcCagir("StokListele", {
      warehouse_id: req.query.warehouseId || "",
      product: req.query.product || "",
      limit: parseInt(req.query.limit, 10) || 50,
    });
    res.json({
      protokol: "gRPC",
      stok: yanit.kalemler.map((k) => ({
        _id: k.id,
        warehouseId: k.warehouse_id,
        product: k.product,
        quantity: k.quantity,
        reservedQuantity: k.reserved_quantity,
        available: k.available,
      })),
    });
  } catch (hata) {
    grpcHata(res, hata);
  }
});

app.post("/api/reservations", async (req, res) => {
  const g = req.body || {};
  try {
    const yanit = await grpcCagir("RezervasyonOlustur", {
      request_id: g.requestId || "",
      warehouse_id: g.warehouseId || "",
      product: g.product || "",
      quantity: g.quantity || 0,
      ttl_minutes: g.ttlMinutes || 0,
    });
    res.status(201).json({ protokol: "gRPC", id: yanit.id, expiresAt: yanit.expires_at });
  } catch (hata) {
    grpcHata(res, hata);
  }
});

app.post("/api/reservations/:id/release", async (req, res) => {
  try {
    const yanit = await grpcCagir("RezervasyonBirak", { id: req.params.id });
    res.json({ protokol: "gRPC", id: yanit.id, status: yanit.status });
  } catch (hata) {
    grpcHata(res, hata);
  }
});

app.post("/api/warehouses", ilet(ENVANTER_URL, "/warehouses"));
app.get("/api/warehouses/near", ilet(ENVANTER_URL, "/warehouses/near"));
app.post("/api/maintenance/release-expired", ilet(ENVANTER_URL, "/maintenance/release-expired"));

// ----------------------------------------------------------------------
// Eşleştirme servisi (iş süreci katmanı)
// ----------------------------------------------------------------------
app.post("/api/match", ilet(ESLESTIRME_URL, "/match"));
app.get("/api/assignments", ilet(ESLESTIRME_URL, "/assignments"));
app.get("/api/assignments/:id", ilet(ESLESTIRME_URL, "/assignments/:id"));

// Onay: eşleştirme servisine (REST) iletilir, başarılıysa bildirim servisine SOAP çağrısı yapılır
app.post("/api/assignments/:id/confirm", async (req, res) => {
  const id = encodeURIComponent(req.params.id);
  let onay;
  try {
    onay = await fetch(`${ESLESTIRME_URL}/assignments/${id}/confirm`, {
      method: "POST",
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    return res.status(503).json({ detail: `Servise ulaşılamadı: ${ESLESTIRME_URL}` });
  }
  const govde = await onay.json().catch(() => ({}));
  if (!onay.ok) return res.status(onay.status).json(govde);

  // Bildirim en iyi çaba ile gönderilir: başarısız olsa da onay geçerlidir
  try {
    const atama = await (
      await fetch(`${ESLESTIRME_URL}/assignments/${id}`, { signal: AbortSignal.timeout(5000) })
    ).json();
    const istemci = await bildirimSoap();
    const [sonuc] = await istemci.BildirimGonderAsync({
      recipientId: atama.requestId, // talep sahibi: bildirim talebe bağlanır
      message: `Atama ${req.params.id} onaylandı, stok ayrıldı ve yola çıkıyor`,
      type: "assignment_confirmed",
    });
    res.json({ ...govde, bildirim: { protokol: "SOAP", id: sonuc.id, status: sonuc.status } });
  } catch (e) {
    res.json({ ...govde, bildirim: { protokol: "SOAP", status: "gönderilemedi", neden: soapHata(e) } });
  }
});
app.post("/api/assignments/:id/cancel", ilet(ESLESTIRME_URL, "/assignments/:id/cancel"));

// ----------------------------------------------------------------------
// Bildirim servisi (SOAP)
//   GET /api/notifications?recipientId=...&limit=20
// ----------------------------------------------------------------------
app.get("/api/notifications", async (req, res) => {
  try {
    const istemci = await bildirimSoap();
    const [sonuc] = await istemci.BildirimListeleAsync({
      recipientId: req.query.recipientId || undefined,
      limit: parseInt(req.query.limit, 10) || 20,
    });
   const liste = (sonuc && sonuc.bildirim) ?? [];
    res.json({ protokol: "SOAP", bildirimler: Array.isArray(liste) ? liste : [liste] });
  } catch (e) {
    const yok = /ECONNREFUSED|ENOTFOUND|timeout/i.test(String(e?.message));
    res.status(yok ? 503 : 422).json({
      detail: yok ? `Bildirim servisine ulaşılamadı (${BILDIRIM_URL})` : soapHata(e),
      protokol: "SOAP",
    });
    if (yok) bildirimIstemci = null;
  }
});

// ----------------------------------------------------------------------
// Hazır (dış) API: AFAD deprem servisi
//   GET /api/depremler?lat=38.42&lon=27.14&radiusKm=200&hours=168&limit=20
// Yarıçap yerine koordinat kutusu (minlat/maxlat/minlon/maxlon) kullanılır;
// bu parametrelerin birimi derecedir, yarıçap biriminden bağımsızdır.
// Sonuçlar 60 sn önbelleğe alınır; AFAD ulaşılamazsa son sonuç (stale) döner.
// ----------------------------------------------------------------------
const depremOnbellek = new Map();
const sayi = (v) => (v === undefined || v === null || v === "" ? null : Number(v));

app.get("/api/depremler", async (req, res) => {
  const lat = parseFloat(req.query.lat);
  const lon = parseFloat(req.query.lon);
  if (Number.isNaN(lat) || Number.isNaN(lon)) {
    return res.status(422).json({ detail: "lat ve lon gerekli (örn. ?lat=38.42&lon=27.14)" });
  }
  const yaricapKm = Math.min(parseFloat(req.query.radiusKm ?? 200) || 200, 1000);
  const saat = Math.min(parseInt(req.query.hours ?? 168, 10) || 168, 24 * 90);
  const limit = Math.min(parseInt(req.query.limit ?? 20, 10) || 20, 200);

  const dLat = yaricapKm / 111;
  const dLon = dLat / Math.cos((lat * Math.PI) / 180);
  const bitis = new Date();
  const baslangic = new Date(bitis.getTime() - saat * 3600 * 1000);
  const bicim = (t) => t.toISOString().slice(0, 19); // YYYY-MM-DDThh:mm:ss (UTC)

  const url = new URL(AFAD_URL);
  url.search = new URLSearchParams({
    start: bicim(baslangic),
    end: bicim(bitis),
    minlat: (lat - dLat).toFixed(4),
    maxlat: (lat + dLat).toFixed(4),
    minlon: (lon - dLon).toFixed(4),
    maxlon: (lon + dLon).toFixed(4),
    orderby: "timedesc",
    limit: String(limit),
  }).toString();

  const anahtar = `${lat.toFixed(2)}|${lon.toFixed(2)}|${yaricapKm}|${saat}|${limit}`;
  const onbellek = depremOnbellek.get(anahtar);
  if (onbellek && Date.now() - onbellek.zaman < 60_000 && !req.query.raw) {
    return res.json({ ...onbellek.veri, onbellek: true });
  }

  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`AFAD ${r.status}`);
    const ham = await r.json();
    if (req.query.raw) return res.json(ham); // alan adlarını görmek için hata ayıklama
    const liste = Array.isArray(ham) ? ham : [];
    const veri = {
      kaynak: "AFAD",
      sorgu: { lat, lon, yaricapKm, saat, limit },
      adet: liste.length,
      depremler: liste.map((e) => ({
        id: e.eventID ?? e.id ?? null,
        zaman: e.eventDate ?? e.date ?? null,
        buyukluk: sayi(e.magnitude),
        derinlikKm: sayi(e.depth),
        enlem: sayi(e.latitude),
        boylam: sayi(e.longitude),
        yer: e.location ?? ([e.district, e.province].filter(Boolean).join(", ") || null),
        tur: e.type ?? null,
      })),
    };
    depremOnbellek.set(anahtar, { zaman: Date.now(), veri });
    res.json(veri);
  } catch (hata) {
    if (onbellek) return res.json({ ...onbellek.veri, onbellek: true, stale: true });
    res.status(502).json({ detail: "AFAD servisine ulaşılamadı", neden: String(hata.message || hata) });
  }
});

// ----------------------------------------------------------------------
app.use((req, res) => res.status(404).json({ detail: "Bulunamadı" }));

app.listen(PORT, () => console.log(`Gateway çalışıyor: http://localhost:${PORT}/api/health`));
