// Ek veri modelleri: anahtar-değer tarzı erişim ve tam metin arama
print("--- Anahtar-değer tarzı erişim: (warehouseId, product) tekil anahtarı ---");
const bir = db.stock_items.findOne();
printjson(db.stock_items.findOne({ warehouseId: bir.warehouseId, product: bir.product }));

print("--- Arama: notifications.message üzerinde metin indeksi ---");
db.notifications.createIndex({ message: "text" }, { default_language: "turkish" });
const kelime = db.notifications.findOne().message.split(" ")
  .map((k) => k.replace(/[.,:;!]/g, ""))
  .filter((k) => /^\p{L}+$/u.test(k))
  .sort((a, b) => b.length - a.length)[0];
print("Aranan kelime: " + kelime);
print("Bulunan bildirim sayisi: " + db.notifications.countDocuments({ $text: { $search: kelime } }));
printjson(db.notifications.find({ $text: { $search: kelime } }, { message: 1, _id: 0 }).limit(2).toArray());