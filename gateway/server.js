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
const express = require("express");
const cors = require("cors");

const PORT = process.env.PORT || 3000;
const TALEP_URL = process.env.TALEP_URL || "http://localhost:8001";
const ENVANTER_URL = process.env.ENVANTER_URL || "http://localhost:8002";
const ESLESTIRME_URL = process.env.ESLESTIRME_URL || "http://localhost:8003";
const AFAD_URL = "https://deprem.afad.gov.tr/apiv2/event/filter";

const app = express();
app.use(cors());
app.use(express.json());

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

// ----------------------------------------------------------------------
// Envanter servisi (stok uçları ileride gRPC'ye taşınacak)
// ----------------------------------------------------------------------
app.get("/api/stock", ilet(ENVANTER_URL, "/stock"));
app.post("/api/stock", ilet(ENVANTER_URL, "/stock"));
app.post("/api/warehouses", ilet(ENVANTER_URL, "/warehouses"));
app.get("/api/warehouses/near", ilet(ENVANTER_URL, "/warehouses/near"));
app.post("/api/maintenance/release-expired", ilet(ENVANTER_URL, "/maintenance/release-expired"));

// ----------------------------------------------------------------------
// Eşleştirme servisi (iş süreci katmanı)
// ----------------------------------------------------------------------
app.post("/api/match", ilet(ESLESTIRME_URL, "/match"));
app.get("/api/assignments", ilet(ESLESTIRME_URL, "/assignments"));
app.get("/api/assignments/:id", ilet(ESLESTIRME_URL, "/assignments/:id"));
app.post("/api/assignments/:id/confirm", ilet(ESLESTIRME_URL, "/assignments/:id/confirm"));
app.post("/api/assignments/:id/cancel", ilet(ESLESTIRME_URL, "/assignments/:id/cancel"));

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
