// Aggregation sorguları - Afet Koordinasyon
print("--- 1) Duruma göre talep özeti ---");
printjson(db.requests.aggregate([
  { $group: { _id: "$status", talepSayisi: { $sum: 1 }, toplamKisi: { $sum: "$peopleCount" }, ortOncelik: { $avg: "$priorityScore" } } },
  { $sort: { talepSayisi: -1 } }
]).toArray());

print("--- 2) Ürüne göre toplam istenen miktar ---");
printjson(db.requests.aggregate([
  { $unwind: "$items" },
  { $group: { _id: "$items.product", toplamMiktar: { $sum: "$items.quantity" }, talepSayisi: { $sum: 1 } } },
  { $sort: { toplamMiktar: -1 } }
]).toArray());

print("--- 3) Depo bazında kullanılabilir stok ---");
printjson(db.stock_items.aggregate([
  { $lookup: { from: "warehouses", localField: "warehouseId", foreignField: "_id", as: "depo" } },
  { $unwind: "$depo" },
  { $group: { _id: "$depo.name", toplam: { $sum: "$quantity" }, rezerve: { $sum: "$reservedQuantity" }, kullanilabilir: { $sum: { $subtract: ["$quantity", "$reservedQuantity"] } } } },
  { $sort: { kullanilabilir: -1 } }
]).toArray());

print("--- 4) Atama durumuna göre talep aciliyeti ---");
printjson(db.assignments.aggregate([
  { $lookup: { from: "requests", localField: "requestId", foreignField: "_id", as: "talep" } },
  { $unwind: "$talep" },
  { $group: { _id: "$status", atamaSayisi: { $sum: 1 }, ortAciliyet: { $avg: "$talep.urgency" }, toplamKisi: { $sum: "$talep.peopleCount" } } }
]).toArray());