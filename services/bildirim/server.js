/**
 * services/bildirim/server.js  -  Bildirim servisi (SOAP, Node.js, port 8004)
 * SOA katman 3 (Servisler). Sözleşme: bildirim.wsdl
 * Kendi koleksiyonu: notifications (MongoDB).
 *
 * Çalıştırma (services/bildirim klasöründe, cmd'de):
 *   npm install
 *   npm start      -> WSDL: http://localhost:8004/bildirim?wsdl
 */
const http = require("http");
const fs = require("fs");
const path = require("path");
const soap = require("soap");
const { MongoClient, ObjectId } = require("mongodb");

const PORT = process.env.PORT || 8004;
const MONGO_URI = process.env.MONGO_URI || "mongodb://localhost:27017";
const DB_ADI = "afet_koordinasyon";

// ----------------------------------------------------------------------
// Depo katmanı: MongoDB (varsayılan) ya da test için bellek
// ----------------------------------------------------------------------
function mongoDeposu() {
  const istemci = new MongoClient(MONGO_URI, { serverSelectionTimeoutMS: 4000 });
  const koleksiyon = () => istemci.db(DB_ADI).collection("notifications");
  return {
    async ekle(belge) {
      await istemci.connect();
      const s = await koleksiyon().insertOne(belge);
      return s.insertedId;
    },
    async listele(filtre, limit) {
      await istemci.connect();
      return koleksiyon().find(filtre).sort({ createdAt: -1 }).limit(limit).toArray();
    },
  };
}
function bellekDeposu() {
  const liste = [];
  return {
    async ekle(belge) {
      const _id = new ObjectId();
      liste.push({ _id, ...belge });
      return _id;
    },
    async listele(filtre, limit) {
      return liste
        .filter((b) => !filtre.recipientId || b.recipientId.equals(filtre.recipientId))
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, limit);
    },
  };
}
const depo = process.env.BILDIRIM_DEPO === "bellek" ? bellekDeposu() : mongoDeposu();

// ----------------------------------------------------------------------
// SOAP işlemleri
// ----------------------------------------------------------------------
const hata = (kod, mesaj) => ({
  Fault: { Code: { Value: "soap:Sender" }, Reason: { Text: `${kod}: ${mesaj}` } },
  statusCode: 400,
});

const servis = {
  BildirimService: {
    BildirimPort: {
      async BildirimGonder(args) {
        const { recipientId, message, type } = args || {};
        if (!ObjectId.isValid(recipientId || "")) throw hata("GECERSIZ_ALICI", "recipientId geçerli bir id olmalı");
        if (!message || !String(message).trim()) throw hata("BOS_MESAJ", "message boş olamaz");
        if (!type || !String(type).trim()) throw hata("BOS_TUR", "type boş olamaz");
        try {
          const id = await depo.ekle({
            recipientId: new ObjectId(recipientId),
            message: String(message).trim(),
            type: String(type).trim(),
            read: false,
            createdAt: new Date(),
          });
          return { id: String(id), status: "kaydedildi" };
        } catch (e) {
          throw { Fault: { Code: { Value: "soap:Receiver" }, Reason: { Text: "Bildirim kaydedilemedi" } }, statusCode: 500 };
        }
      },

      async BildirimListele(args) {
        const { recipientId } = args || {};
        const limit = Math.min(parseInt(args && args.limit, 10) || 20, 100);
        const filtre = {};
        if (recipientId) {
          if (!ObjectId.isValid(recipientId)) throw hata("GECERSIZ_ALICI", "recipientId geçerli bir id olmalı");
          filtre.recipientId = new ObjectId(recipientId);
        }
        try {
          const satirlar = await depo.listele(filtre, limit);
          return {
            bildirim: satirlar.map((b) => ({
              id: String(b._id),
              recipientId: String(b.recipientId),
              message: b.message,
              type: b.type,
              read: !!b.read,
              createdAt: new Date(b.createdAt).toISOString(),
            })),
          };
        } catch (e) {
          throw { Fault: { Code: { Value: "soap:Receiver" }, Reason: { Text: "Bildirimler okunamadı" } }, statusCode: 500 };
        }
      },
    },
  },
};

const wsdl = fs.readFileSync(path.join(__dirname, "bildirim.wsdl"), "utf8");
const sunucu = http.createServer((req, res) => {
  if (req.url === "/health") {
    res.setHeader("content-type", "application/json");
    return res.end('{"service":"bildirim","status":"ok"}');
  }
  res.statusCode = 404;
  res.end("Bulunamadı");
});

sunucu.listen(PORT, () => {
  soap.listen(sunucu, "/bildirim", servis, wsdl);
  console.log(`Bildirim (SOAP) servisi çalışıyor: http://localhost:${PORT}/bildirim?wsdl`);
});
