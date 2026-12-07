// =====================================================================
// db/kurulum.js  -  Afet Yardım Koordinasyonu veritabanı kurulumu
// Kullanım:  mongosh --file db/kurulum.js
// Gereksinim: MongoDB 5.0+ (zaman serisi koleksiyonu için)
//
// Yapılanlar:
//   1) 20 koleksiyon + $jsonSchema doğrulama kuralları
//   2) Index'ler (2dsphere, TTL, unique, bileşik)
//   3) Başlangıç verisi (roller, öncelik kuralı)
//   4) Servis başına ayrı MongoDB rolü ve kullanıcısı
// =====================================================================

const DB_ADI = "afet_koordinasyon";
const SIFIRLA = true; // true: veritabanını silip baştan kurar (sadece geliştirmede!)
const SERVIS_SIFRESI = (typeof process !== "undefined" && process.env.SERVIS_SIFRESI) || "degistir-beni";

const d = db.getSiblingDB(DB_ADI);

if (SIFIRLA) {
  d.dropDatabase();
  print("Veritabanı sıfırlandı: " + DB_ADI);
}

// ---------------------------------------------------------------------
// Şema yardımcıları
// ---------------------------------------------------------------------
const T = {
  oid:  { bsonType: "objectId" },
  str:  { bsonType: "string" },
  num:  { bsonType: ["double", "int", "long", "decimal"] },
  int:  { bsonType: ["int", "long"] },
  date: { bsonType: "date" },
  bool: { bsonType: "bool" },
};
const enm = (...degerler) => ({ bsonType: "string", enum: degerler });
const dizi = (items) => ({ bsonType: "array", items: items });
const nokta = {
  bsonType: "object",
  required: ["type", "coordinates"],
  properties: {
    type: { enum: ["Point"] },
    coordinates: { bsonType: "array", minItems: 2, maxItems: 2, items: T.num },
  },
};
const alan = {
  bsonType: "object",
  required: ["type", "coordinates"],
  properties: {
    type: { enum: ["Polygon"] },
    coordinates: { bsonType: "array" },
  },
};
const sema = (required, properties) => ({
  $jsonSchema: { bsonType: "object", required: required, properties: properties },
});
const olustur = (ad, semaTanimi) =>
  d.createCollection(ad, { validator: semaTanimi, validationLevel: "strict", validationAction: "error" });

// ---------------------------------------------------------------------
// 1) KOLEKSİYONLAR
// ---------------------------------------------------------------------

// ---- Kimlik servisi -------------------------------------------------
olustur("users", sema(
  ["name", "email", "passwordHash", "roleId", "createdAt"],
  {
    name: { bsonType: "string", minLength: 2 },
    email: { bsonType: "string", pattern: "^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$" },
    passwordHash: T.str,
    roleId: T.oid,
    createdAt: T.date,
  }
));

olustur("roles", sema(
  ["name", "permissions"],
  {
    name: enm("volunteer", "coordinator", "warehouse_manager", "admin"),
    permissions: dizi(T.str),
  }
));

olustur("audit_logs", sema(
  ["userId", "action", "target", "timestamp"],
  { userId: T.oid, action: T.str, target: T.str, timestamp: T.date }
));

// ---- Talep servisi --------------------------------------------------
olustur("regions", sema(
  ["name", "boundary", "population"],
  { name: T.str, boundary: alan, population: { bsonType: ["int", "long"], minimum: 0 } }
));

olustur("requests", sema(
  ["regionId", "location", "status", "priorityScore", "items", "contact", "createdAt"],
  {
    regionId: T.oid,
    location: nokta,
    status: enm("open", "matched", "in_progress", "delivered", "closed", "cancelled"),
    priorityScore: { bsonType: ["double", "int", "long"], minimum: 0, maximum: 100 },
    items: {
      bsonType: "array",
      minItems: 1,
      items: {
        bsonType: "object",
        required: ["product", "quantity"],
        properties: {
          product: T.str,
          quantity: { bsonType: ["int", "long"], minimum: 1 },
          unit: T.str,
        },
      },
    },
    contact: {
      bsonType: "object",
      required: ["name", "phone"],
      properties: { name: T.str, phone: T.str },
    },
    createdAt: T.date,
  }
));

olustur("request_status_history", sema(
  ["requestId", "toStatus", "changedAt"],
  { requestId: T.oid, fromStatus: T.str, toStatus: T.str, changedAt: T.date }
));

olustur("priority_rules", sema(
  ["name", "weights", "active"],
  {
    name: T.str,
    weights: {
      bsonType: "object",
      required: ["urgency", "peopleCount", "waitTime"],
      properties: { urgency: T.num, peopleCount: T.num, waitTime: T.num },
    },
    active: T.bool,
  }
));

olustur("attachments", sema(
  ["requestId", "filename", "gridfsId", "uploadedAt"],
  { requestId: T.oid, filename: T.str, gridfsId: T.oid, uploadedAt: T.date }
));

// ---- Envanter servisi -----------------------------------------------
olustur("warehouses", sema(
  ["name", "location", "capacity", "regionId"],
  { name: T.str, location: nokta, capacity: { bsonType: ["int", "long"], minimum: 0 }, regionId: T.oid }
));

olustur("stock_items", sema(
  ["warehouseId", "product", "quantity", "reservedQuantity"],
  {
    warehouseId: T.oid,
    product: T.str,
    quantity: { bsonType: ["int", "long"], minimum: 0 },
    reservedQuantity: { bsonType: ["int", "long"], minimum: 0 },
  }
));

olustur("stock_movements", sema(
  ["stockItemId", "type", "quantity", "at"],
  { stockItemId: T.oid, type: enm("in", "out"), quantity: { bsonType: ["int", "long"], minimum: 1 }, at: T.date }
));

olustur("reservations", sema(
  ["requestId", "stockItemId", "quantity", "status", "expiresAt"],
  {
    requestId: T.oid,
    stockItemId: T.oid,
    quantity: { bsonType: ["int", "long"], minimum: 1 },
    status: enm("held", "confirmed", "released"),
    expiresAt: T.date,
  }
));

olustur("vehicles", sema(
  ["plate", "type", "capacity", "status"],
  {
    plate: T.str,
    type: T.str,
    capacity: { bsonType: ["int", "long"], minimum: 0 },
    status: enm("available", "on_mission", "maintenance"),
  }
));

// Zaman serisi koleksiyonu (doğrulama kuralı eklenmez; zaman serisinde sınırlıdır)
try {
  d.createCollection("vehicle_locations", {
    timeseries: { timeField: "timestamp", metaField: "meta", granularity: "seconds" },
  });
} catch (e) {
  print("UYARI: Zaman serisi koleksiyonu oluşturulamadı (MongoDB 5.0+ gerekir). Normal koleksiyon açılıyor.");
  d.createCollection("vehicle_locations");
}

// ---- Gönüllü servisi ------------------------------------------------
olustur("volunteers", sema(
  ["userId", "location", "skillIds", "status"],
  { userId: T.oid, location: nokta, skillIds: dizi(T.oid), status: enm("available", "busy", "offline") }
));

olustur("skills", sema(
  ["name", "category"],
  { name: T.str, category: T.str }
));

olustur("availability", sema(
  ["volunteerId", "dayOfWeek", "from", "to"],
  {
    volunteerId: T.oid,
    dayOfWeek: { bsonType: ["int", "long"], minimum: 1, maximum: 7 },
    from: { bsonType: "string", pattern: "^([01]\\d|2[0-3]):[0-5]\\d$" },
    to:   { bsonType: "string", pattern: "^([01]\\d|2[0-3]):[0-5]\\d$" },
  }
));

olustur("tasks", sema(
  ["requestId", "type", "status", "steps"],
  {
    requestId: T.oid,
    type: T.str,
    status: enm("pending", "in_progress", "done", "failed"),
    steps: {
      bsonType: "array",
      items: {
        bsonType: "object",
        required: ["name", "status"],
        properties: { name: T.str, status: enm("pending", "done", "failed"), doneAt: T.date },
      },
    },
  }
));

// ---- Eşleştirme ve bildirim servisleri ------------------------------
olustur("assignments", sema(
  ["requestId", "warehouseId", "status", "createdAt"],
  {
    requestId: T.oid,
    warehouseId: T.oid,
    volunteerId: T.oid,
    vehicleId: T.oid,
    status: enm("proposed", "confirmed", "completed", "rolled_back"),
    createdAt: T.date,
  }
));

olustur("notifications", sema(
  ["recipientId", "message", "type", "read", "createdAt"],
  { recipientId: T.oid, message: T.str, type: T.str, read: T.bool, createdAt: T.date }
));

// ---------------------------------------------------------------------
// 2) INDEX'LER
// ---------------------------------------------------------------------
// Kimlik
d.users.createIndex({ email: 1 }, { unique: true });
d.roles.createIndex({ name: 1 }, { unique: true });
d.audit_logs.createIndex({ timestamp: -1 });
d.audit_logs.createIndex({ userId: 1, timestamp: -1 });

// Talep
d.regions.createIndex({ boundary: "2dsphere" });
d.requests.createIndex({ location: "2dsphere" });
d.requests.createIndex({ status: 1, priorityScore: -1 });
d.requests.createIndex({ regionId: 1, status: 1 });
d.request_status_history.createIndex({ requestId: 1, changedAt: -1 });
d.attachments.createIndex({ requestId: 1 });

// Envanter
d.warehouses.createIndex({ location: "2dsphere" });
d.stock_items.createIndex({ warehouseId: 1, product: 1 }, { unique: true });
d.stock_movements.createIndex({ stockItemId: 1, at: -1 });
d.reservations.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }); // TTL: süresi dolunca otomatik silinir
d.reservations.createIndex({ requestId: 1 });
d.vehicles.createIndex({ plate: 1 }, { unique: true });

// Gönüllü
d.volunteers.createIndex({ location: "2dsphere" });
d.volunteers.createIndex({ skillIds: 1 });
d.availability.createIndex({ volunteerId: 1, dayOfWeek: 1 });
d.tasks.createIndex({ requestId: 1 });

// Eşleştirme ve bildirim
d.assignments.createIndex({ requestId: 1 });
d.assignments.createIndex({ volunteerId: 1, status: 1 });
d.notifications.createIndex({ recipientId: 1, read: 1, createdAt: -1 });

// ---------------------------------------------------------------------
// 3) BAŞLANGIÇ VERİSİ
// ---------------------------------------------------------------------
d.roles.insertMany([
  { name: "volunteer",         permissions: ["task:read", "task:update", "request:read"] },
  { name: "coordinator",       permissions: ["request:read", "request:update", "assignment:create", "task:create"] },
  { name: "warehouse_manager", permissions: ["stock:read", "stock:update", "reservation:read"] },
  { name: "admin",             permissions: ["*"] },
]);

d.priority_rules.insertOne({
  name: "varsayilan",
  weights: { urgency: 0.5, peopleCount: 0.3, waitTime: 0.2 },
  active: true,
});

// ---------------------------------------------------------------------
// 4) YETKİLENDİRME: servis başına rol + kullanıcı
//    Not: Bu kısıtlamalar MongoDB "authorization" açık başlatılırsa geçerlidir.
// ---------------------------------------------------------------------
function rolVeKullanici(servis, yazma, okuma) {
  const ayricalik = [];
  yazma.forEach((c) =>
    ayricalik.push({
      resource: { db: DB_ADI, collection: c },
      actions: ["find", "insert", "update", "remove"],
    })
  );
  okuma.forEach((c) =>
    ayricalik.push({ resource: { db: DB_ADI, collection: c }, actions: ["find"] })
  );
  const rolAdi = "rol_" + servis;
  d.createRole({ role: rolAdi, privileges: ayricalik, roles: [] });
  d.createUser({
    user: "svc_" + servis,
    pwd: SERVIS_SIFRESI,
    roles: [{ role: rolAdi, db: DB_ADI }],
  });
}

rolVeKullanici("kimlik",
  ["users", "roles", "audit_logs"], []);

rolVeKullanici("talep",
  ["regions", "requests", "request_status_history", "priority_rules", "attachments", "fs.files", "fs.chunks"], []);

rolVeKullanici("envanter",
  ["warehouses", "stock_items", "stock_movements", "reservations", "vehicles", "vehicle_locations"], ["requests"]);

rolVeKullanici("gonullu",
  ["volunteers", "skills", "availability", "tasks"], ["users", "requests"]);

rolVeKullanici("eslestirme",
  ["assignments"], ["requests", "warehouses", "stock_items", "reservations", "volunteers", "vehicles", "priority_rules"]);

rolVeKullanici("bildirim",
  ["notifications"], ["assignments", "requests"]);

// ---------------------------------------------------------------------
// Özet
// ---------------------------------------------------------------------
const koleksiyonlar = d.getCollectionNames().filter((n) => !n.startsWith("system."));
print("\nKurulum tamam: " + DB_ADI);
print("Koleksiyon sayısı: " + koleksiyonlar.length);
print(koleksiyonlar.join(", "));
