// 5000 test talebi üretir (performans testi ve demo için)
const bolge = db.requests.findOne().regionId;
const durumlar = ["open", "matched", "in_progress"];
const urunler = [["su", "litre"], ["gıda", "koli"], ["battaniye", "adet"], ["çadır", "adet"]];
const belgeler = [];
for (let i = 0; i < 5000; i++) {
  const u = urunler[Math.floor(Math.random() * urunler.length)];
  const aciliyet = 1 + Math.floor(Math.random() * 10);
  const kisi = 1 + Math.floor(Math.random() * 80);
  belgeler.push({
    regionId: bolge,
    location: { type: "Point", coordinates: [26.5 + Math.random() * 1.5, 37.8 + Math.random() * 1.2] },
    status: durumlar[Math.floor(Math.random() * durumlar.length)],
    priorityScore: aciliyet * 5 + Math.floor(kisi / 10),
    urgency: aciliyet,
    peopleCount: kisi,
    items: [{ product: u[0], quantity: 10 + Math.floor(Math.random() * 200), unit: u[1] }],
    contact: { name: "Test Kişi " + i, phone: "05550000000" },
    createdAt: new Date(Date.now() - Math.floor(Math.random() * 10 * 86400000))
  });
}
const sonuc = db.requests.insertMany(belgeler);
print("Eklenen kayıt: " + Object.keys(sonuc.insertedIds).length);
print("Toplam talep: " + db.requests.countDocuments());