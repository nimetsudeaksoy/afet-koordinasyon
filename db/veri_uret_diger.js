// Boş kalan koleksiyonlara örnek veri ekler.
// Kullanım (kurulum.js'ten sonra): mongosh afet_koordinasyon --file db/veri_uret_diger.js
const d = db.getSiblingDB("afet_koordinasyon");

if (d.volunteers.countDocuments() > 0) {
  print("Örnek veri zaten eklenmiş, işlem yapılmadı.");
  quit();
}

const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const pick = (dizi) => dizi[Math.floor(Math.random() * dizi.length)];
const konum = () => ({ type: "Point", coordinates: [26.5 + Math.random() * 1.5, 37.8 + Math.random() * 1.2] });
const gunOnce = (g) => new Date(Date.now() - Math.floor(Math.random() * g * 86400000));
const poligon = (lon, lat) => ({
  type: "Polygon",
  coordinates: [[[lon - 0.15, lat - 0.15], [lon + 0.15, lat - 0.15], [lon + 0.15, lat + 0.15], [lon - 0.15, lat + 0.15], [lon - 0.15, lat - 0.15]]],
});

// Bölgeler
const yeniBolgeler = [["Manisa Merkez", 27.43, 38.61, 380000], ["Bornova", 27.22, 38.46, 440000], ["Aydın Merkez", 27.84, 37.85, 280000]];
d.regions.insertMany(yeniBolgeler.map((b) => ({ name: b[0], boundary: poligon(b[1], b[2]), population: b[3] })));
const bolgeIdleri = d.regions.find({}, { _id: 1 }).toArray().map((x) => x._id);

// Beceriler
const beceriler = [["İlk yardım", "sağlık"], ["Arama kurtarma", "kurtarma"], ["Sürücülük", "lojistik"], ["Yemek dağıtımı", "lojistik"],
  ["Çadır kurulumu", "barınma"], ["Psikososyal destek", "destek"], ["Telsiz kullanımı", "iletişim"], ["Çevirmenlik", "iletişim"]];
d.skills.insertMany(beceriler.map((b) => ({ name: b[0], category: b[1] })));
const becerilerId = d.skills.find({}, { _id: 1 }).toArray().map((x) => x._id);

// Kullanıcılar (1 yönetici, 3 koordinatör, 2 depo sorumlusu, 24 gönüllü)
const roller = d.roles.find().toArray();
const isimler = ["Ayşe", "Mehmet", "Zeynep", "Ali", "Elif", "Mustafa", "Fatma", "Emre", "Selin", "Can"];
const soyisimler = ["Yılmaz", "Kaya", "Demir", "Çelik", "Şahin", "Arslan", "Koç", "Aydın"];
const kullanicilar = [];
for (let i = 1; i <= 30; i++) {
  const rolAdi = i === 1 ? "admin" : i <= 4 ? "coordinator" : i <= 6 ? "warehouse_manager" : "volunteer";
  kullanicilar.push({
    name: pick(isimler) + " " + pick(soyisimler),
    email: "kullanici" + i + "@ornek.com",
    passwordHash: "hash_" + i,
    roleId: roller.find((r) => r.name === rolAdi)._id,
    createdAt: gunOnce(30),
  });
}
d.users.insertMany(kullanicilar);
const gonulluRol = roller.find((r) => r.name === "volunteer")._id;
const kullaniciDocs = d.users.find().toArray();
const gonulluKullanicilar = kullaniciDocs.filter((u) => u.roleId.equals(gonulluRol));

// Gönüllüler ve müsaitlik
const gonulluler = gonulluKullanicilar.map((u) => ({
  userId: u._id,
  location: konum(),
  skillIds: [...becerilerId].sort(() => Math.random() - 0.5).slice(0, rnd(1, 3)),
  status: pick(["available", "busy", "offline"]),
}));
d.volunteers.insertMany(gonulluler);
const gonulluIdleri = d.volunteers.find({}, { _id: 1 }).toArray().map((x) => x._id);
const musaitlik = [];
gonulluIdleri.forEach((gid) => {
  for (let k = 0; k < rnd(2, 3); k++) {
    musaitlik.push({ volunteerId: gid, dayOfWeek: rnd(1, 7), from: pick(["08:00", "09:00", "10:00"]), to: pick(["16:00", "18:00", "20:00"]) });
  }
});
d.availability.insertMany(musaitlik);

// Depolar ve stok
const depoAdlari = ["Manisa Depo", "Bornova Depo", "Aydın Depo", "Karşıyaka Depo"];
d.warehouses.insertMany(depoAdlari.map((ad) => ({ name: ad, location: konum(), capacity: rnd(5000, 20000), regionId: pick(bolgeIdleri) })));
const urunler = ["su", "gıda", "battaniye", "çadır", "ilaç"];
const depolar = d.warehouses.find().toArray();
const mevcut = new Set(d.stock_items.find().toArray().map((s) => s.warehouseId.toString() + "|" + s.product));
const stoklar = [];
depolar.forEach((dp) => urunler.forEach((u) => {
  if (!mevcut.has(dp._id.toString() + "|" + u)) stoklar.push({ warehouseId: dp._id, product: u, quantity: rnd(200, 2000), reservedQuantity: 0 });
}));
if (stoklar.length > 0) d.stock_items.insertMany(stoklar);
const hareketler = [];
d.stock_items.find().toArray().forEach((s) => {
  for (let k = 0; k < 3; k++) hareketler.push({ stockItemId: s._id, type: pick(["in", "out"]), quantity: rnd(10, 200), at: gunOnce(10) });
});
d.stock_movements.insertMany(hareketler);

// Araçlar ve konum geçmişi (zaman serisi)
const araclar = [];
for (let i = 1; i <= 12; i++) {
  araclar.push({ plate: "35 AFT " + (100 + i), type: pick(["kamyon", "kamyonet", "ambulans", "minibüs"]), capacity: rnd(500, 5000), status: pick(["available", "on_mission", "maintenance"]) });
}
d.vehicles.insertMany(araclar);
const konumlar = [];
d.vehicles.find().toArray().forEach((a) => {
  for (let j = 0; j < 20; j++) {
    konumlar.push({ timestamp: new Date(Date.now() - j * 60000), meta: { vehicleId: a._id, plate: a.plate }, location: konum(), speed: rnd(0, 90) });
  }
});
d.vehicle_locations.insertMany(konumlar);

// Görevler, bildirimler, denetim kayıtları
const talepIdleri = d.requests.find({}, { _id: 1 }).limit(50).toArray().map((x) => x._id);
const adim = (ad, durum) => (durum === "done" ? { name: ad, status: durum, doneAt: new Date() } : { name: ad, status: durum });
d.tasks.insertMany(talepIdleri.map((tid) => ({
  requestId: tid,
  type: pick(["dağıtım", "nakliye", "kurulum"]),
  status: pick(["pending", "in_progress", "done", "failed"]),
  steps: [adim("Yükleme", pick(["pending", "done"])), adim("Taşıma", pick(["pending", "done", "failed"]))],
})));
const bildirimler = [];
for (let i = 0; i < 60; i++) {
  bildirimler.push({ recipientId: pick(talepIdleri), message: pick(["Talebiniz için atama yapıldı", "Atama onaylandı", "Teslimat yolda"]), type: pick(["atama", "onay", "teslimat"]), read: Math.random() < 0.5, createdAt: gunOnce(5) });
}
d.notifications.insertMany(bildirimler);
const denetim = [];
for (let i = 0; i < 80; i++) {
  denetim.push({ userId: pick(kullaniciDocs)._id, action: pick(["login", "talep_olustur", "atama_onayla", "stok_guncelle"]), target: pick(["requests", "assignments", "stock_items"]), timestamp: gunOnce(10) });
}
d.audit_logs.insertMany(denetim);

// Özet
d.getCollectionNames().filter((n) => !n.startsWith("system.")).sort().forEach((n) => print(n + ": " + d.getCollection(n).countDocuments()));